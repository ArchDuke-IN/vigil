/**
 * Checks that need data the gateway does not push: webhooks, integrations,
 * ban list, guild settings, vanity URL. Each check is a pure function over
 * already-fetched data so it can be tested without a network or a guild.
 *
 * Every finding names the object it came from. A finding the owner cannot
 * look up is a finding they cannot act on.
 */

const sev = (weight) => (weight >= 30 ? "critical" : weight >= 18 ? "high" : "medium");

/** A webhook is a posting credential that survives the member who made it. */
export function webhookFindings(webhooks) {
  if (!webhooks.length) return [];

  const byCreator = new Map();
  for (const w of webhooks) {
    const key = w.owner?.id ?? "unknown";
    const list = byCreator.get(key) ?? [];
    list.push(w);
    byCreator.set(key, list);
  }

  const findings = [];
  const orphaned = webhooks.filter((w) => !w.owner);
  if (orphaned.length) {
    findings.push({
      code: "WEBHOOK_ORPHANED",
      severity: sev(24),
      title: `${orphaned.length} webhook(s) with no owning account`,
      detail: `These post as ${orphaned.map((w) => `#${w.name}`).join(", ")} and cannot be traced to a current member. An orphaned webhook is a standing channel into this server that no one is accountable for.`,
      weight: 24 + orphaned.length * 3,
    });
  }

  for (const [ownerId, list] of byCreator) {
    if (list.length < 3) continue;
    findings.push({
      code: "WEBHOOK_CLUSTER",
      severity: sev(18),
      title: `${list.length} webhooks created by one account`,
      detail: `Owner ${ownerId} holds ${list.length} separate posting credentials (${list.map((w) => `#${w.name}`).join(", ")}). Concentration means one stolen session yields every channel at once.`,
      weight: 18 + (list.length - 3) * 4,
    });
  }

  return findings;
}

/** Integrations have their own token, separate from any bot session. */
export function integrationFindings(integrations) {
  if (!integrations.length) return [];
  const list = integrations.map((i) => i.name ?? i.id).join(", ");
  return [
    {
      code: "INTEGRATION_PRESENT",
      severity: sev(integrations.length >= 3 ? 20 : 14),
      title: `${integrations.length} integration(s) hold standing access`,
      detail: `${list}. Integrations authorize through their own OAuth2 grant, so revoking a member's access does not revoke theirs. Each is a separate way in that never appears in a member list.`,
      weight: 14 + (integrations.length - 1) * 4,
    },
  ];
}

/** A permanent invite outlives every moderation action you take later. */
export function inviteFindings(invites) {
  if (!invites.length) return [];
  const permanent = invites.filter((i) => !i.expiresAt || i.maxAge === 0);
  if (!permanent.length) return [];

  const named = permanent
    .slice(0, 5)
    .map((i) => `${i.code} (${i.inviter?.tag ?? i.inviter?.id ?? "unknown"})`)
    .join(", ");
  return [
    {
      code: "INVITE_PERMANENT",
      severity: sev(permanent.length >= 10 ? 22 : 14),
      title: `${permanent.length} invite(s) never expire`,
      detail: `${named}${permanent.length > 5 ? `, and ${permanent.length - 5} more` : ""}. A permanent invite is a door that stays open after the raid it was made for.`,
      weight: 14 + Math.min(permanent.length, 10) * 2,
    },
  ];
}

/** Guild-level settings that let an account be taken over or mass-joined. */
export function settingsFindings({ mfaLevel, verificationLevel, explicitContentFilter, vanityCode }) {
  const findings = [];

  if (mfaLevel === 0) {
    findings.push({
      code: "MFA_NOT_REQUIRED",
      severity: sev(26),
      title: "Administrator actions do not require 2FA",
      detail:
        "A password alone is enough to use an Administrator account here. Session-token theft and credential stuffing both work without a second factor, which is how most Discord accounts are actually taken.",
      weight: 26,
    });
  }

  if (verificationLevel < 1) {
    findings.push({
      code: "JOIN_GATE_NONE",
      severity: sev(16),
      title: "No gate on who can join",
      detail:
        "Any account, including one created minutes ago, can join. Verification level 1 (verified email) is the cheapest raid defence there is.",
      weight: 16,
    });
  }

  if (explicitContentFilter === 0) {
    findings.push({
      code: "CONTENT_FILTER_OFF",
      severity: "low",
      title: "Explicit content filter is off",
      detail: "The gateway-level filter for unverified members is disabled. This is a hygiene setting, not an exploit, but it costs nothing to turn on.",
      weight: 6,
    });
  }

  if (vanityCode) {
    findings.push({
      code: "VANITY_PERMANENT",
      severity: "low",
      title: `Vanity invite ${vanityCode} cannot be revoked`,
      detail:
        "The vanity URL is a permanent join path by design. Its power is that it can never be invalidated, only reassigned, so it is worth knowing it exists.",
      weight: 5,
    });
  }

  return findings;
}
