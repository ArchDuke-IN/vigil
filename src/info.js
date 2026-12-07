import { TONE } from "./theme.js";

/** 93784 seconds -> "1d 2h". Zero units are dropped, never printed as "0d". */
export function uptime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  if (m) return `${m}m`;
  return `${s}s`;
}

export function bytes(n) {
  if (!Number.isFinite(n) || n < 0) return "?";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${i === 0 ? v : v.toFixed(1)} ${units[i]}`;
}

/** Discord timestamps render in every reader's own timezone and language. */
export function stamp(ms, style = "D") {
  return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

export function relative(ms) {
  return stamp(ms, "R");
}

/** Gate that actually stops an account, ordered by how hard it is to bypass. */
export function verificationLabel(level) {
  switch (level) {
    case 0: return { text: "none — any account can join and post", weak: true };
    case 1: return { text: "low — verified email only", weak: true };
    case 2: return { text: "medium — registered on Discord 5+ minutes", weak: false };
    case 3: return { text: "high — member of this server 10+ minutes", weak: false };
    case 4: return { text: "highest — verified phone number", weak: false };
    default: return { text: `unknown (${level})`, weak: true };
  }
}

export function botEmbed(client, { commands = 0 } = {}) {
  const ready = client.readyAt ? client.readyAt.getTime() : Date.now();
  const ping = Math.max(0, Math.round(client.ws?.ping ?? 0));
  const guilds = client.guilds.cache.size;
  const members = client.guilds.cache.reduce((n, g) => n + (g.memberCount ?? 0), 0);
  const channels = client.guilds.cache.reduce((n, g) => n + (g.channels?.cache?.size ?? 0), 0);
  const mem = process.memoryUsage();

  return {
    color: TONE.note,
    author: {
      name: client.user.username,
      icon_url: client.user.displayAvatarURL?.() ?? undefined,
    },
    title: "running",
    description: [
      `**uptime** ${uptime(Date.now() - ready)}`,
      `**gateway** ${ping}ms`,
      `**memory** ${bytes(mem.rss)} rss`,
      `**node** ${process.version}`,
    ].join("  \u00B7  "),
    fields: [
      { name: "servers", value: String(guilds), inline: true },
      { name: "members seen", value: members.toLocaleString("en-US"), inline: true },
      { name: "channels seen", value: channels.toLocaleString("en-US"), inline: true },
      { name: "commands", value: String(commands), inline: true },
      { name: "started", value: ready ? relative(ready) : "just now", inline: true },
    ],
    footer: { text: "vigil \u00B7 keeps its own house in order" },
    timestamp: new Date().toISOString(),
  };
}

export function serverEmbed(guild) {
  const created = guild.createdTimestamp ?? Date.now();
  const v = verificationLabel(guild.verificationLevel ?? 0);
  const members = guild.memberCount ?? 0;
  const bots = guild.members?.cache?.filter((m) => m.user.bot).length ?? 0;

  const fields = [
    { name: "members", value: members.toLocaleString("en-US"), inline: true },
    { name: "boosts", value: `${guild.premiumSubscriptionCount ?? 0} (tier ${guild.premiumTier ?? 0})`, inline: true },
    { name: "created", value: `${stamp(created)} · ${relative(created)}`, inline: true },
    { name: "join gate", value: v.text, inline: false },
  ];

  if (guild.ownerId) fields.push({ name: "owner", value: `<@${guild.ownerId}>`, inline: true });
  if (guild.roles?.cache?.size) fields.push({ name: "roles", value: String(guild.roles.cache.size), inline: true });
  if (bots) fields.push({ name: "bots in cache", value: String(bots), inline: true });

  const icon = guild.iconURL?.({ size: 128 }) ?? undefined;
  return {
    color: v.weak ? TONE.warn : TONE.clean,
    author: { name: guild.name, icon_url: icon },
    title: guild.name,
    description: [
      guild.description ? `*${guild.description}*` : null,
      `id \`${guild.id}\``,
      v.weak ? "**the join gate is open — anyone can walk in**" : "the join gate holds",
    ]
      .filter(Boolean)
      .join("\n"),
    thumbnail: icon ? { url: icon } : undefined,
    fields,
    footer: { text: "run /vigil posture for what widens it" },
    timestamp: new Date().toISOString(),
  };
}

export function userEmbed(member) {
  const user = member.user ?? member;
  const joined = member.joinedTimestamp;
  const created = user.createdTimestamp ?? Date.now();
  const roles = member.roles?.cache
    ?.filter((r) => r.id !== (member.guild?.id ?? r.id))
    .sort((a, b) => b.position - a.position)
    .map((r) => `<@&${r.id}>`);

  const fields = [];
  if (joined) fields.push({ name: "joined", value: `${stamp(joined)} · ${relative(joined)}`, inline: true });
  fields.push({ name: "account", value: `${stamp(created)} · ${relative(created)}`, inline: true });
  if (member.joinedTimestamp) {
    const age = (member.joinedTimestamp - created) / 86400e3;
    // A join minutes after account creation is the cheapest tell of a raid alt.
    fields.push({
      name: "account age at join",
      value: age < 1 ? "under a day — treat as unverified" : `${Math.floor(age)}d`,
      inline: true,
    });
  }
  if (roles) {
    fields.push({
      name: `roles (${roles.length})`,
      value: roles.slice(0, 20).join(" ") || "none",
      inline: false,
    });
  }

  const avatar = user.displayAvatarURL?.({ size: 128 }) ?? undefined;
  return {
    color: user.bot ? TONE.note : TONE.clean,
    author: { name: user.tag ?? user.username, icon_url: avatar },
    title: user.bot ? "bot account" : "member",
    thumbnail: avatar ? { url: avatar } : undefined,
    description: `id \`${user.id}\``,
    fields,
    footer: { text: "a session, not a person" },
    timestamp: new Date().toISOString(),
  };
}
