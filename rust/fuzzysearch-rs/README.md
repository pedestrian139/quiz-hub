# QuizHub fuzzy search WASM pilot

In production, reusable indexes with at least 500 questions can load the browser WASM asynchronously. Searches remain available through TypeScript while it loads or if it fails. Each resident index transfers the searchable fields once, accepts a UTF-16 query and optional search settings, and returns positions into the caller's original questions.

The release assets in web/ are checked in so Cloudflare Pages builds with npm alone. They contain the resident index exported by the browser feature. The default build also includes the Rust Anything replay bindings used by diff and gate.

## Verify and build

Install the wasm32-unknown-unknown Rust target and wasm-bindgen-cli 0.2.130, matching Cargo.lock. From the repository root run:

    rust-anything doctor
    rust-anything record ./rust/fuzzysearch-rs --inputs rust/fuzzysearch-rs/extra-cases.jsonl --from-tests -- npx vitest run tests/unit/fuzzySearch.test.ts
    rust-anything build ./rust/fuzzysearch-rs
    rust-anything diff ./rust/fuzzysearch-rs
    rust-anything gate ./rust/fuzzysearch-rs
    cargo build --locked --release --target wasm32-unknown-unknown --features browser --manifest-path rust/fuzzysearch-rs/Cargo.toml
    wasm-bindgen --target web --remove-name-section --remove-producers-section --out-dir rust/fuzzysearch-rs/web rust/fuzzysearch-rs/target/wasm32-unknown-unknown/release/fuzzysearch_rs.wasm
    node rust/fuzzysearch-rs/bench.mjs

The recording keeps the original TypeScript results, including exact scores and UTF-16 highlights. extra-cases.jsonl adds supplementary Han, full-width characters, lone surrogates and weighted search cases. The benchmark uses the 335-question legacy bank to create 500- and 2,000-question banks with distinct question IDs and variant stems. It checks complete result equality, warms both engines, then times 180 unbounded queries per engine and size. Times include query transfer, result decoding and mapping to the original questions. The individual index build times are reported separately.

After building the production site, run npm run preview -- --host 127.0.0.1 --port 4187 --strictPort. In another terminal run node rust/fuzzysearch-rs/browser-smoke.mjs to check the real production WASM export and the fallback when the asset is blocked.

The replay bindings in src/replay.rs are generated from the port signatures. If running rust-anything refresh, put the generated exports in replay.rs under the existing feature gate and keep the Int32Array conversion at the end of index.cjs. The generated web files can be rebuilt directly with the two release commands above.
