export type Verdict = "Mostly typed" | "Mixed" | "Mostly pasted" | "Unverified";

export type ProvenanceKind = "typed" | "pasted" | "unknown";

export type InputEventKind = "type" | "paste" | "move" | "delete" | "undo" | "redo";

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
