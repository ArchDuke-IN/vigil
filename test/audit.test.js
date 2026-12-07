import assert from "node:assert/strict";
import { test } from "node:test";
import { AuditLogEvent, Collection, PermissionFlagsBits } from "discord.js";
import { attribute, auditFindings, bursts, classify, executorOf } from "../src/audit.js";
import { splitWatchlist } from "../src/commands.js";
import { diffSnapshot, restorePlan, snapshotGuild } from "../src/restore.js";

const T = 1_700_000_000_000;
const entry = (action, executorId, offset = 0, extra = {}) => ({
  action,
  createdTimestamp: T + offset,
  executor: { id: executorId, tag: `user#${executorId}`, bot: false },
  ...extra,
});

test("classify separates taking away from granting", () => {
  assert.equal(classify(AuditLogEvent.ChannelDelete), "destructive");
  assert.equal(classify(AuditLogEvent.RoleUpdate), "escalation");
  assert.equal(classify(AuditLogEvent.MessageDelete), "other");
});

test("executor is named even when the account is gone", () => {
  assert.deepEqual(executorOf({ executor: null }), { id: null, tag: null, bot: false });
});

test("attribution groups by the account that acted", () => {
  const rows = attribute([
    entry(AuditLogEvent.ChannelDelete, "1", 0),
    entry(AuditLogEvent.RoleDelete, "1", 1000),
    entry(AuditLogEvent.MemberKick, "2", 2000),
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].actor.id, "1");
  assert.equal(rows[0].destructive, 2);
  assert.equal(rows[1].destructive, 1);
});

test("a burst is many destructive acts by one account in a short window", () => {
  const quick = attribute([
    entry(AuditLogEvent.ChannelDelete, "1", 0),
    entry(AuditLogEvent.ChannelDelete, "1", 30_000),
    entry(AuditLogEvent.ChannelDelete, "1", 60_000),
  ]);
  assert.equal(bursts(quick).length, 1);

  const slow = attribute([
    entry(AuditLogEvent.ChannelDelete, "1", 0),
    entry(AuditLogEvent.ChannelDelete, "1", 500_000),
    entry(AuditLogEvent.ChannelDelete, "1", 900_000),
  ]);
  assert.equal(bursts(slow).length, 0, "spread over hours is moderation, not a nuke");
});

test("a burst outranks a privilege run", () => {
  const rows = attribute([
    entry(AuditLogEvent.ChannelDelete, "1", 0),
    entry(AuditLogEvent.ChannelDelete, "1", 1000),
    entry(AuditLogEvent.ChannelDelete, "1", 2000),
    entry(AuditLogEvent.RoleUpdate, "2", 3000),
    entry(AuditLogEvent.RoleUpdate, "2", 4000),
    entry(AuditLogEvent.RoleUpdate, "2", 5000),
  ]);
  const codes = auditFindings(rows).map((f) => f.code);
  assert.ok(codes.includes("AUDIT_BURST"));
  assert.ok(codes.includes("AUDIT_PRIVILEGE_RUN"));
});

test("ordinary moderation produces no finding", () => {
  assert.deepEqual(auditFindings(attribute([entry(AuditLogEvent.MemberKick, "1", 0)])), []);
});

const fakeGuild = (roles, channels) => ({
  id: "g1",
  name: "guild",
  roles: { cache: new Collection(roles.map((r) => [r.id, r])) },
  channels: { cache: new Collection(channels.map((c) => [c.id, c])) },
});

const role = (id, position = 0) => ({
  id,
  name: id,
  color: 0,
  hoist: false,
  mentionable: false,
  position,
  permissions: { bitfield: 0n },
  managed: false,
});
const channel = (id, parentId = null, position = 0) => ({
  id,
  name: id,
  type: 0,
  parentId,
  rawPosition: position,
  topic: null,
  nsfw: false,
});

test("a snapshot records what a restore would need", () => {
  const snap = snapshotGuild(fakeGuild([role("r1", 3)], [channel("c1")]));
  assert.equal(snap.roles[0].permissions, "0");
  assert.equal(snap.channels[0].id, "c1");
  assert.ok(snap.capturedAt);
});

test("a diff names what a nuke took", () => {
  const snap = snapshotGuild(fakeGuild([role("r1"), role("r2")], [channel("c1"), channel("c2")]));
  const after = fakeGuild([role("r1")], [channel("c1")]);
  const diff = diffSnapshot(snap, after);
  assert.deepEqual(diff.missingRoles.map((r) => r.id), ["r2"]);
  assert.deepEqual(diff.missingChannels.map((c) => c.id), ["c2"]);
  assert.equal(diff.summary.channelsLost, 1);
});

test("restore order puts a parent before its children", () => {
  const snap = snapshotGuild(
    fakeGuild([], [channel("cat"), channel("kid", "cat"), channel("grand", "kid")])
  );
  const plan = restorePlan(snap, fakeGuild([], []));
  assert.deepEqual(plan.channels.map((c) => c.id), ["cat", "kid", "grand"]);
  assert.deepEqual(plan.orphans, []);
});

test("a child whose parent never comes back is reported, not dropped", () => {
  const snap = snapshotGuild(fakeGuild([], [channel("kid", "gone-parent")]));
  const plan = restorePlan(snap, fakeGuild([], []));
  assert.deepEqual(plan.channels, []);
  assert.deepEqual(plan.orphans.map((c) => c.id), ["kid"]);
});

test("watchlist splits Administrator from Manage Server", () => {
  const mk = (id, perms) => ({ id, permissions: { has: (f) => perms.includes(f) } });
  const { admins, managers } = splitWatchlist([
    mk("a", [PermissionFlagsBits.Administrator]),
    mk("m", [PermissionFlagsBits.ManageGuild]),
    mk("n", []),
  ]);
  assert.deepEqual(admins.map((m) => m.id), ["a"]);
  assert.deepEqual(managers.map((m) => m.id), ["m"]);
});
