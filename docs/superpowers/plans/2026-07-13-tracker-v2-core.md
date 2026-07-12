# Tracker v2 (provenance-core) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite `ProvenanceTracker` from snapshot-diff guessing to event-sourced attribution: semantic `beforeinput` ops in, conservative full-text reconcile as checksum, stamp/quote as first-class region kinds, session-local clipboard ledger for no-penalty copy/cut+paste.

**Architecture:** The tracker gains `applyInput(op)` (exact operation from a `beforeinput` event), `reconcile(domText)` (divergence repair, always `unknown`), `insertRegion`/`markRegion` (stamp/quote chars carry their own kind), and `recordClipboard` (copy AND cut feed a capped ledger; a matching paste of fully-typed text becomes a `move`). `applyChange(newText, hint)` is deleted. Verdict math runs over authored kinds only.

**Tech Stack:** Pure TypeScript, zero deps. Tests: `node:test` + `node:assert/strict`, run via `npm test` (tsc to `.tmp-test`, then `node --test`).

**Spec:** `byhuman` repo, `docs/superpowers/specs/2026-07-13-tracker-v2-design.md`.

## Global Constraints

- Conservative attribution: uncertainty NEVER yields `typed`; unexplained changes are `unknown`; unrecognized insert inputTypes are `pasted`.
- Clean break: no back-compat shims for `applyChange`; `RECEIPT_VERSION` bumps to `"byhuman-2"`.
- Kinds alphabet: `"typed" | "pasted" | "unknown" | "stamp" | "quoted"`.
- Event kinds: `"type" | "paste" | "move" | "delete" | "undo" | "redo" | "reconcile"`.
- `LARGE_PASTE_THRESHOLD = 200`, `EVENT_LOG_LIMIT = 50_000` unchanged. Clipboard ledger cap: 5 entries.
- Zero React/Node/browser deps in `src/` (existing tsconfig `lib` enforcement).
- Repo rule: work on a branch, open a PR, never push main directly. No AI-authorship lines in commits.

## File Structure

- `src/types.ts` — modify: extend `ProvenanceKind`, `InputEventKind`; add `InputOp`.
- `src/inputAttribution.ts` — create: pure `beforeinput` inputType → attribution table.
- `src/tracker.ts` — rewrite: v2 API (keeps `diffSpan` helper and `EVENT_LOG_LIMIT`).
- `src/summarizer.ts` — modify: add `authoredKinds` filter.
- `src/constants.ts` — modify: `RECEIPT_VERSION = "byhuman-2"`.
- `src/index.ts` — no change (star-exports pick everything up).
- `src/inputAttribution.test.ts` — create.
- `src/tracker.test.ts` — rewrite (old tests target `applyChange`, which dies).
- `package.json` — modify: version `0.1.0` → `0.2.0`.

Follow-up plans (separate, after this lands): byhuman server (v2 validation + verdict over authored kinds, delete `withoutStampKinds`), byhuman-ext + web editor (beforeinput feed, kill `stripStamp`/quote subtraction).

---

### Task 1: Types + input attribution table

**Files:**
- Modify: `src/types.ts`
- Create: `src/inputAttribution.ts`
- Test: `src/inputAttribution.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `ProvenanceKind` (5 values), `InputEventKind` (7 values), `InputOp { inputType: string; insertedText: string; targetStart: number; targetEnd: number; region?: "quoted" }`, `attributeInsertion(inputType: string): "typed" | "pasted" | "undo" | "redo"`.

- [ ] **Step 1: Write the failing test**

Create `src/inputAttribution.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { attributeInsertion } from "./inputAttribution";

test("typing-shaped inputTypes attribute as typed", () => {
  for (const t of [
    "insertText",
    "insertLineBreak",
    "insertParagraph",
    "insertCompositionText",
    "insertReplacementText",
  ]) {
    assert.equal(attributeInsertion(t), "typed", t);
  }
});

test("history inputTypes attribute as undo/redo", () => {
  assert.equal(attributeInsertion("historyUndo"), "undo");
  assert.equal(attributeInsertion("historyRedo"), "redo");
});

test("paste, drop, and anything unrecognized attribute as pasted (conservative)", () => {
  for (const t of [
    "insertFromPaste",
    "insertFromDrop",
    "insertFromYank",
    "insertTranspose",
    "someFutureInputType",
    "",
  ]) {
    assert.equal(attributeInsertion(t), "pasted", t);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module './inputAttribution'` (tsc error).

- [ ] **Step 3: Write the implementation**

In `src/types.ts` change the two type lines:

```ts
export type ProvenanceKind = "typed" | "pasted" | "unknown" | "stamp" | "quoted";

export type InputEventKind =
  | "type"
  | "paste"
  | "move"
  | "delete"
  | "undo"
  | "redo"
  | "reconcile";
```

and append at the end of `src/types.ts`:

```ts
/** A semantic edit operation derived from a `beforeinput` event.
 *  Offsets are plain-text indices into the tracker's current text
 *  (the caller has already normalized zero-width chars). */
export interface InputOp {
  /** Raw `InputEvent.inputType` (e.g. "insertText", "insertFromPaste"). */
  inputType: string;
  /** Text being inserted; "" for pure deletions. */
  insertedText: string;
  /** Start of the range being replaced/deleted. */
  targetStart: number;
  /** End (exclusive) of the range being replaced/deleted; === targetStart for pure insertions. */
  targetEnd: number;
  /** Set by the caller when the op happens inside a quoted region
   *  (e.g. Gmail lazily expanding the quoted thread). */
  region?: "quoted";
}
```

Create `src/inputAttribution.ts`:

```ts
/** inputTypes whose insertions are the user's own keystrokes.
 *  insertCompositionText covers IME commits; insertReplacementText covers
 *  autocorrect/spellcheck rewrites of the user's own typing. */
const TYPED_INPUT_TYPES = new Set([
  "insertText",
  "insertLineBreak",
  "insertParagraph",
  "insertCompositionText",
  "insertReplacementText",
]);

export type InsertAttribution = "typed" | "pasted" | "undo" | "redo";

/** Map a `beforeinput` inputType to how its INSERTED text is attributed.
 *  Deletions carry no insertion and are handled by the tracker directly.
 *  Conservative: anything unrecognized is "pasted", never "typed". */
export function attributeInsertion(inputType: string): InsertAttribution {
  if (TYPED_INPUT_TYPES.has(inputType)) return "typed";
  if (inputType === "historyUndo") return "undo";
  if (inputType === "historyRedo") return "redo";
  return "pasted";
}
```

- [ ] **Step 4: Run tests — new file passes, tracker tests still pass**

Run: `npm test`
Expected: `inputAttribution.test.js` PASS. `tracker.test.js` still PASS (types only widened).

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/inputAttribution.ts src/inputAttribution.test.ts
git commit -m "feat: v2 kinds/event types + beforeinput attribution table"
```

---

### Task 2: Authored-kinds filter in summarizer

**Files:**
- Modify: `src/summarizer.ts`
- Test: `src/summarizer.test.ts` (create)

**Interfaces:**
- Consumes: `ProvenanceKind` from Task 1.
- Produces: `authoredKinds(kinds: readonly ProvenanceKind[]): ProvenanceKind[]` — strips `stamp`/`quoted`; existing `computeFinalTextStats`, `summarizeFinalText`, `hasLargePastedRun` unchanged in signature.

- [ ] **Step 1: Write the failing test**

Create `src/summarizer.test.ts`:

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `authoredKinds` is not exported.

- [ ] **Step 3: Write the implementation**

Append to `src/summarizer.ts`:

```ts
/** Strip region kinds (stamp, quoted) so verdict math only sees the
 *  characters the author is accountable for. */
export function authoredKinds(
  kinds: readonly ProvenanceKind[],
): ProvenanceKind[] {
  return kinds.filter((kind) => kind !== "stamp" && kind !== "quoted");
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/summarizer.ts src/summarizer.test.ts
git commit -m "feat: authoredKinds filter — regions out of verdict denominator"
```

---

### Task 3: Tracker v2 — applyInput (typing, deletion, paste) replaces applyChange

**Files:**
- Rewrite: `src/tracker.ts`
- Rewrite: `src/tracker.test.ts`

**Interfaces:**
- Consumes: `InputOp`, `attributeInsertion`, `authoredKinds`.
- Produces: `ProvenanceTracker` with `applyInput(op: InputOp, now?: number): void` and `snapshot(now?: number): TrackerSnapshot` (same snapshot shape as v1). `applyChange` and `ChangeHint` are GONE. Later tasks add `recordClipboard`, `insertRegion`, `markRegion`, `reconcile` to this class.

- [ ] **Step 1: Rewrite `src/tracker.test.ts` with failing v2 tests**

Replace the whole file with:

```ts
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — `applyInput` does not exist.

- [ ] **Step 3: Rewrite `src/tracker.ts`**

Replace the whole file with:

```ts
import { LARGE_PASTE_THRESHOLD } from "./constants";
import { classify } from "./classifier";
import { attributeInsertion } from "./inputAttribution";
import {
  authoredKinds,
  computeFinalTextStats,
  summarizeFinalText,
} from "./summarizer";
import type {
  FinalTextStats,
  InputEvent,
  InputOp,
  ProvenanceKind,
  ProvenanceSummary,
  SessionStats,
  Verdict,
} from "./types";

export interface TrackerSnapshot {
  text: string;
  kinds: readonly ProvenanceKind[];
  events: readonly InputEvent[];
  sessionStats: SessionStats;
  finalTextStats: FinalTextStats;
  summary: ProvenanceSummary;
  verdict: Verdict;
  startedAt: number;
}

// Hard cap: stop recording new events past this count to bound JSON column size.
// Kinds and session stats continue updating correctly — only the event log is capped.
const EVENT_LOG_LIMIT = 50_000;

// Copy/cut history: a paste matching one of these (fully-typed) entries is a
// no-penalty move. Small FIFO — a session realistically juggles 1-2 clips.
const CLIPBOARD_LEDGER_LIMIT = 5;

interface LedgerEntry {
  text: string;
  allTyped: boolean;
}

function fill(length: number, kind: ProvenanceKind): ProvenanceKind[] {
  return Array.from<ProvenanceKind>({ length }).fill(kind);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export class ProvenanceTracker {
  private text: string;
  private kinds: ProvenanceKind[];
  private events: InputEvent[] = [];
  private sessionStats: SessionStats;
  private startedAt: number;
  private ledger: LedgerEntry[] = [];

  constructor(initialText = "", now = Date.now()) {
    this.text = initialText;
    this.kinds = fill(initialText.length, "unknown");
    this.startedAt = now;
    this.sessionStats = emptySessionStats(initialText.length);
  }

  /** Apply a semantic edit derived from a `beforeinput` event. */
  applyInput(op: InputOp, now = Date.now()): void {
    const start = clamp(op.targetStart, 0, this.text.length);
    const end = clamp(op.targetEnd, start, this.text.length);
    const removedLength = end - start;
    const inserted = op.insertedText;
    const attribution = attributeInsertion(op.inputType);
    const t = now - this.startedAt;
    const canLog = this.events.length < EVENT_LOG_LIMIT;

    let insertKind: ProvenanceKind;
    let isMove = false;
    if (op.region === "quoted") {
      insertKind = "quoted";
    } else if (attribution === "typed") {
      insertKind = "typed";
    } else if (attribution === "undo" || attribution === "redo") {
      insertKind = "unknown";
    } else if (this.ledgerMatches(inserted)) {
      // Duplicating your own fully-typed text is not a paste penalty,
      // but it isn't new effort either: kind typed, move event, no credit.
      insertKind = "typed";
      isMove = true;
    } else {
      insertKind = "pasted";
    }

    this.kinds.splice(start, removedLength, ...fill(inserted.length, insertKind));
    this.text = this.text.slice(0, start) + inserted + this.text.slice(end);

    if (inserted.length > 0 && op.region !== "quoted") {
      if (attribution === "typed") {
        this.sessionStats.typedChars += inserted.length;
        if (canLog) this.events.push({ kind: "type", t, chars: inserted.length });
      } else if (attribution === "undo") {
        this.sessionStats.undoEvents += 1;
        if (canLog) this.events.push({ kind: "undo", t, chars: inserted.length });
      } else if (attribution === "redo") {
        this.sessionStats.redoEvents += 1;
        if (canLog) this.events.push({ kind: "redo", t, chars: inserted.length });
      } else if (isMove) {
        if (canLog) this.events.push({ kind: "move", t, chars: inserted.length });
      } else {
        const large = inserted.length >= LARGE_PASTE_THRESHOLD;
        this.sessionStats.pastedChars += inserted.length;
        this.sessionStats.pasteEvents += 1;
        if (large) this.sessionStats.largePasteEvents += 1;
        if (canLog)
          this.events.push({ kind: "paste", t, chars: inserted.length, large });
      }
    }

    if (removedLength > 0) {
      this.sessionStats.deleteEvents += 1;
      this.sessionStats.deletedChars += removedLength;
      if (attribution !== "undo" && attribution !== "redo" && canLog) {
        this.events.push({ kind: "delete", t, chars: removedLength });
      }
    }

    this.touch(now);
  }

  /** Record the current selection into the clipboard ledger (copy AND cut). */
  recordClipboard(start: number, end: number): void {
    const s = clamp(start, 0, this.text.length);
    const e = clamp(end, s, this.text.length);
    if (e <= s) return;
    const text = this.text.slice(s, e);
    const allTyped = this.kinds.slice(s, e).every((k) => k === "typed");
    this.ledger.push({ text, allTyped });
    if (this.ledger.length > CLIPBOARD_LEDGER_LIMIT) this.ledger.shift();
  }

  /** Programmatic insertion (the stamp line). No session-stat impact. */
  insertRegion(offset: number, text: string, kind: "stamp", now = Date.now()): void {
    const at = clamp(offset, 0, this.text.length);
    this.kinds.splice(at, 0, ...fill(text.length, kind));
    this.text = this.text.slice(0, at) + text + this.text.slice(at);
    this.touch(now);
  }

  /** Mark an existing span (the Gmail quote) with a region kind. */
  markRegion(start: number, end: number, kind: "quoted"): void {
    const s = clamp(start, 0, this.kinds.length);
    const e = clamp(end, s, this.kinds.length);
    for (let i = s; i < e; i += 1) this.kinds[i] = kind;
  }

  /** Checksum: repair divergence between the tracker and the real DOM text.
   *  Conservative — repaired chars are "unknown", never typed/pasted. */
  reconcile(domText: string, now = Date.now()): void {
    if (domText === this.text) return;
    const { start, removedLength, insertedLength } = diffSpan(this.text, domText);
    this.kinds.splice(start, removedLength, ...fill(insertedLength, "unknown"));
    this.text = domText;
    if (this.events.length < EVENT_LOG_LIMIT) {
      this.events.push({
        kind: "reconcile",
        t: now - this.startedAt,
        chars: removedLength + insertedLength,
      });
    }
    this.touch(now);
  }

  snapshot(now = Date.now()): TrackerSnapshot {
    const authored = authoredKinds(this.kinds);
    const finalTextStats = computeFinalTextStats(authored);
    const summary = summarizeFinalText(finalTextStats, authored);

    return {
      text: this.text,
      kinds: this.kinds.slice(),
      events: this.events.slice(),
      sessionStats: {
        ...this.sessionStats,
        totalChars: this.text.length,
        durationMs: Math.max(0, now - this.startedAt),
      },
      finalTextStats,
      summary,
      verdict: classify(finalTextStats, summary),
      startedAt: this.startedAt,
    };
  }

  private ledgerMatches(text: string): boolean {
    return (
      text.length > 0 &&
      this.ledger.some((entry) => entry.allTyped && entry.text === text)
    );
  }

  private touch(now: number): void {
    this.sessionStats.totalChars = this.text.length;
    this.sessionStats.durationMs = Math.max(0, now - this.startedAt);
  }
}

function diffSpan(oldText: string, newText: string) {
  let start = 0;
  const minLength = Math.min(oldText.length, newText.length);

  while (
    start < minLength &&
    oldText.charCodeAt(start) === newText.charCodeAt(start)
  ) {
    start += 1;
  }

  let suffix = 0;
  const maxSuffix = Math.min(oldText.length - start, newText.length - start);

  while (
    suffix < maxSuffix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  return {
    start,
    removedLength: oldText.length - start - suffix,
    insertedLength: newText.length - start - suffix,
  };
}

function emptySessionStats(totalChars: number): SessionStats {
  return {
    typedChars: 0,
    pastedChars: 0,
    pasteEvents: 0,
    largePasteEvents: 0,
    deleteEvents: 0,
    deletedChars: 0,
    undoEvents: 0,
    redoEvents: 0,
    totalChars,
    durationMs: 0,
  };
}
```

Note: this file already includes `recordClipboard`, `insertRegion`, `markRegion`, `reconcile` — Tasks 4–6 add their TESTS (the class is small enough that splitting the implementation would create broken intermediate states; the tests gate each behavior separately).

- [ ] **Step 4: Run tests to verify Task 3 tests pass**

Run: `npm test`
Expected: all tracker tests PASS, plus Task 1/2 suites PASS.

- [ ] **Step 5: Commit**

```bash
git add src/tracker.ts src/tracker.test.ts
git commit -m "feat!: tracker v2 — applyInput replaces applyChange"
```

---

### Task 4: Clipboard ledger tests (copy/cut + paste = move)

**Files:**
- Modify: `src/tracker.test.ts` (append)

**Interfaces:**
- Consumes: `recordClipboard(start, end)`, `applyInput` from Task 3.
- Produces: verified ledger semantics for the extension layer.

- [ ] **Step 1: Append the tests**

```ts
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
```

- [ ] **Step 2: Run tests to verify they pass**

Run: `npm test`
Expected: PASS (implementation landed in Task 3). If any fail, fix `recordClipboard`/`ledgerMatches` in `src/tracker.ts` until green.

- [ ] **Step 3: Commit**

```bash
git add src/tracker.test.ts
git commit -m "test: clipboard ledger — copy/cut+paste of own typed text is a move"
```

---

### Task 5: Region tests (stamp insert, partial delete regression, quoted)

**Files:**
- Modify: `src/tracker.test.ts` (append)

**Interfaces:**
- Consumes: `insertRegion`, `markRegion`, `applyInput` (with `region: "quoted"`), `authoredKinds` semantics via snapshot.
- Produces: verified region semantics for the extension layer + server.

- [ ] **Step 1: Append the tests**

```ts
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
```

- [ ] **Step 2: Run tests to verify they pass**

Run: `npm test`
Expected: PASS. If any fail, fix `insertRegion`/`markRegion`/the `region` branch in `applyInput` until green.

- [ ] **Step 3: Commit**

```bash
git add src/tracker.test.ts
git commit -m "test: stamp/quoted regions — partial stamp delete regression covered"
```

---

### Task 6: Reconcile tests (divergence repair is always unknown)

**Files:**
- Modify: `src/tracker.test.ts` (append)

**Interfaces:**
- Consumes: `reconcile(domText, now?)` from Task 3.
- Produces: verified checksum semantics for the extension layer.

- [ ] **Step 1: Append the tests**

```ts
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
```

- [ ] **Step 2: Run tests to verify they pass**

Run: `npm test`
Expected: PASS. If any fail, fix `reconcile` until green.

- [ ] **Step 3: Commit**

```bash
git add src/tracker.test.ts
git commit -m "test: reconcile — DOM divergence repairs to unknown only"
```

---

### Task 7: Version bump, receipt version, final sweep

**Files:**
- Modify: `src/constants.ts`
- Modify: `package.json`
- Verify: no `applyChange`/`ChangeHint` references remain

**Interfaces:**
- Consumes: everything above.
- Produces: `RECEIPT_VERSION = "byhuman-2"`, package `0.2.0` — the commit hash consumers will pin.

- [ ] **Step 1: Bump receipt version**

In `src/constants.ts`:

```ts
/** Receipt format version string, embedded in every receipt. */
export const RECEIPT_VERSION = "byhuman-2";
```

- [ ] **Step 2: Bump package version**

In `package.json`: `"version": "0.2.0"`.

- [ ] **Step 3: Sweep for dead references**

Run: `grep -rn "applyChange\|ChangeHint" src`
Expected: no output. If anything appears, delete/replace it.

- [ ] **Step 4: Full test + typecheck + build**

Run: `npm test && npm run typecheck && npm run build`
Expected: all PASS, `dist/` builds clean.

- [ ] **Step 5: Commit**

```bash
git add src/constants.ts package.json
git commit -m "feat!: receipt version byhuman-2, package 0.2.0"
```

- [ ] **Step 6: Open PR**

```bash
git push -u origin feat/tracker-v2
gh pr create --base main --title "feat!: tracker v2 — event-sourced provenance (applyInput/reconcile/regions/ledger)" --body "Implements the core section of byhuman docs/superpowers/specs/2026-07-13-tracker-v2-design.md. Breaking: applyChange removed; kinds alphabet + event kinds extended; RECEIPT_VERSION byhuman-2."
```

After merge: note the merge commit hash — the byhuman server plan and the byhuman-ext plan pin `github:byhuman-ink/provenance-core#<hash>`.
