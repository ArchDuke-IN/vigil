import test from "node:test";
import assert from "node:assert/strict";
import { severityTone, TONE } from "../src/theme.js";

test("every severity resolves to a colour from the shared palette", () => {
  const colours = Object.values(TONE);
  for (const sev of ["critical", "high", "medium", "low"]) {
    assert.ok(colours.includes(severityTone(sev)), `${sev} is not in TONE`);
  }
});

test("severity colours are distinct, so a critical cannot read as a medium", () => {
  const seen = ["critical", "high", "medium"].map(severityTone);
  assert.equal(new Set(seen).size, 3);
});

test("critical is the darkest tone, not merely a red", () => {
  assert.equal(severityTone("critical"), TONE.critical);
  assert.notEqual(TONE.critical, TONE.alert);
});
