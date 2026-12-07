import { PermissionFlagsBits } from "discord.js";

/** Permissions that, if held by a role that is not an admin role, widen the blast radius of one stolen token. */
export const RISKY_PERMISSIONS = [
  { flag: PermissionFlagsBits.Administrator, weight: 40, label: "Administrator" },
  { flag: PermissionFlagsBits.ManageGuild, weight: 15, label: "Manage Server" },
  { flag: PermissionFlagsBits.ManageWebhooks, weight: 12, label: "Manage Webhooks" },
  { flag: PermissionFlagsBits.ManageRoles, weight: 12, label: "Manage Roles" },
  { flag: PermissionFlagsBits.ManageChannels, weight: 10, label: "Manage Channels" },
  { flag: PermissionFlagsBits.KickMembers, weight: 5, label: "Kick Members" },
  { flag: PermissionFlagsBits.BanMembers, weight: 5, label: "Ban Members" },
  { flag: PermissionFlagsBits.MentionEveryone, weight: 8, label: "Mention @everyone" },
];

/** Permissions a bot never needs. Presence here is a finding, not a score. */
export const FORBIDDEN_FOR_BOTS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.BanMembers,
];

/** How many accounts may hold each permission before it is considered shared. */
export const HOLDER_LIMITS = {
  [PermissionFlagsBits.Administrator]: 2,
  [PermissionFlagsBits.ManageGuild]: 3,
  [PermissionFlagsBits.ManageWebhooks]: 2,
};
