import test from "node:test";
import assert from "node:assert/strict";
import { bytes, serverEmbed, uptime, userEmbed, verificationLabel } from "../src/info.js";

test("uptime drops zero units instead of printing 0d", () => {
  assert.equal(uptime(45_000), "45s");
  assert.equal(uptime(90 * 60_000), "1h 30m");
  assert.equal(uptime(26 * 3600_000), "1d 2h");
  assert.equal(uptime(-5), "0s");
});

test("bytes scales and never reports a negative size", () => {
  assert.equal(bytes(512), "512 B");
  assert.equal(bytes(1536), "1.5 KB");
  assert.equal(bytes(-1), "?");
});

test("a server with no join gate is marked weak, a strict one is not", () => {
  assert.equal(verificationLabel(0).weak, true);
  assert.equal(verificationLabel(4).weak, false);
  assert.equal(verificationLabel(99).weak, true);
});

const guild = {
  id: "1",
  name: "Chillcafe",
  ownerId: "2",
  memberCount: 3,
  createdTimestamp: 1_600_000_000_000,
  premiumSubscriptionCount: 0,
  premiumTier: 0,
  verificationLevel: 0,
  iconURL: () => null,
  roles: { cache: { size: 5 } },
  members: { cache: [{ user: { bot: false } }, { user: { bot: true } }] },
};

test("server embed warns in the description when the gate is open", () => {
  const embed = serverEmbed(guild);
  assert.match(embed.description, /join gate is open/);
  assert.equal(embed.color, 0xe0a43a);
  assert.ok(embed.fields.some((f) => f.name === "join gate"));
});

test("a member who joined the same day as signup is flagged, not scored clean", () => {
  const created = 1_700_000_000_000;
  const embed = userEmbed({
    user: { id: "9", username: "alt", createdTimestamp: created, displayAvatarURL: () => null },
    joinedTimestamp: created + 3600_000,
    roles: { cache: [] },
    guild: { id: "1" },
  });
  const field = embed.fields.find((f) => f.name === "account age at join");
  assert.match(field.value, /unverified/);
});
