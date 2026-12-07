import { PermissionFlagsBits } from "discord.js";
import {
  inviteFindings,
  integrationFindings,
  settingsFindings,
  webhookFindings,
} from "./breach.js";
import { FORBIDDEN_FOR_BOTS, HOLDER_LIMITS, RISKY_PERMISSIONS } from "./config.js";

const has = (bits, flag) => (bits & flag) === flag;

/** A role that carries Administrator makes every other permission on it redundant. */
function roleHolds(role, flag) {
  if (has(role.permissions.bitfield, PermissionFlagsBits.Administrator)) return true;
  return has(role.permissions.bitfield, flag);
}

/**
 * Read a guild and return findings. Pure function of the guild snapshot:
 * nothing here sends, and nothing here assumes a network call succeeds.
 * `surface` carries data the gateway does not push (webhooks, integrations,
 * invites, settings). It is optional: without it posture still works, the
 * network-backed checks are simply absent and `stats.surfaceChecks` says so.
 */
export function inspectGuild(guild, surface = null) {
  const findings = [];
  const everyone = guild.roles.everyone;
  const adminHolders = new Set();
  const permsPerRole = new Map();
  const permsPerMember = new Map();

  for (const role of guild.roles.cache.values()) {
    if (role.id === everyone.id) continue;
    if (role.managed) continue; // bot integration role; covered by the bot pass

    for (const { flag, weight, label } of RISKY_PERMISSIONS) {
      if (!roleHolds(role, flag)) continue;
      const current = permsPerRole.get(role.id) ?? { role, weight: 0, perms: [] };
      current.weight += weight;
      current.perms.push(label);
      permsPerRole.set(role.id, current);
    }

    if (has(role.permissions.bitfield, PermissionFlagsBits.Administrator)) {
      adminHolders.add(`role:${role.id}`);
    }
  }

  // who actually holds the dangerous permissions, counting roles + direct
  for (const member of guild.members.cache.values()) {
    if (member.user.bot) continue;
    const flags = RISKY_PERMISSIONS.filter(({ flag }) => member.permissions.has(flag)).map((p) => p.label);
    if (flags.length === 0) continue;
    permsPerMember.set(member.id, { member, perms: flags });
    if (member.permissions.has(PermissionFlagsBits.Administrator)) adminHolders.add(`member:${member.id}`);
  }

  // 1. too many hands on Administrator
  const adminAsg = guild.members.cache.filter((m) => m.permissions.has(PermissionFlagsBits.Administrator) && !m.user.bot);
  const adminLimit = HOLDER_LIMITS[PermissionFlagsBits.Administrator];
  if (adminAsg.size > adminLimit) {
    findings.push({
      severity: "high",
      code: "ADMIN_SPRAWL",
      title: `${adminAsg.size} accounts hold Administrator`,
      detail: "Every one of them is a token someone can take. Aim for two: the OWNER and one recovery account.",
      weight: 15 + (adminAsg.size - adminLimit) * 5,
    });
  }

  // 2. shared, dangerous role permissions
  for (const [flag, limit] of Object.entries(HOLDER_LIMITS)) {
    if (flag === String(PermissionFlagsBits.Administrator)) continue;
    const holders = guild.members.cache.filter((m) => !m.user.bot && m.permissions.has(BigInt(flag)));
    if (holders.size > limit) {
      findings.push({
        severity: "medium",
        code: "PERM_SHARED",
        title: `${holders.size} accounts hold ${RISKY_PERMISSIONS.find((p) => String(p.flag) === flag)?.label ?? flag}`,
        detail: `Expected at most ${limit}. Narrow this to a role that is granted per person, not per rank.`,
        weight: (holders.size - limit) * 3,
      });
    }
  }

  // 3. bots holding what they do not need
  for (const member of guild.members.cache.values()) {
    if (!member.user.bot) continue;
    const excess = FORBIDDEN_FOR_BOTS.filter((flag) => member.permissions.has(flag));
    if (excess.length === 0) continue;
    findings.push({
      severity: "high",
      code: "BOT_OVERPRIVILEGED",
      title: `${member.user.tag} holds ${excess.length} permission(s) a bot should not need`,
      detail: "A bot token leaked from an over-privileged bot is a nuke kit with a name on it. Remove the permissions, then the role.",
      weight: 10 + excess.length * 4,
    });
  }

  // 4. @everyone holding anything dangerous
  const everyoneRisky = RISKY_PERMISSIONS.filter(({ flag }) =>
    has(everyone.permissions.bitfield, flag)
  );
  if (everyoneRisky.length > 0) {
    findings.push({
      severity: "critical",
      code: "EVERYONE_RISKY",
      title: `@everyone holds ${everyoneRisky.map((p) => p.label).join(", ")}`,
      detail: "This applies to every account that joins, including a throwaway that has been on the server for ten minutes.",
      weight: 20 + everyoneRisky.length * 5,
    });
  }

  // 5. breach surface: only checked when the caller fetched it
  if (surface) {
    findings.push(
      ...webhookFindings(surface.webhooks ?? []),
      ...integrationFindings(surface.integrations ?? []),
      ...inviteFindings(surface.invites ?? []),
      ...settingsFindings(surface.settings ?? {}),
    );
  }

  return {
    findings: findings.sort((a, b) => b.weight - a.weight),
    stats: {
      roles: guild.roles.cache.size,
      members: guild.members.cache.size,
      bots: guild.members.cache.filter((m) => m.user.bot).size,
      adminHolders: adminHolders.size,
      surfaceChecks: Boolean(surface),
      skipped: surface?.skipped ?? [],
    },
    permsPerRole: [...permsPerRole.values()].sort((a, b) => b.weight - a.weight),
    permsPerMember: [...permsPerMember.values()],
  };
}

/**
 * Posture score: 100 minus the weight of every finding, floored at 0.
 * Deterministic, and each deduction traces to a named finding.
 */
export function score(posture) {
  const deduction = posture.findings.reduce((sum, f) => sum + f.weight, 0);
  return Math.max(0, Math.min(100, 100 - deduction));
}
