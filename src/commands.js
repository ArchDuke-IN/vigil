import {
  AuditLogEvent,
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { inspectGuild, score } from "./analyze.js";
import { auditLine, findingEmbeds, postureEmbed } from "./report.js";

const CANARY_NAME = "do-not-post";
const CANARY_CATEGORY = "vigil";

export const commands = [
  new SlashCommandBuilder()
    .setName("vigil")
    .setDescription("Guild security posture")
    .addSubcommand((s) => s.setName("posture").setDescription("One number, and what to fix first"))
    .addSubcommand((s) => s.setName("audit").setDescription("Full findings list"))
    .addSubcommand((s) => s.setName("watchlist").setDescription("Who holds Administrator and Manage Server"))
    .addSubcommand((s) => s.setName("canary").setDescription("Create or re-arm the honeypot channel"))
    .addSubcommand((s) => s.setName("shield").setDescription("Mirror the audit log to MIRROR_GUILD_ID"))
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

  await interaction.deferReply({ ephemeral: sub !== "posture" });

  if (sub === "posture" || sub === "audit") {
    await guild.members.fetch();
    const posture = inspectGuild(guild);
    if (sub === "posture") {
      return interaction.editReply({ embeds: [postureEmbed(guild, posture)] });
    }
    const embeds = findingEmbeds(posture);
    return interaction.editReply({
      embeds: embeds.length ? embeds : [postureEmbed(guild, posture)],
    });
  }

  if (sub === "watchlist") {
    await guild.members.fetch();
    const admins = guild.members.cache.filter((m) =>
      m.permissions.has(PermissionFlagsBits.Administrator)
    );
    const managers = guild.members.cache.filter(
      (m) =>
        !m.permissions.has(PermissionFlagsBits.Administrator) &&
        m.permissions.has(PermissionFlagsBits.ManageGuild)
    );
    const fmt = (m) => `<@${m.id}>${m.user.bot ? " `bot`" : ""}`;
    return interaction.editReply({
      embeds: [
        {
          color: admins.size > 3 ? 0xc8342a : 0x6fe3c4,
          title: "watchlist",
          fields: [
            { name: `Administrator (${admins.size})`, value: admins.map(fmt).join("\n") || "none", inline: false },
            { name: `Manage Server (${managers.size})`, value: managers.map(fmt).join("\n") || "none", inline: false },
          ],
          footer: { text: "each entry is a session that can be taken" },
        },
      ],
    });
  }

  if (sub === "canary") {
    const existing = guild.channels.cache.find((c) => c.name === CANARY_NAME);
    if (existing) {
      await setCanaryOverwrites(guild, existing);
      return interaction.editReply({
        content: `canary re-armed: <#${existing.id}>. Any write there is reported.`,
      });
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

  for (const role of risky.values()) {
    await role.setPermissions(
      role.permissions.remove(PermissionFlagsBits.CreateInstantInvite),
      "vigil lockdown"
    );
  }

  const key = `vigil_lockdown_${guild.id}`;
  interaction.client.vigilLockdowns ??= new Map();
  interaction.client.vigilLockdowns.set(key, plan);

  return interaction.editReply({
    embeds: [
      {
        color: 0xe0a43a,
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
  const key = `vigil_lockdown_${guild.id}`;
  const plan = interaction.client.vigilLockdowns?.get(key);
  if (!plan) {
    return interaction.editReply({ content: "No lockdown on record for this guild in this process." });
  }
  const restored = [];
  for (const entry of plan) {
    const role = guild.roles.cache.get(entry.id);
    if (!role || !role.editable) continue;
    if (entry.hadCreateInvite) {
      await role.setPermissions(
        role.permissions.add(PermissionFlagsBits.CreateInstantInvite),
        "vigil lockdown revert"
      );
      restored.push(role.name);
    }
  }
  interaction.client.vigilLockdowns.delete(key);
  return interaction.editReply({
    content: restored.length ? `restored: ${restored.join(", ")}` : "Nothing to restore.",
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
  if (message.channel?.name !== CANARY_NAME) return;

  const author = message.author;
  const isBot = author.bot;
  const viaWebhook = Boolean(message.webhookId);

  const reason = viaWebhook
    ? "webhook"
    : isBot
      ? "bot token"
      : "user session";

  const guild = message.guild;
  await message.delete().catch(() => null);

  if (viaWebhook) {
    await message.channel?.send({
      embeds: [
        {
          color: 0xc8342a,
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
        color: 0xc8342a,
        title: "canary tripped",
        description: `**${author.tag}** (${author.id}) wrote into the bait channel.\nSource: \`${reason}\`${isBot ? " \u2014 rotate the bot token" : " \u2014 treat as a stolen session span"}`,
        footer: { text: "acting on the token, not the person" },
      },
    ],
  });
}
