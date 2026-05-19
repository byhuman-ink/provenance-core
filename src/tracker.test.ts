import assert from "node:assert/strict";
import test from "node:test";
import { LARGE_PASTE_THRESHOLD } from "./constants";
import { ProvenanceTracker } from "./tracker";

test("deleted pasted text remains in session stats but not final text stats", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  const pasted = "x".repeat(LARGE_PASTE_THRESHOLD);

  tracker.applyChange(pasted, "pasted", 1_100);
  tracker.applyChange("", "unknown", 1_200);
  tracker.applyChange("typed by hand", "typed", 1_300);

  const snapshot = tracker.snapshot(1_400);

  assert.equal(snapshot.sessionStats.pastedChars, LARGE_PASTE_THRESHOLD);
  assert.equal(snapshot.sessionStats.largePasteEvents, 1);
  assert.equal(snapshot.finalTextStats.pastedChars, 0);
  assert.equal(snapshot.finalTextStats.typedChars, "typed by hand".length);
  assert.equal(snapshot.summary.hasLargePaste, false);
  assert.equal(snapshot.verdict, "Mostly typed");
});

test("unknown final text dilutes typing ratio", () => {
  const tracker = new ProvenanceTracker("imported", 1_000);

  tracker.applyChange("imported plus typed", "typed", 1_100);

  const snapshot = tracker.snapshot(1_200);

  assert.equal(snapshot.finalTextStats.unknownChars, "imported".length);
  assert.equal(snapshot.finalTextStats.typedChars, " plus typed".length);
  assert.equal(
    snapshot.finalTextStats.typingRatio,
    " plus typed".length / "imported plus typed".length,
  );
  assert.equal(snapshot.verdict, "Mixed");
});
