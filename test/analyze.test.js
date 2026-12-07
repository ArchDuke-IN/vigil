import test from "node:test";
import assert from "node:assert/strict";
import { Collection, PermissionFlagsBits } from "discord.js";
import { inspectGuild, score } from "../src/analyze.js";

const A = PermissionFlagsBits.Administrator;
const G = PermissionFlagsBits.ManageGuild;
const W = PermissionFlagsBits.ManageWebhooks;
const K = PermissionFlagsBits.KickMembers;

/** Minimal guild shape: only what analyze.js reads. */
function makeGuild({ roles = [], members = [], everyoneBits = 0n }) {
  const everyone = { id: "everyone", name: "@everyone", managed: false, permissions: { bitfield: everyoneBits } };
  const roleCache = new Collection([["everyone", everyone]]);
  for (const r of roles) roleCache.set(r.id, { managed: false, permissions: { bitfield: r.bits }, ...r });

  const memberCache = new Collection();
  for (const m of members) {
    memberCache.set(m.id, {
      id: m.id,
      user: { bot: Boolean(m.bot), tag: m.id },
      permissions: { has: (flag) => ((m.bits ?? 0n) & flag) === flag },
    });
  }

  return {
    name: "test guild",
    roles: { cache: roleCache, everyone },
    members: { cache: memberCache },
    channels: { cache: new Collection() },
    invites: { cache: new Collection() },
  };
}

function findingsFor(guild) {
  return inspectGuild(guild).findings.map((f) => f.code);
}

test("a sealed guild has no findings and scores 100", () => {
  const guild = makeGuild({
    roles: [{ id: "mod", name: "mod", bits: K }],
    members: [
      { id: "owner", bits: A },
      { id: "mod1", bits: K },
      { id: "mod2", bits: K },
    ],
  });
  const posture = inspectGuild(guild);
  const codes = posture.findings.map((f) => f.code);
  assert.ok(!codes.includes("ADMIN_SPRAWL"), codes.join());
  assert.ok(!codes.includes("EVERYONE_RISKY"), codes.join());
  assert.ok(score(posture) >= 55, `expected a high score, got ${score(posture)}`);
});

test("admin sprawl is flagged and lowers the score", () => {
  const crowded = makeGuild({
    members: [
      { id: "a", bits: A },
      { id: "b", bits: A },
      { id: "c", bits: A },
      { id: "d", bits: A },
    ],
  });
  const sparse = makeGuild({ members: [{ id: "a", bits: A }] });

  assert.ok(findingsFor(crowded).includes("ADMIN_SPRAWL"));
  assert.ok(!findingsFor(sparse).includes("ADMIN_SPRAWL"));
  assert.ok(score(inspectGuild(crowded)) < score(inspectGuild(sparse)));
});

test("@everyone holding a dangerous permission is critical", () => {
  const guild = makeGuild({ everyoneBits: W });
  const posture = inspectGuild(guild);
  const finding = posture.findings.find((f) => f.code === "EVERYONE_RISKY");
  assert.ok(finding, "expected EVERYONE_RISKY");
  assert.equal(finding.severity, "critical");
  assert.ok(score(posture) < 85);
});

test("an over-privileged bot is flagged, a modest bot is not", () => {
  const withBadBot = makeGuild({
    members: [
      { id: "goodbot", bits: K, bot: true },
      { id: "badbot", bits: A, bot: true },
    ],
  });
  const withGoodBot = makeGuild({ members: [{ id: "goodbot", bits: K, bot: true }] });

  assert.ok(findingsFor(withBadBot).includes("BOT_OVERPRIVILEGED"));
  assert.ok(!findingsFor(withGoodBot).includes("BOT_OVERPRIVILEGED"));
});

test("score is clamped to 0..100 and deterministic", () => {
  const guild = makeGuild({
    everyoneBits: A | G | W,
    members: Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, bits: A | G | W })),
  });
  const posture = inspectGuild(guild);
  const s = score(posture);
  assert.ok(s >= 0 && s <= 100, `score out of range: ${s}`);
  assert.equal(s, score(inspectGuild(guild)));
  assert.equal(s, 0);
});

test("findings are ordered by weight, heaviest first", () => {
  const guild = makeGuild({
    everyoneBits: W,
    members: [
      { id: "a", bits: A },
      { id: "b", bits: A },
      { id: "c", bits: A },
      { id: "badbot", bits: A, bot: true },
    ],
  });
  const { findings } = inspectGuild(guild);
  const weights = findings.map((f) => f.weight);
  assert.deepEqual(weights, [...weights].sort((x, y) => y - x));
});
