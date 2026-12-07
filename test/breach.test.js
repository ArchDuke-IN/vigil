import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  integrationFindings,
  inviteFindings,
  settingsFindings,
  webhookFindings,
} from "../src/breach.js";
import { createStore } from "../src/store.js";

const codes = (fs) => fs.map((f) => f.code);

test("no webhooks means no finding", () => {
  assert.deepEqual(webhookFindings([]), []);
});

test("a single traceable webhook is not a finding", () => {
  const one = [{ name: "alerts", owner: { id: "1" } }];
  assert.deepEqual(webhookFindings(one), []);
});

test("an orphaned webhook is reported and names the hook", () => {
  const fs = webhookFindings([{ name: "backdoor", owner: null }]);
  assert.equal(fs.length, 1);
  assert.equal(fs[0].code, "WEBHOOK_ORPHANED");
  assert.match(fs[0].detail, /#backdoor/);
});

test("three hooks from one account is a cluster, two is not", () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ name: `w${i}`, owner: { id: "9" } }));
  assert.deepEqual(webhookFindings(mk(2)), []);
  assert.deepEqual(codes(webhookFindings(mk(3))), ["WEBHOOK_CLUSTER"]);
});

test("every finding carries a weight that justifies its severity", () => {
  const all = [
    ...webhookFindings([{ name: "x", owner: null }]),
    ...integrationFindings([{ name: "twitch" }]),
    ...inviteFindings([{ code: "abc", maxAge: 0 }]),
    ...settingsFindings({ mfaLevel: 0, verificationLevel: 0, explicitContentFilter: 0 }),
  ];
  assert.ok(all.length >= 4);
  for (const f of all) {
    assert.ok(f.weight > 0, `${f.code} has no weight`);
    assert.ok(f.detail.length > 0, `${f.code} has no detail`);
  }
});

test("a sealed guild produces no breach findings at all", () => {
  const clean = [
    ...webhookFindings([]),
    ...integrationFindings([]),
    ...inviteFindings([]),
    ...settingsFindings({ mfaLevel: 1, verificationLevel: 2, explicitContentFilter: 2 }),
  ];
  assert.deepEqual(clean, []);
});

test("settings findings fire only on the setting that is actually wrong", () => {
  assert.deepEqual(codes(settingsFindings({ mfaLevel: 1, verificationLevel: 2, explicitContentFilter: 2 })), []);
  assert.deepEqual(codes(settingsFindings({ mfaLevel: 0 })), ["MFA_NOT_REQUIRED"]);
  assert.deepEqual(codes(settingsFindings({ verificationLevel: 0 })), ["JOIN_GATE_NONE"]);
});

test("an expiring invite is left alone; a permanent one is not", () => {
  const soon = [{ code: "a", maxAge: 3600, expiresAt: new Date(Date.now() + 3600e3) }];
  assert.deepEqual(inviteFindings(soon), []);
  const forever = [{ code: "b", maxAge: 0 }];
  assert.deepEqual(codes(inviteFindings(forever)), ["INVITE_PERMANENT"]);
  assert.match(inviteFindings(forever)[0].detail, /b/);
});

test("the store survives a fresh instance, which is the whole point", () => {
  const dir = mkdtempSync(join(tmpdir(), "vigil-store-"));
  const path = join(dir, "state.json");
  try {
    const first = createStore(path);
    first.set("lockdown:1", { plan: [{ id: "r1", hadCreateInvite: true }] });

    const afterRestart = createStore(path);
    const record = afterRestart.get("lockdown:1");
    assert.equal(record.plan[0].id, "r1");

    assert.equal(afterRestart.delete("lockdown:1"), true);
    assert.equal(createStore(path).get("lockdown:1"), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing state file reads as empty, not as an error", () => {
  const dir = mkdtempSync(join(tmpdir(), "vigil-store-"));
  try {
    const store = createStore(join(dir, "never-written.json"));
    assert.equal(store.get("anything"), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
