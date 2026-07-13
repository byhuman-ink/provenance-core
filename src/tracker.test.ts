import assert from "node:assert/strict";
import test from "node:test";
import { LARGE_PASTE_THRESHOLD } from "./constants";
import { ProvenanceTracker } from "./tracker";

test("typing inserts typed chars and logs type events", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "hi", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  const snap = tracker.snapshot(1_200);
  assert.equal(snap.text, "hi");
  assert.deepEqual(snap.kinds, ["typed", "typed"]);
  assert.equal(snap.sessionStats.typedChars, 2);
  assert.deepEqual(
    snap.events.map((e) => e.kind),
    ["type"],
  );
});

test("independent ops at different positions never fabricate deletes", () => {
  // v1 regression: two changes in one mutation batch collapsed into a
  // single span diff => phantom delete. v2 receives them as separate ops.
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "hello world", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.applyInput(
    { inputType: "insertText", insertedText: "X", targetStart: 0, targetEnd: 0 },
    1_200,
  );
  tracker.applyInput(
    { inputType: "insertText", insertedText: "Y", targetStart: 12, targetEnd: 12 },
    1_300,
  );
  const snap = tracker.snapshot(1_400);
  assert.equal(snap.text, "Xhello worldY");
  assert.equal(snap.sessionStats.deleteEvents, 0);
  assert.equal(snap.sessionStats.typedChars, 13);
});

test("deletion updates delete stats and logs a delete event", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "abcdef", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.applyInput(
    { inputType: "deleteContentBackward", insertedText: "", targetStart: 3, targetEnd: 6 },
    1_200,
  );
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.text, "abc");
  assert.equal(snap.sessionStats.deleteEvents, 1);
  assert.equal(snap.sessionStats.deletedChars, 3);
  assert.ok(snap.events.some((e) => e.kind === "delete" && e.chars === 3));
});

test("selection replace = delete + typed insert in one op", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "hello world", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.applyInput(
    { inputType: "insertText", insertedText: "X", targetStart: 0, targetEnd: 5 },
    1_200,
  );
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.text, "X world");
  assert.equal(snap.sessionStats.deletedChars, 5);
  assert.equal(snap.sessionStats.typedChars, 12);
});

test("paste is pasted; large paste flagged", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  const big = "x".repeat(LARGE_PASTE_THRESHOLD);
  tracker.applyInput(
    { inputType: "insertFromPaste", insertedText: big, targetStart: 0, targetEnd: 0 },
    1_100,
  );
  const snap = tracker.snapshot(1_200);
  assert.equal(snap.sessionStats.pastedChars, LARGE_PASTE_THRESHOLD);
  assert.equal(snap.sessionStats.largePasteEvents, 1);
  assert.equal(snap.summary.hasLargePaste, true);
  assert.equal(snap.verdict, "Mostly pasted");
});

test("unrecognized insert inputType is pasted, never typed (conservative)", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertMystery", insertedText: "abc", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  const snap = tracker.snapshot(1_200);
  assert.deepEqual(snap.kinds, ["pasted", "pasted", "pasted"]);
  assert.equal(snap.sessionStats.typedChars, 0);
});

test("undo/redo insertions are unknown kind and log undo/redo events", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "historyUndo", insertedText: "back", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.applyInput(
    { inputType: "historyRedo", insertedText: "fwd", targetStart: 4, targetEnd: 4 },
    1_200,
  );
  const snap = tracker.snapshot(1_300);
  assert.deepEqual(snap.kinds.slice(0, 4), ["unknown", "unknown", "unknown", "unknown"]);
  assert.equal(snap.sessionStats.undoEvents, 1);
  assert.equal(snap.sessionStats.redoEvents, 1);
  // undo/redo deletions must not log delete events (matches v1)
  tracker.applyInput(
    { inputType: "historyUndo", insertedText: "", targetStart: 0, targetEnd: 2 },
    1_400,
  );
  const snap2 = tracker.snapshot(1_500);
  assert.equal(snap2.events.filter((e) => e.kind === "delete").length, 0);
  assert.equal(snap2.sessionStats.deletedChars, 2);
});

test("offsets are clamped to the current text bounds", () => {
  const tracker = new ProvenanceTracker("abc", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "!", targetStart: 99, targetEnd: 120 },
    1_100,
  );
  const snap = tracker.snapshot(1_200);
  assert.equal(snap.text, "abc!");
});

test("initial text is unknown kind", () => {
  const tracker = new ProvenanceTracker("seed", 1_000);
  const snap = tracker.snapshot(1_100);
  assert.deepEqual(snap.kinds, ["unknown", "unknown", "unknown", "unknown"]);
});

test("copy+paste of own fully-typed text is a move: typed kind, no typedChars credit", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "hello world", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.recordClipboard(0, 5); // copy "hello"
  tracker.applyInput(
    { inputType: "insertFromPaste", insertedText: "hello", targetStart: 11, targetEnd: 11 },
    1_200,
  );
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.text, "hello worldhello");
  assert.equal(snap.sessionStats.typedChars, 11); // no credit for the duplicate
  assert.equal(snap.sessionStats.pastedChars, 0);
  assert.equal(snap.sessionStats.pasteEvents, 0);
  assert.ok(snap.events.some((e) => e.kind === "move"));
  assert.ok(snap.kinds.slice(11).every((k) => k === "typed"));
});

test("cut+paste of own typed text is a move (ledger covers cut too)", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "hello world", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.recordClipboard(0, 6); // "hello "
  tracker.applyInput(
    { inputType: "deleteByCut", insertedText: "", targetStart: 0, targetEnd: 6 },
    1_200,
  );
  tracker.applyInput(
    { inputType: "insertFromPaste", insertedText: "hello ", targetStart: 5, targetEnd: 5 },
    1_300,
  );
  const snap = tracker.snapshot(1_400);
  assert.equal(snap.text, "worldhello ");
  assert.equal(snap.sessionStats.pastedChars, 0);
  assert.ok(snap.events.some((e) => e.kind === "move"));
});

test("paste matching a mixed-kind clip is pasted (not all typed)", () => {
  const tracker = new ProvenanceTracker("seed", 1_000); // seed = unknown
  tracker.applyInput(
    { inputType: "insertText", insertedText: "typed", targetStart: 4, targetEnd: 4 },
    1_100,
  );
  tracker.recordClipboard(0, 9); // "seedtyped" — unknown+typed mix
  tracker.applyInput(
    { inputType: "insertFromPaste", insertedText: "seedtyped", targetStart: 9, targetEnd: 9 },
    1_200,
  );
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.sessionStats.pastedChars, 9);
});

test("paste not matching any clip is pasted", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "abc", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.recordClipboard(0, 3);
  tracker.applyInput(
    { inputType: "insertFromPaste", insertedText: "external", targetStart: 3, targetEnd: 3 },
    1_200,
  );
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.sessionStats.pastedChars, 8);
});

test("ledger is capped at 5 entries (oldest evicted)", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "abcdef", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  for (let i = 0; i < 6; i += 1) tracker.recordClipboard(i, i + 1); // "a".."f"
  // "a" (first clip) has been evicted
  tracker.applyInput(
    { inputType: "insertFromPaste", insertedText: "a", targetStart: 6, targetEnd: 6 },
    1_200,
  );
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.sessionStats.pastedChars, 1);
});

test("stamp region: chars are stamp kind, excluded from verdict denominator", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "my tweet", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.insertRegion(8, "\nverified · byhuman[.]ink/c/ABC234", "stamp", 1_200);
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.text, "my tweet\nverified · byhuman[.]ink/c/ABC234");
  assert.ok(snap.kinds.slice(8).every((k) => k === "stamp"));
  assert.equal(snap.finalTextStats.totalChars, 8); // authored only
  assert.equal(snap.verdict, "Mostly typed");
  assert.equal(snap.sessionStats.typedChars, 8); // stamp granted no credit
});

test("REGRESSION: partial stamp delete never counts the remnant as typed", () => {
  // v1 bug: breaking the exact-match strip leaked ~30 stamp chars as typed.
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "my tweet", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  const stamp = "\nverified · byhuman[.]ink/c/ABC234";
  tracker.insertRegion(8, stamp, "stamp", 1_200);
  // user backspaces the last 4 chars of the stamp
  const total = 8 + stamp.length;
  tracker.applyInput(
    { inputType: "deleteContentBackward", insertedText: "", targetStart: total - 4, targetEnd: total },
    1_300,
  );
  const snap = tracker.snapshot(1_400);
  assert.equal(snap.sessionStats.typedChars, 8); // unchanged
  assert.ok(snap.kinds.slice(8).every((k) => k === "stamp")); // remnant still stamp
  assert.equal(snap.finalTextStats.totalChars, 8);
});

test("typing between stamp chars stays typed; stamp chars stay stamp", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.insertRegion(0, "STAMP", "stamp", 1_100);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "hi", targetStart: 2, targetEnd: 2 },
    1_200,
  );
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.text, "SThiAMP");
  assert.deepEqual(snap.kinds, ["stamp", "stamp", "typed", "typed", "stamp", "stamp", "stamp"]);
});

test("quoted region: marked span excluded from verdict; quoted growth uncounted", () => {
  const body = "my reply\n> old quoted thread";
  const tracker = new ProvenanceTracker(body, 1_000);
  tracker.markRegion(9, body.length, "quoted");
  // Gmail lazily expands the quote — caller tags the op as quoted
  tracker.applyInput(
    {
      inputType: "insertMystery",
      insertedText: " more quote",
      targetStart: body.length,
      targetEnd: body.length,
      region: "quoted",
    },
    1_100,
  );
  const snap = tracker.snapshot(1_200);
  assert.ok(snap.kinds.slice(9).every((k) => k === "quoted"));
  assert.equal(snap.sessionStats.pastedChars, 0);
  assert.equal(snap.finalTextStats.totalChars, 9); // "my reply\n" (unknown seed)
});

test("reconcile no-ops when DOM matches", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "abc", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.reconcile("abc", 1_200);
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.events.filter((e) => e.kind === "reconcile").length, 0);
});

test("reconcile repairs divergence as unknown, never typed, and logs the event", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "hello world", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  // framework re-render rewrote the middle
  tracker.reconcile("hello brave world", 1_200);
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.text, "hello brave world");
  assert.equal(snap.sessionStats.typedChars, 11); // unchanged
  const reconciles = snap.events.filter((e) => e.kind === "reconcile");
  assert.equal(reconciles.length, 1);
  assert.equal(reconciles[0].chars, "brave ".length);
  assert.equal(
    snap.kinds.filter((k) => k === "unknown").length,
    "brave ".length,
  );
});

test("reconcile shrinking text preserves surrounding kinds", () => {
  const tracker = new ProvenanceTracker("", 1_000);
  tracker.applyInput(
    { inputType: "insertText", insertedText: "abcdef", targetStart: 0, targetEnd: 0 },
    1_100,
  );
  tracker.reconcile("abef", 1_200);
  const snap = tracker.snapshot(1_300);
  assert.equal(snap.text, "abef");
  assert.deepEqual(snap.kinds, ["typed", "typed", "typed", "typed"]);
});

test("event log never exceeds its hard cap when one op emits two events", () => {
  const tracker = new ProvenanceTracker("a", 0);

  // Each op replaces the single char: one delete + one type event per op.
  for (let i = 0; i < 30_000; i += 1) {
    tracker.applyInput(
      {
        inputType: "insertText",
        insertedText: i % 2 === 0 ? "b" : "a",
        targetStart: 0,
        targetEnd: 1,
      },
      i,
    );
  }

  assert.equal(tracker.snapshot(30_000).events.length, 50_000);
});
