import { AuditLogEvent } from "discord.js";

/**
 * Reading the audit log, not just receiving the push event.
 *
 * The push only fires for entries created while the bot is connected. A bot
 * restarted mid-incident misses exactly the actions it exists to catch, so
 * the durable answer is to read back over a window and rebuild the story.
 *
 * Everything here is pure over a list of raw entries so it can be tested
 * without a guild.
 */

/** Actions that take something away and cannot be undone by hand quickly. */
export const DESTRUCTIVE = new Set([
  AuditLogEvent.ChannelDelete,
  AuditLogEvent.RoleDelete,
  AuditLogEvent.MemberBanAdd,
  AuditLogEvent.MemberKick,
  AuditLogEvent.MemberPrune,
  AuditLogEvent.WebhookDelete,
  AuditLogEvent.BotAdd,
]);

/** Actions that grant power. Not destructive, but the setup for it. */
export const ESCALATION = new Set([
  AuditLogEvent.MemberRoleUpdate,
  AuditLogEvent.RoleCreate,
  AuditLogEvent.RoleUpdate,
  AuditLogEvent.WebhookCreate,
  AuditLogEvent.IntegrationCreate,
  AuditLogEvent.IntegrationUpdate,
  AuditLogEvent.BotAdd,
]);

export function classify(action) {
  if (DESTRUCTIVE.has(action)) return "destructive";
  if (ESCALATION.has(action)) return "escalation";
  return "other";
}

/** The audit log names an executor even when the account was later deleted. */
export function executorOf(entry) {
  const user = entry.executor;
  return {
    id: user?.id ?? null,
    tag: user?.tag ?? user?.username ?? null,
    bot: Boolean(user?.bot),
  };
}

/**
 * Group a window of entries by executor. The point is not to count actions
 * but to answer "whose account did all of this", which is the question that
 * decides whether to ban one member or rotate every token in the server.
 */
export function attribute(entries) {
  const byActor = new Map();

  for (const entry of entries) {
    const actor = executorOf(entry);
    const key = actor.id ?? `unknown:${entry.targetId ?? "?"}`;
    const record = byActor.get(key) ?? {
      actor,
      total: 0,
      destructive: 0,
      escalation: 0,
      first: entry.createdTimestamp ?? null,
      last: entry.createdTimestamp ?? null,
      actions: new Set(),
    };

    record.total += 1;
    const kind = classify(entry.action);
    if (kind === "destructive") record.destructive += 1;
    if (kind === "escalation") record.escalation += 1;
    record.actions.add(entry.action);
    if (entry.createdTimestamp != null) {
      if (record.first == null || entry.createdTimestamp < record.first) record.first = entry.createdTimestamp;
      if (record.last == null || entry.createdTimestamp > record.last) record.last = entry.createdTimestamp;
    }
    byActor.set(key, record);
  }

  return [...byActor.values()]
    .map((r) => ({ ...r, actions: [...r.actions] }))
    .sort((a, b) => b.destructive - a.destructive || b.total - a.total);
}

/** What a burst looks like: one account, many destructive acts, short window. */
export function bursts(attributed, { minDestructive = 3, windowMs = 120_000 } = {}) {
  return attributed.filter(
    (r) =>
      r.destructive >= minDestructive &&
      r.first != null &&
      r.last != null &&
      r.last - r.first <= windowMs
  );
}

/**
 * Turn attributed actions into findings. A single ban is moderation; six
 * deletions in ninety seconds is a nuke, and the difference is the shape.
 */
export function auditFindings(attributed) {
  const findings = [];

  for (const burst of bursts(attributed)) {
    findings.push({
      code: "AUDIT_BURST",
      severity: "critical",
      title: `${burst.actor.tag ?? burst.actor.id} ran ${burst.destructive} destructive actions in ${Math.round((burst.last - burst.first) / 1000)}s`,
      detail: `Between ${new Date(burst.first).toISOString()} and ${new Date(burst.last).toISOString()}, executor ${burst.actor.id}${burst.actor.bot ? " (bot)" : ""} performed ${burst.destructive} deletions, bans or kicks and ${burst.escalation} permission-granting actions. This is the shape of a nuke, not of moderation.`,
      weight: 40 + burst.destructive * 3,
    });
  }

  const escalated = attributed.filter((r) => r.escalation >= 3 && r.destructive < 3);
  for (const r of escalated) {
    findings.push({
      code: "AUDIT_PRIVILEGE_RUN",
      severity: "high",
      title: `${r.actor.tag ?? r.actor.id} granted power ${r.escalation} times`,
      detail: `Executor ${r.actor.id}${r.actor.bot ? " (bot)" : ""} made ${r.escalation} role, webhook or integration changes. No destructive action yet; this is the stage before one.`,
      weight: 18 + r.escalation * 2,
    });
  }

  return findings;
}
