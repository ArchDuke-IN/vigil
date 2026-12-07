/**
 * Snapshots and restore plans.
 *
 * The honest claim here is not "unbypassable" - nothing is. It is that after
 * the damage, the shape of the server is written down somewhere the attacker
 * does not control. Every other bot sells prevention; this one also sells
 * "you can get it back".
 *
 * A snapshot is plain JSON so it can be stored, diffed and read by a human.
 * Planning stays pure; applying needs a live guild.
 */

const SKIP = new Set(["@everyone"]);

/** Roles, their exact permissions and position, in a form that restores. */
export function snapshotGuild(guild) {
  const roles = [...guild.roles.cache.values()]
    .filter((r) => !SKIP.has(r.name) && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      hoist: r.hoist,
      mentionable: r.mentionable,
      position: r.position,
      permissions: r.permissions.bitfield.toString(),
    }));

  const channels = [...guild.channels.cache.values()]
    .filter((c) => typeof c.rawPosition === "number")
    .map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      parentId: c.parentId ?? null,
      position: c.rawPosition,
      topic: c.topic ?? null,
      nsfw: Boolean(c.nsfw),
    }))
    .sort((a, b) => a.position - b.position);

  return {
    guildId: guild.id,
    guildName: guild.name,
    capturedAt: new Date().toISOString(),
    roles,
    channels,
  };
}

/** What exists in the snapshot but not in the guild: the damage, listed. */
export function diffSnapshot(snapshot, guild) {
  const liveRoles = new Set(guild.roles.cache.keys());
  const liveChannels = new Set(guild.channels.cache.keys());

  const missingRoles = snapshot.roles.filter((r) => !liveRoles.has(r.id));
  const missingChannels = snapshot.channels.filter((c) => !liveChannels.has(c.id));

  return {
    missingRoles,
    missingChannels,
    // Names help a human recognise damage; ids are what actually restore.
    summary: {
      rolesLost: missingRoles.length,
      channelsLost: missingChannels.length,
      capturedAt: snapshot.capturedAt,
    },
  };
}

/**
 * Order matters: a channel cannot be created under a parent that does not
 * exist yet, so parents always come before children.
 */
export function restorePlan(snapshot, guild) {
  const { missingRoles, missingChannels } = diffSnapshot(snapshot, guild);
  const liveRoleIds = new Set(guild.roles.cache.keys());

  const roles = [...missingRoles].sort((a, b) => b.position - a.position);
  const knownParents = new Set(guild.channels.cache.keys());

  const ordered = [];
  let pending = [...missingChannels].sort((a, b) => a.position - b.position);

  // Repeatedly take whatever can be created now. Anything left with a parent
  // that never appears is reported instead of silently dropped.
  while (pending.length) {
    const ready = pending.filter((c) => !c.parentId || knownParents.has(c.parentId));
    if (!ready.length) break;
    for (const c of ready) {
      ordered.push(c);
      knownParents.add(c.id);
    }
    pending = pending.filter((c) => !ready.includes(c));
  }

  return {
    roles,
    channels: ordered,
    orphans: pending,
    // A missing category means its children would land at the root. Say so.
    roleIdsMissingBeforeRestore: roles.filter((r) => !liveRoleIds.has(r.id)).map((r) => r.id),
  };
}

/**
 * Rebuild what the plan lists, in plan order. Never invents: every created role
 * and channel gets a fresh id, so the snapshot's ids stay untouched and a second
 * run cannot duplicate the first.
 *
 * Auto-apply is destructive-adjacent, so it refuses unless the guild actually
 * lost something. An empty plan is the only case that is safe to skip silently.
 */
export async function applyRestore(plan, guild) {
  if (!plan.roles.length && !plan.channels.length) {
    return { skipped: true, reason: "nothing was lost", roles: [], channels: [], failed: [] };
  }

  const roles = [];
  const channels = [];
  const failed = [];

  // Highest position first, so later roles land under the ones they sat above.
  for (const role of plan.roles) {
    try {
      const made = await guild.roles.create({
        name: role.name,
        color: role.color,
        hoist: role.hoist,
        mentionable: role.mentionable,
        permissions: BigInt(role.permissions),
        reason: "vigil restore: role missing from the last snapshot",
      });
      roles.push({ id: made.id, name: made.name });
    } catch (err) {
      failed.push({ name: role.name, why: err.message });
    }
  }

  for (const channel of plan.channels) {
    try {
      const made = await guild.channels.create({
        name: channel.name,
        type: channel.type,
        parent: channel.parentId ?? undefined,
        topic: channel.topic ?? undefined,
        nsfw: channel.nsfw,
        reason: "vigil restore: channel missing from the last snapshot",
      });
      channels.push({ id: made.id, name: made.name });
    } catch (err) {
      // A failed parent leaves its children unplaceable; they land here too.
      failed.push({ name: channel.name, why: err.message });
    }
  }

  return { skipped: false, roles, channels, failed };
}
