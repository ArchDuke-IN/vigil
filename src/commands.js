import {
  AuditLogEvent,
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { inspectGuild, score } from "./analyze.js";
import { attribute, auditFindings } from "./audit.js";
import { botEmbed, serverEmbed, userEmbed } from "./info.js";
import { auditLine, findingEmbeds, postureEmbed } from "./report.js";
import { TONE } from "./theme.js";
import { applyRestore, diffSnapshot, restorePlan, snapshotGuild } from "./restore.js";
import { fetchSurface } from "./surface.js";

/** Split members by the power they hold. Pure, so it is testable. */
export function splitWatchlist(members) {
  const admins = members.filter((m) => m.permissions.has(PermissionFlagsBits.Administrator));
  const managers = members.filter(
    (m) =>
      !m.permissions.has(PermissionFlagsBits.Administrator) &&
      m.permissions.has(PermissionFlagsBits.ManageGuild)
  );
  return { admins, managers };
}

const CANARY_NAME = "do-not-post";
const CANARY_CATEGORY = "vigil";

export const commands = [
  new SlashCommandBuilder()
    .setName("vigil")
    .setDescription("Guild security posture")
    .addSubcommand((s) => s.setName("posture").setDescription("One number, and what to fix first"))
    .addSubcommand((s) => s.setName("bot").setDescription("Uptime, latency and the servers vigil is in"))
    .addSubcommand((s) => s.setName("server").setDescription("What this server is, and whether the join gate holds"))
    .addSubcommand((s) =>
      s.setName("user").setDescription("Account age against join age, and what they hold")
        .addUserOption((o) => o.setName("target").setDescription("Who to look at"))
    )
    .addSubcommand((s) => s.setName("audit").setDescription("Full findings list"))
    .addSubcommand((s) => s.setName("watchlist").setDescription("Who holds Administrator and Manage Server"))
    .addSubcommand((s) => s.setName("canary").setDescription("Create or re-arm the honeypot channel"))
    .addSubcommand((s) => s.setName("shield").setDescription("Mirror the audit log to MIRROR_GUILD_ID"))
    .addSubcommand((s) =>
      s.setName("timeline").setDescription("Who did what in the audit log, by executor")
        .addIntegerOption((o) =>
          o.setName("hours").setDescription("How far back to read (default 24)").setMinValue(1).setMaxValue(168)
        )
    )
    .addSubcommand((s) => s.setName("restore").setDescription("Show what a nuke took, from the last snapshot"))
    .addSubcommand((s) =>
      s
        .setName("lockdown")
        .setDescription("Remove invite creation from risky roles and record what changed")
        .addBooleanOption((o) => o.setName("revert").setDescription("Undo the last lockdown"))
    ),
];

export async function handleVigil(interaction) {
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  if (!guild) return interaction.reply({ content: "Guild only.", ephemeral: true });

  await interaction.deferReply({ ephemeral: sub !== "posture" && sub !== "server" });

  // The GuildMembers intent keeps the cache complete; a bulk fetch spends a
  // rate-limited opcode 8 request (1 per 10s) and throws when throttled.
  const members = () => guild.members.cache;

  if (sub === "bot") {
    return interaction.editReply({ embeds: [botEmbed(interaction.client, { commands: 11 })] });
  }

  if (sub === "server") {
    return interaction.editReply({ embeds: [serverEmbed(guild)] });
  }

  if (sub === "user") {
    const target = interaction.options.getMember("target") ?? interaction.member;
    if (!target) {
      return interaction.editReply({ content: "That account is not in this server." });
    }
    return interaction.editReply({ embeds: [userEmbed(target)] });
  }

  if (sub === "posture" || sub === "audit") {
    const surface = await fetchSurface(guild);
    const posture = inspectGuild(guild, surface);
    // Keep the last good shape on disk. Taken after a read, so it records what
    // the server looked like, not what an attacker left behind.
    if (sub === "posture") {
      interaction.client.vigilStore.set(`snapshot:${guild.id}`, snapshotGuild(guild));
    }
    if (sub === "posture") {
      return interaction.editReply({ embeds: [postureEmbed(guild, posture)] });
    }
    const embeds = findingEmbeds(posture);
    return interaction.editReply({
      embeds: embeds.length ? embeds : [postureEmbed(guild, posture)],
    });
  }

  if (sub === "watchlist") {
    const { admins, managers } = splitWatchlist(members());
    const fmt = (m) => `<@${m.id}>${m.user.bot ? " `bot`" : ""}`;
    return interaction.editReply({
      embeds: [
        {
          color: admins.length > 3 ? TONE.alert : TONE.clean,
          title: "watchlist",
          fields: [
            { name: `Administrator (${admins.length})`, value: admins.map(fmt).join("\n") || "none", inline: false },
            { name: `Manage Server (${managers.length})`, value: managers.map(fmt).join("\n") || "none", inline: false },
          ],
          footer: { text: "each entry is a session that can be taken" },
        },
      ],
    });
  }

  if (sub === "canary") {
    // Match the recorded id, never the name: a thread or a renamed channel
    // would otherwise trip the honeypot and ban someone innocent.
    const armed = interaction.client.vigilStore.get(`canary:${guild.id}`);
    const existing = armed ? guild.channels.cache.get(armed.channelId) : null;
    if (existing) {
      await setCanaryOverwrites(guild, existing);
      return interaction.editReply({
        content: `canary re-armed: <#${existing.id}>. Any write there is reported.`,
      });
    }
    if (armed) {
      interaction.client.vigilStore.delete(`canary:${guild.id}`);
    }
    const category =
      guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === CANARY_CATEGORY) ??
      (await guild.channels.create({ name: CANARY_CATEGORY, type: ChannelType.GuildCategory }));

    const channel = await guild.channels.create({
      name: CANARY_NAME,
      type: ChannelType.GuildText,
      parent: category.id,
      topic: "This channel is bait. Nothing legitimate is ever posted here.",
    });
    await setCanaryOverwrites(guild, channel);
    interaction.client.vigilStore.set(`canary:${guild.id}`, {
      channelId: channel.id,
      armedAt: new Date().toISOString(),
    });
    return interaction.editReply({
      content: `canary armed: <#${channel.id}>. Any write there is reported.`,
    });
  }

  if (sub === "shield") {
    const mirrorId = process.env.MIRROR_GUILD_ID;
    if (!mirrorId) {
      return interaction.editReply({
        content: "Set MIRROR_GUILD_ID to a second guild the bot is in, then run this again.",
      });
    }
    const mirror = await guild.client.guilds.fetch(mirrorId).catch(() => null);
    if (!mirror) {
      return interaction.editReply({ content: "The bot cannot see that guild." });
    }
    const channel = await ensureMirrorChannel(mirror);
    const watched = (guild.client.vigilWatched ??= new Set());
    watched.add(guild.id);
    guild.client.vigilMirrorChannelId = channel.id;
    return interaction.editReply({
      content: `shielding. audit events from ${guild.name} now land in <#${channel.id}>.`,
    });
  }

  if (sub === "timeline") {
    const hours = interaction.options.getInteger("hours") ?? 24;
    const since = new Date(Date.now() - hours * 3600e3);
    const log = await guild.fetchAuditLogs({ limit: 100 });
    const entries = [...log.entries.values()].filter((e) => (e.createdTimestamp ?? 0) >= since.getTime());
    if (entries.length === 0) {
      return interaction.editReply({ content: `No audit entries in the last ${hours}h.` });
    }
    const attributed = attribute(entries);
    const findings = auditFindings(attributed);
    const fmtTime = (ms) => (ms == null ? "?" : new Date(ms).toISOString().slice(11, 19));
    const rows = attributed.slice(0, 10).map((r) => {
      const name = r.actor.tag ?? r.actor.id ?? "unknown";
      return `**${name}**${r.actor.bot ? " `bot`" : ""} - ${r.total} action(s), ${r.destructive} destructive, ${r.escalation} grant(s) - ${fmtTime(r.first)}..${fmtTime(r.last)}`;
    });
    return interaction.editReply({
      embeds: [
        {
          color: findings.length ? TONE.alert : TONE.clean,
          title: `audit timeline - ${hours}h`,
          description: `${entries.length} entries, ${attributed.length} executor(s)\n\n${rows.join("\n")}`,
          fields: findings.slice(0, 4).map((f) => ({ name: f.title, value: f.detail, inline: false })),
          footer: { text: "read from the audit log, attributed to the account that acted" },
        },
      ],
    });
  }

  if (sub === "restore") {
    const snapshot = interaction.client.vigilStore.get(`snapshot:${guild.id}`);
    if (!snapshot) {
      return interaction.editReply({ content: "No snapshot on record. posture takes one automatically." });
    }
    const diff = diffSnapshot(snapshot, guild);
    const plan = restorePlan(snapshot, guild);
    const lines = [
      `snapshot from ${snapshot.capturedAt}`,
      `${diff.summary.rolesLost} role(s) and ${diff.summary.channelsLost} channel(s) are gone.`,
    ];
    if (plan.roles.length) lines.push(`roles: ${plan.roles.map((r) => r.name).join(", ")}`);
    if (plan.channels.length) lines.push(`channels: ${plan.channels.map((c) => c.name).join(", ")}`);
    if (plan.orphans.length) lines.push(`cannot place, parent also gone: ${plan.orphans.map((c) => c.name).join(", ")}`);

    // Rebuilding is the requested behaviour, so it runs here rather than asking
    // first. A healthy guild skips without touching anything.
    const applied = await applyRestore(plan, guild);
    if (applied.skipped) {
      return interaction.editReply({
        embeds: [{ color: TONE.clean, title: "nothing to restore", description: lines.join("\n") }],
      });
    }

    const rebuilt = applied.roles.length + applied.channels.length;
    if (rebuilt) {
      const parts = [];
      if (applied.roles.length) parts.push(`${applied.roles.length} role(s)`);
      if (applied.channels.length) parts.push(`${applied.channels.length} channel(s)`);
      lines.push(`rebuilt: ${parts.join(" and ")}`);
    }
    if (applied.failed.length) {
      lines.push(
        `could not rebuild: ${applied.failed.map((f) => `${f.name} (${f.why})`).join("; ")}`
      );
    }
    if (plan.orphans.length) {
      lines.push("orphans stay unbuilt: recreate the category first, then run restore again.");
    }

    return interaction.editReply({
      embeds: [
        {
          color: applied.failed.length ? TONE.warn : TONE.clean,
          title: applied.failed.length ? "restore incomplete" : "restored",
          description: lines.join("\n"),
          footer: { text: "new ids are issued; permissions and overwrites are not reprinted" },
        },
      ],
    });
  }

  if (sub === "lockdown") {
    const revert = interaction.options.getBoolean("revert");
    return revert ? revertLockdown(interaction, guild) : applyLockdown(interaction, guild);
  }

  return interaction.editReply({ content: "unknown subcommand" });
}

async function setCanaryOverwrites(guild, channel) {
  await channel.permissionOverwrites.set([
    {
      id: guild.roles.everyone.id,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages],
      deny: [],
    },
  ]);
}

async function ensureMirrorChannel(mirrorGuild) {
  await mirrorGuild.channels.fetch();
  const found = mirrorGuild.channels.cache.find(
    (c) => c.type === ChannelType.GuildText && c.name === "vigil-audit"
  );
  if (found) return found;
  return mirrorGuild.channels.create({
    name: "vigil-audit",
    type: ChannelType.GuildText,
    topic: "Read-only mirror. If the origin server is nuked, this is the evidence.",
  });
}

/** Lockdown is reversible by design: record every change before making it. */
async function applyLockdown(interaction, guild) {
  const risky = guild.roles.cache.filter(
    (r) =>
      !r.managed &&
      r.id !== guild.roles.everyone.id &&
      r.permissions.has(PermissionFlagsBits.ManageGuild) &&
      r.editable
  );

  const plan = risky.map((r) => ({
    id: r.id,
    name: r.name,
    hadCreateInvite: r.permissions.has(PermissionFlagsBits.CreateInstantInvite),
  }));

  // Record before changing anything. If the process dies mid-loop, the plan
  // on disk still describes the original state, so revert stays honest.
  const key = `lockdown:${guild.id}`;
  interaction.client.vigilStore.set(key, { plan, appliedAt: new Date().toISOString() });

  for (const role of risky.values()) {
    if (!role.permissions.has(PermissionFlagsBits.CreateInstantInvite)) continue;
    await role.setPermissions(
      role.permissions.remove(PermissionFlagsBits.CreateInstantInvite),
      "vigil lockdown"
    );
  }

  return interaction.editReply({
    embeds: [
      {
        color: TONE.warn,
        title: "lockdown applied",
        description:
          plan.length === 0
            ? "No role needed changing."
            : plan
                .map((p) => `\u2022 **${p.name}** \u2014 ${p.hadCreateInvite ? "invite creation removed" : "unchanged"}`)
                .join("\n"),
        footer: { text: "run /vigil lockdown revert=true to undo" },
      },
    ],
  });
}

async function revertLockdown(interaction, guild) {
  const key = `lockdown:${guild.id}`;
  const record = interaction.client.vigilStore.get(key);
  if (!record) {
    return interaction.editReply({ content: "No lockdown on record for this guild." });
  }
  const restored = [];
  const skipped = [];
  for (const entry of record.plan) {
    const role = guild.roles.cache.get(entry.id);
    if (!role || !role.editable) {
      skipped.push(`${entry.name ?? entry.id} (gone or above vigil)`);
      continue;
    }
    // Only restore what this lockdown took. A permission someone granted
    // by hand after the lockdown is theirs to keep.
    if (entry.hadCreateInvite && !role.permissions.has(PermissionFlagsBits.CreateInstantInvite)) {
      await role.setPermissions(
        role.permissions.add(PermissionFlagsBits.CreateInstantInvite),
        "vigil lockdown revert"
      );
      restored.push(role.name);
    }
  }
  interaction.client.vigilStore.delete(key);
  const lines = [];
  if (restored.length) lines.push(`restored: ${restored.join(", ")}`);
  if (skipped.length) lines.push(`could not touch: ${skipped.join(", ")}`);
  return interaction.editReply({
    content: lines.length ? lines.join("\n") : "Nothing to restore.",
  });
}

/**
 * GuildAuditLogEntryCreate: repost to the mirror.
 * Runs on every entry the bot can see, including its own.
 */
export async function onAuditEntry(entry, client) {
  const watched = client.vigilWatched;
  if (!watched || !watched.has(entry.guild?.id ?? "")) return;
  if (!client.vigilMirrorChannelId) return;

  const channel = await client.channels.fetch(client.vigilMirrorChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;

  const destructive = new Set([
    AuditLogEvent.ChannelDelete,
    AuditLogEvent.RoleDelete,
    AuditLogEvent.MemberBanAdd,
    AuditLogEvent.MemberKick,
    AuditLogEvent.WebhookCreate,
    AuditLogEvent.WebhookDelete,
  ]);

  const line = auditLine(entry);
  const loud = destructive.has(entry.action) || entry.changes?.some((c) => c.key === "permissions");

  await channel
    .send({ content: loud ? `\u{1F6A8} ${line}` : line })
    .catch(() => null);

  // A permissions change on a role that holds Administrator is the nuke in progress.
  if (loud && entry.action === AuditLogEvent.RoleUpdate) {
    const guild = client.guilds.cache.get(entry.guild.id);
    if (!guild) return;
    const posture = inspectGuild(guild);
    if (score(posture) < 30) {
      const owner = await guild.fetchOwner().catch(() => null);
      await owner?.send(postureEmbed(guild, posture)).catch(() => null);
    }
  }
}

/** MessageCreate: anything in the canary is a finding, not a user. */
export async function onCanaryWrite(message) {
  const guild = message.guild;
  if (!guild) return;
  // The armed channel id is the only trigger. Matching by name let a thread
  // or a renamed channel provoke a ban on someone who did nothing wrong.
  const armed = message.client.vigilStore?.get(`canary:${guild.id}`);
  if (!armed || message.channelId !== armed.channelId) return;

  const author = message.author;
  const isBot = author.bot;
  const viaWebhook = Boolean(message.webhookId);

  const reason = viaWebhook
    ? "webhook"
    : isBot
      ? "bot token"
      : "user session";

  await message.delete().catch(() => null);

  if (viaWebhook) {
    await message.channel?.send({
      embeds: [
        {
          color: TONE.alert,
          title: "canary tripped \u2014 webhook",
          description: `A webhook posted into a channel nobody posts to. Source: \`${reason}\`\n\nMessage id \`${message.id}\` \u00B7 length ${message.content.length}`,
          footer: { text: "webhook token is a credential; rotate it now" },
        },
      ],
    });
    return;
  }

  const member = await guild.members.fetch(author.id).catch(() => null);
  if (!member) return;

  const canBan = guild.members.me?.permissions.has(PermissionFlagsBits.BanMembers);
  if (canBan && !member.permissions.has(PermissionFlagsBits.Administrator)) {
    await member.ban({ reason: `vigil canary: ${reason}`, deleteMessageSeconds: 3600 }).catch(() => null);
  } else {
    await member.timeout(24 * 3600 * 1000, `vigil canary: ${reason}`).catch(() => null);
  }

  await message.channel?.send({
    embeds: [
      {
        color: TONE.alert,
        title: "canary tripped",
        description: `**${author.tag}** (${author.id}) wrote into the bait channel.\nSource: \`${reason}\`${isBot ? " \u2014 rotate the bot token" : " \u2014 treat as a stolen session span"}`,
        footer: { text: "acting on the token, not the person" },
      },
    ],
  });
}
