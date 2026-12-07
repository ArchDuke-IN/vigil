import test from "node:test";
import assert from "node:assert/strict";
import { applyRestore } from "../src/restore.js";

function fakeGuild({ failOn = [] } = {}) {
  const created = { roles: [], channels: [] };
  let n = 0;
  const guild = {
    created,
    roles: {
      create: async (opts) => {
        if (failOn.includes(opts.name)) throw new Error("Missing Permissions");
        created.roles.push(opts);
        return { id: `r${++n}`, name: opts.name };
      },
    },
    channels: {
      create: async (opts) => {
        if (failOn.includes(opts.name)) throw new Error("Missing Permissions");
        created.channels.push(opts);
        return { id: `c${++n}`, name: opts.name };
      },
    },
  };
  return guild;
}

const emptyPlan = { roles: [], channels: [], orphans: [], roleIdsMissingBeforeRestore: [] };

test("an empty plan creates nothing, and says it skipped", async () => {
  const guild = fakeGuild();
  const res = await applyRestore(emptyPlan, guild);
  assert.equal(res.skipped, true);
  assert.equal(guild.created.roles.length, 0);
  assert.equal(guild.created.channels.length, 0);
});

test("roles and channels are rebuilt in plan order", async () => {
  const guild = fakeGuild();
  const plan = {
    ...emptyPlan,
    roles: [{ name: "Moderator", position: 2, permissions: "0", color: 0, hoist: false, mentionable: false }],
    channels: [
      { name: "mod-log", type: 0, parentId: null, topic: "t", nsfw: false },
      { name: "general", type: 0, parentId: null, topic: null, nsfw: false },
    ],
  };
  const res = await applyRestore(plan, guild);
  assert.equal(res.skipped, false);
  assert.deepEqual(guild.created.roles.map((r) => r.name), ["Moderator"]);
  assert.deepEqual(guild.created.channels.map((c) => c.name), ["mod-log", "general"]);
  assert.equal(res.failed.length, 0);
});

test("a role that cannot be created is reported, not thrown", async () => {
  const guild = fakeGuild({ failOn: ["Moderator"] });
  const plan = {
    ...emptyPlan,
    roles: [{ name: "Moderator", position: 1, permissions: "0", color: 0, hoist: false, mentionable: false }],
    channels: [{ name: "general", type: 0, parentId: null, topic: null, nsfw: false }],
  };
  const res = await applyRestore(plan, guild);
  assert.equal(res.failed.length, 1);
  assert.equal(res.failed[0].name, "Moderator");
  // One failure must not stop the rest of the restore.
  assert.equal(res.channels.length, 1);
});
