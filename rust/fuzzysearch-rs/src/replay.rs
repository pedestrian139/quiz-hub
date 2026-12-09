//! JS bindings for `src/core/fuzzySearch.ts`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use crate::{port, wire};
use wasm_bindgen::prelude::*;

#[allow(unused_imports)]
use serde_json::Value;

/// `normalizeSearchText`.
fn normalize_search_text_inner(raw: String) -> Result<String, String> {
    let raw = crate::js::from_json(&raw)?;
    let out = port::normalize_search_text(raw)?;
    crate::js::to_json(&out)
}

#[wasm_bindgen(js_name = "normalizeSearchText")]
pub fn normalize_search_text(raw: String) -> Result<String, JsError> {
    normalize_search_text_inner(raw).map_err(|e| JsError::new(&e))
}

/// `tokenizeQuery`.
fn tokenize_query_inner(raw_query: String) -> Result<Vec<String>, String> {
    let raw_query = crate::js::from_json(&raw_query)?;
    let out = port::tokenize_query(raw_query)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "tokenizeQuery")]
pub fn tokenize_query(raw_query: String) -> Result<Vec<String>, JsError> {
    tokenize_query_inner(raw_query).map_err(|e| JsError::new(&e))
}

/// `mergeHighlightRanges`.
fn merge_highlight_ranges_inner(ranges: String, max_len: f64) -> Result<String, String> {
    let ranges = crate::js::from_json(&ranges)?;
    let out = port::merge_highlight_ranges(ranges, max_len)?;
    crate::js::to_json(&out)
}

#[wasm_bindgen(js_name = "mergeHighlightRanges")]
pub fn merge_highlight_ranges(ranges: String, max_len: f64) -> Result<String, JsError> {
    merge_highlight_ranges_inner(ranges, max_len).map_err(|e| JsError::new(&e))
}

/// `searchQuestions`.
fn search_questions_inner(
    questions: String,
    query: String,
    options: String,
) -> Result<String, String> {
    let questions = crate::js::from_json(&questions)?;
    let query = crate::js::from_json(&query)?;
    let options = crate::js::from_json(&options)?;
    let out = port::search_questions(questions, query, options)?;
    crate::js::to_json(&out)
}

#[wasm_bindgen(js_name = "searchQuestions")]
pub fn search_questions(
    questions: String,
    query: String,
    options: String,
) -> Result<String, JsError> {
    search_questions_inner(questions, query, options).map_err(|e| JsError::new(&e))
}

// ---- the binary wire ------------------------------------------------------------------------

thread_local! {
    static WIRE_IN: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
    static WIRE_OUT: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// This module's memory, where `index.cjs` reads and writes the wire buffers.
#[wasm_bindgen(js_name = "rustAnythingWireMemory")]
pub fn rust_anything_wire_memory() -> JsValue {
    wasm_bindgen::memory()
}

/// The address of an argument buffer of `len` bytes.
#[wasm_bindgen(js_name = "rustAnythingWireIn")]
pub fn rust_anything_wire_in(len: u32) -> u32 {
    WIRE_IN.with(|b| {
        let mut b = b.borrow_mut();
        b.resize(len as usize, 0);
        b.as_mut_ptr() as usize as u32
    })
}

/// The address of the last result.
#[wasm_bindgen(js_name = "rustAnythingWireOut")]
pub fn rust_anything_wire_out() -> u32 {
    WIRE_OUT.with(|b| b.borrow().as_ptr() as usize as u32)
}

/// Reads `len` argument bytes, runs `f`, and keeps its result for `rustAnythingWireOut`.
fn wire_io(
    len: u32,
    f: impl FnOnce(&mut wire::Reader, &mut wire::Writer) -> Result<(), String>,
) -> Result<u32, JsError> {
    let input = WIRE_IN.with(|b| std::mem::take(&mut *b.borrow_mut()));
    let mut w = wire::Writer::default();
    let result = f(
        &mut wire::Reader::new(&input[..(len as usize).min(input.len())]),
        &mut w,
    );
    WIRE_IN.with(|b| *b.borrow_mut() = input);
    match result {
        // A result of another shape than the TS type: JS runs the call through JSON.
        Err(e) if e.starts_with(wire::MISMATCH) => return Ok(u32::MAX),
        other => other.map_err(|e| JsError::new(&e))?,
    }
    let n = w.0.len();
    WIRE_OUT.with(|b| *b.borrow_mut() = w.0);
    Ok(u32::try_from(n).unwrap_or(u32::MAX))
}

static S_NORMALIZE_SEARCH_TEXT_0: wire::Schema = wire::Schema::Dyn;
static S_NORMALIZE_SEARCH_TEXT_OUT: wire::Schema = wire::Schema::Obj(&[
    ("raw", wire::Schema::Str16),
    ("text", wire::Schema::Str16),
    ("indexMap", wire::Schema::Dyn),
    (
        "words",
        wire::Schema::List(&wire::Schema::Obj(&[
            ("word", wire::Schema::Str16),
            ("start", wire::Schema::Num),
            ("end", wire::Schema::Num),
        ])),
    ),
]);

/// `normalizeSearchText` over the binary wire.
#[wasm_bindgen(js_name = "normalizeSearchTextWire")]
pub fn normalize_search_text_wire(len: u32) -> Result<u32, JsError> {
    wire_io(len, |r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_NORMALIZE_SEARCH_TEXT_0)?;
        let out = &port::normalize_search_text(raw)?;
        wire::write_value(w, out, &S_NORMALIZE_SEARCH_TEXT_OUT)?;
        Ok(())
    })
}

static S_TOKENIZE_QUERY_0: wire::Schema = wire::Schema::Dyn;

/// `tokenizeQuery` over the binary wire.
#[wasm_bindgen(js_name = "tokenizeQueryWire")]
pub fn tokenize_query_wire(len: u32) -> Result<u32, JsError> {
    wire_io(len, |r, w| {
        let raw_query: serde_json::Value = wire::read_value(r, &S_TOKENIZE_QUERY_0)?;
        let out = &port::tokenize_query(raw_query)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            w.string16(x0);
        }
        Ok(())
    })
}

static S_MERGE_HIGHLIGHT_RANGES_0: wire::Schema = wire::Schema::Dyn;
static S_MERGE_HIGHLIGHT_RANGES_OUT: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("start", wire::Schema::Num),
    ("end", wire::Schema::Num),
]));

/// `mergeHighlightRanges` over the binary wire.
#[wasm_bindgen(js_name = "mergeHighlightRangesWire")]
pub fn merge_highlight_ranges_wire(len: u32) -> Result<u32, JsError> {
    wire_io(len, |r, w| {
        let ranges: serde_json::Value = wire::read_value(r, &S_MERGE_HIGHLIGHT_RANGES_0)?;
        let max_len: f64 = r.f64()?;
        let out = &port::merge_highlight_ranges(ranges, max_len)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            wire::write_value(w, x0, S_MERGE_HIGHLIGHT_RANGES_OUT.inner())?;
        }
        Ok(())
    })
}

static S_SEARCH_QUESTIONS_0: wire::Schema = wire::Schema::Dyn;
static S_SEARCH_QUESTIONS_1: wire::Schema = wire::Schema::Dyn;
static S_SEARCH_QUESTIONS_OUT: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("question", wire::Schema::Dyn),
    ("score", wire::Schema::Num),
    ("matchedFields", wire::Schema::List(&wire::Schema::Str16)),
    ("matchedNonStemOnly", wire::Schema::Bool),
    (
        "stemHighlights",
        wire::Schema::List(&wire::Schema::Obj(&[
            ("start", wire::Schema::Num),
            ("end", wire::Schema::Num),
        ])),
    ),
]));

/// `searchQuestions` over the binary wire.
#[wasm_bindgen(js_name = "searchQuestionsWire")]
pub fn search_questions_wire(len: u32) -> Result<u32, JsError> {
    wire_io(len, |r, w| {
        let questions: serde_json::Value = wire::read_value(r, &S_SEARCH_QUESTIONS_0)?;
        let query: serde_json::Value = wire::read_value(r, &S_SEARCH_QUESTIONS_1)?;
        let options: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::search_questions(questions, query, options)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            wire::write_value(w, x0, S_SEARCH_QUESTIONS_OUT.inner())?;
        }
        Ok(())
    })
}
