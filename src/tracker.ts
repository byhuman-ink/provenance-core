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
    // Re-check the cap per event: one op can emit two events (delete + insert),
    // and a single up-front check would let the log overshoot the limit.
    const log = (event: InputEvent) => {
      if (this.events.length < EVENT_LOG_LIMIT) this.events.push(event);
    };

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
        log({ kind: "type", t, chars: inserted.length });
      } else if (attribution === "undo") {
        this.sessionStats.undoEvents += 1;
        log({ kind: "undo", t, chars: inserted.length });
      } else if (attribution === "redo") {
        this.sessionStats.redoEvents += 1;
        log({ kind: "redo", t, chars: inserted.length });
      } else if (isMove) {
        log({ kind: "move", t, chars: inserted.length });
      } else {
        const large = inserted.length >= LARGE_PASTE_THRESHOLD;
        this.sessionStats.pastedChars += inserted.length;
        this.sessionStats.pasteEvents += 1;
        if (large) this.sessionStats.largePasteEvents += 1;
        log({ kind: "paste", t, chars: inserted.length, large });
      }
    }

    if (removedLength > 0) {
      this.sessionStats.deleteEvents += 1;
      this.sessionStats.deletedChars += removedLength;
      if (attribution !== "undo" && attribution !== "redo") {
        log({ kind: "delete", t, chars: removedLength });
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
