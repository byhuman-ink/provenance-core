export type Verdict = "Mostly typed" | "Mixed" | "Mostly pasted" | "Unverified";

export type ProvenanceKind = "typed" | "pasted" | "unknown" | "stamp" | "quoted";

export type InputEventKind =
  | "type"
  | "paste"
  | "move"
  | "delete"
  | "undo"
  | "redo"
  | "reconcile";

export interface InputEvent {
  kind: InputEventKind;
  /** timestamp (ms since epoch) */
  t: number;
  /** number of characters this event added or removed */
  chars: number;
  /** only present on paste events */
  large?: boolean;
}

export interface SessionStats {
  typedChars: number;
  pastedChars: number;
  pasteEvents: number;
  largePasteEvents: number;
  deleteEvents: number;
  deletedChars: number;
  undoEvents: number;
  redoEvents: number;
  /** current text length (visible characters) */
  totalChars: number;
  /** milliseconds since session start at receipt time */
  durationMs: number;
}

export interface FinalTextStats {
  typedChars: number;
  pastedChars: number;
  unknownChars: number;
  totalChars: number;
  typingRatio: number;
  pastedRatio: number;
}

export interface ProvenanceSummary {
  typingRatio: number;
  pastedRatio: number;
  hasLargePaste: boolean;
}

export interface Receipt {
  version: string;
  sessionId: string;
  createdAt: string;
  textHash: string;
  eventLogDigest: string;
  stats: SessionStats;
  summary: ProvenanceSummary;
  verdict: Verdict;
  signature: string;
}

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
