/**
 * Deterministic JSON-like serialization with sorted object keys.
 * Used so that both signing and verifying sides hash the exact same bytes,
 * even if the receipt JSON is re-parsed and re-emitted in between.
 *
 * - Primitives: JSON.stringify
 * - Arrays: recurse in order
 * - Objects: keys sorted ascending; undefined values dropped (matching JSON)
 */
export function canonicalize(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return (
      "[" +
      value.map((v) => (v === undefined ? "null" : canonicalize(v))).join(",") +
      "]"
    );
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const parts = keys.map((k) => JSON.stringify(k) + ":" + canonicalize(obj[k]));
  return "{" + parts.join(",") + "}";
}
