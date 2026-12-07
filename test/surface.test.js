import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchSurface } from "../src/surface.js";

/** A guild stub whose fetchers resolve or reject per the scenario. */
function stubGuild({ webhooks, integrations, invites, fail = new Set() }) {
  const boom = (label) => {
    if (fail.has(label)) throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
    return label;
  };
  return {
    mfaLevel: 1,
    verificationLevel: 2,
    explicitContentFilter: 2,
    vanityURLCode: null,
    fetchWebhooks: async () => {
      boom("webhooks");
      return new Map((webhooks ?? []).map((w, i) => [String(i), w]));
    },
    fetchIntegrations: async () => {
      boom("integrations");
      return new Map((integrations ?? []).map((x, i) => [String(i), x]));
    },
    invites: {
      fetch: async () => {
        boom("invites");
        return new Map((invites ?? []).map((x, i) => [String(i), x]));
      },
    },
  };
}

test("a readable guild yields every source and reports nothing skipped", async () => {
  const surface = await fetchSurface(
    stubGuild({
      webhooks: [{ name: "a", owner: { id: "1" } }],
      integrations: [{ name: "twitch" }],
      invites: [{ code: "x", maxAge: 0 }],
    })
  );
  assert.equal(surface.webhooks.length, 1);
  assert.equal(surface.integrations.length, 1);
  assert.equal(surface.invites.length, 1);
  assert.deepEqual(surface.skipped, []);
  assert.equal(surface.settings.mfaLevel, 1);
});

test("a missing permission is recorded, not thrown, and not read as clean", async () => {
  const surface = await fetchSurface(stubGuild({ fail: new Set(["webhooks"]) }));
  assert.deepEqual(surface.skipped, ["webhooks (50013)"]);
  assert.deepEqual(surface.webhooks, []);
  // The other sources still resolved: one failure must not void the report.
  assert.deepEqual(surface.skipped.length, 1);
});

test("every source failing still returns a usable surface", async () => {
  const surface = await fetchSurface(
    stubGuild({ fail: new Set(["webhooks", "integrations", "invites"]) })
  );
  assert.equal(surface.skipped.length, 3);
  assert.deepEqual(surface.webhooks, []);
  assert.equal(surface.settings.verificationLevel, 2);
});
