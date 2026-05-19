# @byhuman/provenance-core

Pure-TypeScript provenance domain logic for [ByHuman](https://byhuman.ink) — a
proof-of-observable-effort layer for the internet.

This package records how a piece of text was written (typed vs. pasted, edits,
deletes) and derives a verdict and a canonical, signable receipt payload from
that observed behavior.

## Why it is its own package

The provenance logic must produce **bit-identical output** in every place it
runs — the web editor, the signing endpoint, the browser extension, and any
third-party verifier. Shipping it as one versioned package guarantees all
consumers run the exact same code.

It is **pure TypeScript with zero React, Node, or browser dependencies** — the
`tsconfig` `lib` is `ES2022` only, so impurity does not compile.

## Contents

- `ProvenanceTracker` — maintains text + a per-character origin map.
- `classify` — maps stats to a verdict (`Mostly typed` / `Mixed` / `Mostly pasted` / `Unverified`).
- `summarize`, `computeFinalTextStats` — ratio derivation.
- `buildUnsignedReceipt`, `receiptPayload` — canonical receipt construction.
- `canonicalize` — deterministic, key-sorted serialization for signing.

It does **not** sign or hash — those are runtime concerns (Node `crypto` /
Web Crypto) kept out of this package on purpose.

## Install

```bash
npm install github:byhuman-ink/provenance-core
```

## Usage

```ts
import { ProvenanceTracker, classify } from "@byhuman/provenance-core";

const tracker = new ProvenanceTracker();
tracker.applyChange("hello", "typed");
const snapshot = tracker.snapshot();
console.log(snapshot.verdict); // "Mostly typed"
```

## Scripts

```bash
npm run build       # tsc → dist/
npm run typecheck   # tsc --noEmit
npm test            # run the domain tests
```

## License

MIT
