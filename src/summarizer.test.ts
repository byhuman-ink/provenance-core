import assert from "node:assert/strict";
import test from "node:test";
import { authoredKinds, computeFinalTextStats } from "./summarizer";
import type { ProvenanceKind } from "./types";

test("authoredKinds strips stamp and quoted, keeps order", () => {
  const kinds: ProvenanceKind[] = [
    "typed",
    "stamp",
    "stamp",
    "pasted",
    "quoted",
    "unknown",
  ];
  assert.deepEqual(authoredKinds(kinds), ["typed", "pasted", "unknown"]);
});

test("verdict denominator excludes regions", () => {
  const kinds: ProvenanceKind[] = [
    ...Array.from({ length: 10 }, (): ProvenanceKind => "typed"),
    ...Array.from({ length: 90 }, (): ProvenanceKind => "quoted"),
  ];
  const stats = computeFinalTextStats(authoredKinds(kinds));
  assert.equal(stats.totalChars, 10);
  assert.equal(stats.typingRatio, 1);
});
