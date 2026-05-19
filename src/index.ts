/**
 * @byhuman/provenance-core — pure-TS provenance domain logic.
 *
 * Runs identically in the web editor, the signing endpoint, the browser
 * extension, and any third-party verifier. Zero React / Node / browser
 * dependencies — enforced by this package's tsconfig `lib`.
 */
export * from "./types";
export * from "./constants";
export * from "./tracker";
export * from "./classifier";
export * from "./summarizer";
export * from "./receiptBuilder";
export * from "./canonicalize";
