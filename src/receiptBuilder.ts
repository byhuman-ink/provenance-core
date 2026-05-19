import { canonicalize } from "./canonicalize";
import { RECEIPT_VERSION } from "./constants";
import type {
  ProvenanceSummary,
  Receipt,
  SessionStats,
  Verdict,
} from "./types";

export type UnsignedReceipt = Omit<Receipt, "signature">;

export interface BuildReceiptParams {
  sessionId: string;
  textHash: string;
  eventLogDigest: string;
  stats: SessionStats;
  summary: ProvenanceSummary;
  verdict: Verdict;
  createdAt?: string;
}

export function buildUnsignedReceipt(
  params: BuildReceiptParams,
): UnsignedReceipt {
  return {
    version: RECEIPT_VERSION,
    sessionId: params.sessionId,
    createdAt: params.createdAt ?? new Date().toISOString(),
    textHash: params.textHash,
    eventLogDigest: params.eventLogDigest,
    stats: params.stats,
    summary: params.summary,
    verdict: params.verdict,
  };
}

/**
 * Deterministic canonical string of an unsigned receipt.
 * This is exactly what gets Ed25519-signed, so both signing and verifying
 * sides MUST go through this function.
 */
export function receiptPayload(receipt: UnsignedReceipt): string {
  return canonicalize(receipt);
}
