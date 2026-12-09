//! Search scoring and indexing, with offsets measured in JavaScript UTF-16 code units.
#![forbid(unsafe_code)]

use crate::{js, utf16};
use serde::Serialize;
use serde_json::{Value, json};
use std::cmp::Ordering;
use std::collections::HashMap;

const FIELDS: [&str; 5] = ["stem", "options", "chapter", "tags", "explanation"];
const WEIGHTS: [f64; 5] = [4.0, 2.4, 1.8, 1.8, 1.0];

#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
struct Range<T = usize> {
    start: T,
    end: T,
}

#[derive(Default)]
struct Text {
    units: Vec<u16>,
    raw_spans: Vec<Range>,
    words: Vec<Range>,
}

fn ascii_word(c: u16) -> bool {
    matches!(c, 0x61..=0x7a | 0x30..=0x39)
}

fn cjk(c: u32) -> bool {
    matches!(c, 0x4e00..=0x9fff | 0x3400..=0x4dbf | 0xf900..=0xfaff | 0x3040..=0x30ff | 0xac00..=0xd7af)
}

fn extended_letter(c: u32) -> bool {
    matches!(c, 0x00c0..=0x024f | 0x0370..=0x03ff | 0x20000..=0x2ebef)
        && !matches!(c, 0x00d7 | 0x00f7)
}

fn space(c: u16) -> bool {
    matches!(c, 9..=13 | 32 | 0x00a0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}

fn normalize(raw: &[u16], keep_spans: bool) -> Text {
    let mut text = Text {
        units: Vec::with_capacity(raw.len()),
        raw_spans: if keep_spans {
            Vec::with_capacity(raw.len())
        } else {
            Vec::new()
        },
        words: Vec::new(),
    };
    let mut word_start = None;
    let mut raw_pos = 0;
    for decoded in char::decode_utf16(raw.iter().copied()) {
        let width = decoded.as_ref().map_or(1, |ch| ch.len_utf16());
        let range = Range {
            start: raw_pos,
            end: raw_pos + width,
        };
        raw_pos += width;
        let mut cp = decoded.map_or(0, u32::from);
        if matches!(cp, 0xff01..=0xff5e) {
            cp -= 0xfee0;
        }
        if matches!(cp, 0x41..=0x5a) {
            cp += 32;
        }
        let before = text.units.len();
        if cp <= 0x7f && ascii_word(cp as u16) {
            word_start.get_or_insert(before);
            text.units.push(cp as u16);
        } else {
            if let Some(start) = word_start.take() {
                text.words.push(Range { start, end: before });
            }
            if cjk(cp) || extended_letter(cp) {
                for ch in char::from_u32(cp).into_iter().flat_map(char::to_lowercase) {
                    text.units.extend_from_slice(ch.encode_utf16(&mut [0; 2]));
                }
            }
        }
        if keep_spans {
            text.raw_spans.resize(text.units.len(), range);
        }
    }
    if let Some(start) = word_start {
        text.words.push(Range {
            start,
            end: text.units.len(),
        });
    }
    text
}

fn string_units(value: &Value) -> Option<Vec<u16>> {
    if let Some(s) = value.as_str() {
        return Some(utf16::units(s));
    }
    value
        .get("$utf16")?
        .as_array()?
        .iter()
        .map(|n| n.as_u64()?.try_into().ok())
        .collect()
}

fn nullish(value: &Value) -> bool {
    value.is_null() || js::is_undefined(value)
}

fn truthy(value: &Value) -> bool {
    !nullish(value)
        && value.as_bool().unwrap_or(true)
        && value.as_str().is_none_or(|s| !s.is_empty())
        && (!value.is_number() && value.get("$num").is_none() || {
            let n = number(value);
            n != 0.0 && !n.is_nan()
        })
}

fn number(value: &Value) -> f64 {
    if let Some(n) = value.as_f64() {
        return n;
    }
    if js::is_undefined(value) {
        return f64::NAN;
    }
    if value.is_null() {
        return 0.0;
    }
    if let Some(b) = value.as_bool() {
        return f64::from(u8::from(b));
    }
    if let Some(s) = value
        .as_str()
        .or_else(|| value.get("$num").and_then(Value::as_str))
    {
        let s = s.trim_matches(|c| (c as u32) <= 0xffff && space(c as u16));
        return if s.is_empty() {
            0.0
        } else {
            s.parse().unwrap_or(f64::NAN)
        };
    }
    f64::NAN
}

pub fn normalize_search_text(raw: Value) -> Result<Value, String> {
    let units = string_units(&raw).unwrap_or_default();
    let text = normalize(&units, true);
    let words: Vec<_> = text.words.iter().map(|r| {
        json!({"word": js::utf16_string(&text.units[r.start..r.end]), "start": r.start, "end": r.end})
    }).collect();
    let raw = if units.is_empty() { json!("") } else { raw };
    Ok(json!({
        "raw": raw,
        "text": js::utf16_string(&text.units),
        "indexMap": text.raw_spans.iter().map(|span| span.start).collect::<Vec<_>>(),
        "words": words
    }))
}

struct Token {
    units: Vec<u16>,
    ascii: bool,
    cjk: bool,
}

fn tokens(raw: &[u16]) -> Vec<Token> {
    let mut tokens: Vec<Token> = Vec::new();
    for part in raw.split(|c| space(*c)) {
        let units = normalize(part, false).units;
        if !units.is_empty() && !tokens.iter().any(|token| token.units == units) {
            tokens.push(Token {
                ascii: units.iter().all(|&c| ascii_word(c)),
                cjk: units.iter().any(|&c| cjk(u32::from(c))),
                units,
            });
        }
    }
    tokens
}

pub fn tokenize_query(raw_query: Value) -> Result<Vec<String>, String> {
    Ok(string_units(&raw_query).map_or_else(Vec::new, |units| {
        tokens(&units)
            .into_iter()
            .map(|token| String::from_utf16_lossy(&token.units))
            .collect()
    }))
}

fn merge_ranges<T: Copy + PartialOrd>(ranges: &mut Vec<Range<T>>) {
    ranges.sort_unstable_by(|a, b| {
        a.start
            .partial_cmp(&b.start)
            .unwrap_or(Ordering::Equal)
            .then_with(|| a.end.partial_cmp(&b.end).unwrap_or(Ordering::Equal))
    });
    let mut used = 0;
    for i in 0..ranges.len() {
        let next = ranges[i];
        if used > 0 && next.start <= ranges[used - 1].end {
            if next.end > ranges[used - 1].end {
                ranges[used - 1].end = next.end;
            }
        } else {
            ranges[used] = next;
            used += 1;
        }
    }
    ranges.truncate(used);
}

pub fn merge_highlight_ranges(ranges: Value, max_len: f64) -> Result<Vec<Value>, String> {
    if nullish(&ranges) {
        return Err("TypeError: ranges has no length".into());
    }
    if max_len <= 0.0 || ranges.is_string() {
        return Ok(Vec::new());
    }
    let ranges = ranges
        .as_array()
        .ok_or("TypeError: ranges is not iterable")?;
    let mut clean = Vec::new();
    for r in ranges {
        if nullish(r) {
            return Err("TypeError: range has no start".into());
        }
        let endpoint = |key: &str| r.get(key).map_or(f64::NAN, number);
        let (start, end) = (endpoint("start"), endpoint("end"));
        if max_len.is_nan() || start.is_nan() || end.is_nan() {
            continue;
        }
        let (start, end) = (
            start.clamp(0.0, max_len) + 0.0,
            end.clamp(0.0, max_len) + 0.0,
        );
        if end > start {
            clean.push(Range { start, end });
        }
    }
    merge_ranges(&mut clean);
    Ok(clean
        .into_iter()
        .map(|r| json!({"start": js::number(r.start), "end": js::number(r.end)}))
        .collect())
}

/// Reuse the three OSA rows across every field and window in a query.
#[derive(Default)]
struct EditRows([Vec<usize>; 3]);

impl EditRows {
    fn distance(&mut self, a: &[u16], b: &[u16], max_dist: usize) -> usize {
        let inf = max_dist + 1;
        if a.len().abs_diff(b.len()) > max_dist {
            return inf;
        }
        if a == b {
            return 0;
        }
        if a.is_empty() || b.is_empty() {
            return a.len().max(b.len());
        }
        let [prev2, prev, curr] = &mut self.0;
        for row in [&mut *prev2, &mut *prev, &mut *curr] {
            row.resize(b.len() + 1, 0);
        }
        for (j, cell) in prev.iter_mut().enumerate() {
            *cell = j;
        }
        for (i, &ai) in a.iter().enumerate() {
            curr[0] = i + 1;
            let mut row_min = curr[0];
            for (j, &bj) in b.iter().enumerate() {
                let cost = usize::from(ai != bj);
                let mut best = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
                if i > 0 && j > 0 && ai == b[j - 1] && a[i - 1] == bj {
                    best = best.min(prev2[j - 1] + cost);
                }
                curr[j + 1] = best;
                row_min = row_min.min(best);
            }
            if row_min > max_dist && prev.iter().all(|&n| n > max_dist) {
                return inf;
            }
            std::mem::swap(prev2, prev);
            std::mem::swap(prev, curr);
        }
        prev[b.len()].min(inf)
    }
}

#[derive(Default)]
struct Hit {
    score: f64,
    ranges: Vec<Range>,
}

fn add_span(field: &Text, start: usize, end: usize, ranges: &mut Vec<Range>) {
    if let (Some(a), Some(b)) = (field.raw_spans.get(start), field.raw_spans.get(end - 1)) {
        ranges.push(Range {
            start: a.start,
            end: b.end,
        });
    }
}

fn find_unit(hay: &[u16], unit: u16, from: usize) -> Option<usize> {
    hay.get(from..)?
        .iter()
        .position(|&c| c == unit)
        .map(|i| i + from)
}

fn subsequence(token: &Token, field: &Text) -> Hit {
    let hay = &field.units;
    let (len, size) = (token.units.len(), hay.len());
    let mut best = Hit::default();
    if len < 2 || size < len {
        return best;
    }
    let mut from = 0;
    // Match forward, then tighten backward from the same end.
    let mut positions = vec![0; len];
    for _ in 0..8 {
        if from > size - len {
            break;
        }
        let mut cursor = from;
        for (&unit, pos) in token.units.iter().zip(&mut positions) {
            let Some(index) = find_unit(hay, unit, cursor) else {
                return best;
            };
            *pos = index;
            cursor = index + 1;
        }
        let mut tight = positions[len - 1];
        for k in (0..len - 1).rev() {
            let left = positions[k];
            if let Some(offset) = hay[left..tight].iter().rposition(|&c| c == token.units[k]) {
                positions[k] = left + offset;
            }
            tight = positions[k];
        }
        let span = positions[len - 1] - positions[0] + 1;
        if span <= (len * 8).max(len + 36) {
            let adjacent = positions.windows(2).filter(|w| w[1] == w[0] + 1).count();
            let density = len as f64 / span as f64;
            let contiguity = adjacent as f64 / (len - 1) as f64;
            if !token.ascii || len < 4 || contiguity >= 0.35 || density >= 0.4 {
                let score = 0.56 + 0.18 * density + 0.14 * contiguity;
                if score > best.score {
                    best.score = score;
                    best.ranges.clear();
                    best.ranges.extend(
                        positions
                            .iter()
                            .filter_map(|&i| field.raw_spans.get(i).copied()),
                    );
                }
            }
        }
        from = positions[0] + 1;
    }
    best
}

fn dice(a: &[u16], b: &[u16]) -> f64 {
    // Count each pair at its first occurrence in the left window.
    // For this scorer, the two windows are the query and at most one unit longer.
    let mut intersection = 0;
    for (i, pair) in a.windows(2).enumerate() {
        if a[..i + 1].windows(2).any(|candidate| candidate == pair) {
            continue;
        }
        intersection += a[i..]
            .windows(2)
            .filter(|w| *w == pair)
            .count()
            .min(b.windows(2).filter(|w| *w == pair).count());
    }
    (2 * intersection) as f64 / (a.len() + b.len() - 2) as f64
}

fn cjk_fuzzy(token: &Token, field: &Text, edit: &mut EditRows) -> Hit {
    let query = &token.units;
    let hay = &field.units;
    let (len, size) = (query.len(), hay.len());
    let mut best = Hit::default();
    if len < 3 || size < 2 || !token.cjk {
        return best;
    }
    let max_edit = if len <= 4 { 1 } else { 2 };
    // JavaScript Set order is observable when equally scored windows tie.
    let mut candidates = Vec::new();
    fn add_candidate(candidates: &mut Vec<usize>, pos: usize) {
        if !candidates.contains(&pos) {
            candidates.push(pos);
        }
    }
    for (i, pair) in query.windows(2).enumerate() {
        let mut from = 0;
        for _ in 0..4 {
            if candidates.len() >= 16 {
                break;
            }
            let Some(pos) = utf16::index_of(hay, pair, from) else {
                break;
            };
            let start = pos.saturating_sub(i);
            add_candidate(&mut candidates, start);
            if start > 0 {
                add_candidate(&mut candidates, start - 1);
            }
            from = pos + 1;
        }
        if candidates.len() >= 16 {
            break;
        }
    }
    if candidates.is_empty() && len == 3 {
        let mut from = 0;
        for _ in 0..8 {
            let Some(pos) = find_unit(hay, query[0], from) else {
                break;
            };
            if hay.get(pos + 2) == Some(&query[2]) || hay.get(pos + 1) == Some(&query[2]) {
                add_candidate(&mut candidates, pos);
            }
            from = pos + 1;
        }
    }
    let mut span = None;
    for start in candidates {
        for width in (len - 1).max(2)..=(size - start).min(len + 1) {
            let end = start + width;
            let window = &hay[start..end];
            let dice = dice(query, window);
            let distance = edit.distance(query, window, max_edit);
            if distance > max_edit && dice < 0.5 {
                continue;
            }
            let edit_sim = if distance <= max_edit {
                1.0 - distance as f64 / len.max(width) as f64
            } else {
                0.0
            };
            let similarity = 0.65 * dice + 0.35 * edit_sim;
            if similarity < 0.45 {
                continue;
            }
            let score = 0.42 + 0.36 * similarity;
            if score > best.score {
                best.score = score;
                span = Some((start, end));
            }
        }
    }
    if let Some((start, end)) = span {
        add_span(field, start, end, &mut best.ranges);
    }
    best
}

fn ascii_fuzzy(token: &Token, field: &Text, edit: &mut EditRows) -> Hit {
    let len = token.units.len();
    let mut best = Hit::default();
    if len < 3 || !token.ascii {
        return best;
    }
    let max_dist = if len <= 4 { 1 } else { 2 };
    let mut span = None;
    for word in &field.words {
        let units = &field.units[word.start..word.end];
        let distance = edit.distance(&token.units, units, max_dist);
        if distance > max_dist {
            continue;
        }
        let similarity = 1.0 - distance as f64 / len.max(units.len()) as f64;
        if similarity < 0.6 {
            continue;
        }
        let score = 0.45 + 0.37 * similarity;
        if score > best.score {
            best.score = score;
            span = Some(*word);
        }
    }
    if let Some(word) = span {
        add_span(field, word.start, word.end, &mut best.ranges);
    }
    best
}

fn score(token: &Token, field: &Text, edit: &mut EditRows) -> Hit {
    let hay = &field.units;
    let query = &token.units;
    if hay.is_empty() {
        return Hit::default();
    }
    if let Some(first) = utf16::index_of(hay, query, 0) {
        let mut hit = Hit {
            score: 0.96 + 0.04 * (1.0 - first as f64 / hay.len() as f64),
            ranges: Vec::new(),
        };
        if !field.raw_spans.is_empty() {
            let mut pos = first;
            for _ in 0..8 {
                add_span(field, pos, pos + query.len(), &mut hit.ranges);
                let Some(next) = utf16::index_of(hay, query, pos + query.len()) else {
                    break;
                };
                pos = next;
            }
        }
        return hit;
    }
    let mut best = subsequence(token, field);
    if best.score >= 0.72 {
        return best;
    }
    let fuzzy = if token.cjk {
        cjk_fuzzy(token, field, edit)
    } else {
        ascii_fuzzy(token, field, edit)
    };
    if fuzzy.score > best.score {
        best = fuzzy;
    }
    best
}

fn optional_number(value: Option<&Value>, fallback: f64) -> f64 {
    value.filter(|v| !nullish(v)).map_or(fallback, number)
}

fn nonempty_text(value: &Value) -> Option<Vec<u16>> {
    string_units(value).filter(|s| s.iter().any(|&c| !space(c)))
}

fn integer(value: &Value) -> Option<f64> {
    value.as_f64().filter(|n| n.is_finite() && n.fract() == 0.0)
}

fn chapter_lookup(chapters: &Value) -> Result<HashMap<String, Vec<u16>>, String> {
    fn label(chapter: &Value) -> Vec<u16> {
        let mut text = Vec::new();
        for key in ["short", "title"] {
            if let Some(s) = chapter
                .get(key)
                .and_then(string_units)
                .filter(|s| !s.is_empty())
            {
                if !text.is_empty() {
                    text.push(u16::from(b' '));
                }
                text.extend(s);
            }
        }
        text
    }
    let mut lookup = HashMap::new();
    if let Some(entries) = chapters.get("$map").and_then(Value::as_array) {
        for entry in entries {
            if let Some(id) = integer(&entry[0]) {
                let joined = nonempty_text(&entry[1]).unwrap_or_else(|| label(&entry[1]));
                if !joined.is_empty() {
                    lookup.insert(js::number_to_string(id), joined);
                }
            }
        }
    } else if let Some(items) = chapters.as_array() {
        for ch in items {
            if nullish(ch) {
                return Err("TypeError: chapter has no short label".into());
            }
            if let Some(id) = integer(&ch["id"]) {
                let joined = label(ch);
                if !joined.is_empty() {
                    lookup.insert(js::number_to_string(id), joined);
                }
            }
        }
    } else if let Some(chapters) = chapters.as_object() {
        for (key, value) in chapters {
            if let Ok(id) = key.parse::<f64>()
                && id.is_finite()
                && id.fract() == 0.0
                && key == &js::number_to_string(id)
                && let Some(label) = nonempty_text(value)
            {
                lookup.insert(key.clone(), label);
            }
        }
    }
    Ok(lookup)
}

fn normalized_list(values: impl IntoIterator<Item = Vec<u16>>) -> Vec<Text> {
    values
        .into_iter()
        .map(|raw| normalize(&raw, false))
        .filter(|text| !text.units.is_empty())
        .collect()
}

fn iterable_text(value: &Value) -> Result<Vec<Vec<u16>>, String> {
    if nullish(value) {
        return Ok(vec![]);
    }
    if let Some(values) = value.as_array() {
        return Ok(values.iter().filter_map(nonempty_text).collect());
    }
    if let Some(text) = string_units(value) {
        return Ok(char::decode_utf16(text)
            .filter_map(Result::ok)
            .map(|c| c.encode_utf16(&mut [0; 2]).to_vec())
            .collect());
    }
    if let Some(values) = value.get("$set").and_then(Value::as_array) {
        return Ok(values.iter().filter_map(nonempty_text).collect());
    }
    if value.get("$map").is_some() {
        return Ok(vec![]);
    }
    Err("TypeError: field is not iterable".into())
}

struct IndexedQuestion {
    fields: [Vec<Text>; 5],
}

impl IndexedQuestion {
    fn new(question: &Value, chapter_names: &HashMap<String, Vec<u16>>) -> Result<Self, String> {
        if nullish(question) {
            return Err("TypeError: question has no chapter".into());
        }
        let mut chapter = Vec::with_capacity(3);
        if let Some(id) = integer(&question["chapter"]).filter(|&id| id > 0.0) {
            let id = js::number_to_string(id);
            chapter.push(utf16::units(&format!("第{id}章")));
            chapter.extend(chapter_names.get(&id).cloned());
        }
        chapter.extend(nonempty_text(&question["chapterName"]));
        let mut explanation = Vec::new();
        explanation.extend(nonempty_text(&question["explain"]));
        explanation.extend(nonempty_text(&question["explanation"]));
        explanation.extend(iterable_text(&question["keyPoints"])?);
        explanation.extend(nonempty_text(&question["aiAnalysis"]));
        let stem = string_units(&question["stem"]).unwrap_or_default();
        Ok(Self {
            fields: [
                vec![normalize(&stem, true)],
                normalized_list(iterable_text(&question["options"])?),
                normalized_list(chapter),
                normalized_list(iterable_text(&question["tags"])?),
                normalized_list(explanation),
            ],
        })
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchHit {
    index: usize,
    #[serde(serialize_with = "serialize_score")]
    score: f64,
    matched_fields: Vec<&'static str>,
    matched_non_stem_only: bool,
    stem_highlights: Vec<Range>,
}

fn serialize_score<S: serde::Serializer>(score: &f64, serializer: S) -> Result<S::Ok, S::Error> {
    js::number(*score).serialize(serializer)
}

struct SearchIndex(Vec<IndexedQuestion>);

impl SearchIndex {
    fn new(questions: &[Value], chapters: &Value) -> Result<Self, String> {
        let chapters = chapter_lookup(chapters)?;
        questions
            .iter()
            .map(|q| IndexedQuestion::new(q, &chapters))
            .collect::<Result<_, _>>()
            .map(Self)
    }

    fn search(&self, query: &[u16], options: &Value) -> Vec<SearchHit> {
        let tokens = tokens(query);
        if tokens.is_empty() || self.0.is_empty() {
            return Vec::new();
        }
        let weights = std::array::from_fn::<_, 5, _>(|i| {
            optional_number(options["fieldWeights"].get(FIELDS[i]), WEIGHTS[i])
        });
        let min_score = optional_number(options.get("minScore"), 0.42);
        let min_tokens = if tokens.len() <= 2 {
            tokens.len()
        } else {
            (tokens.len() as f64 * 0.6).ceil() as usize
        };
        let mut results = Vec::new();
        let mut edit = EditRows::default();
        for (index, item) in self.0.iter().enumerate() {
            let mut matched = 0;
            let mut total = 0.0;
            let mut field_weights = [0.0_f64; 5];
            let mut raw_ranges = Vec::new();
            for token in &tokens {
                let (mut primary, mut secondary, mut token_match) = (0.0, 0.0, false);
                for (key, entries) in item.fields.iter().enumerate() {
                    let mut best = 0.0_f64;
                    for entry in entries {
                        let hit = score(token, entry, &mut edit);
                        best = best.max(hit.score);
                        raw_ranges.extend(hit.ranges);
                    }
                    if best > 0.0 {
                        token_match = true;
                        let weighted = best * weights[key];
                        if weighted > field_weights[key] {
                            field_weights[key] = weighted;
                        }
                        if weighted > primary {
                            secondary += primary;
                            primary = weighted;
                        } else {
                            secondary += weighted;
                        }
                    }
                }
                if token_match {
                    matched += 1;
                    total += primary + secondary * 0.08;
                }
            }
            if matched < min_tokens {
                continue;
            }
            let coverage = matched as f64 / tokens.len() as f64;
            let multiplier = if coverage == 1.0 {
                1.25
            } else {
                coverage * coverage
            };
            let score = (total / tokens.len() as f64) * multiplier;
            if score < min_score {
                continue;
            }
            let mut fields: Vec<_> = (0..FIELDS.len())
                .filter(|&i| field_weights[i] > 0.0)
                .collect();
            fields.sort_by(|&a, &b| {
                field_weights[b]
                    .partial_cmp(&field_weights[a])
                    .unwrap_or(Ordering::Equal)
            });
            let has_stem = field_weights[0] > 0.0;
            if has_stem {
                merge_ranges(&mut raw_ranges);
            } else {
                raw_ranges.clear();
            }
            results.push(SearchHit {
                index,
                score: js::math_round(score * 10000.0) / 10000.0,
                matched_fields: fields.into_iter().map(|i| FIELDS[i]).collect(),
                matched_non_stem_only: !has_stem,
                stem_highlights: raw_ranges,
            });
        }
        results.sort_by(|a, b| {
            if a.score == b.score {
                a.matched_non_stem_only
                    .cmp(&b.matched_non_stem_only)
                    .then(a.index.cmp(&b.index))
            } else {
                b.score.partial_cmp(&a.score).unwrap_or(Ordering::Equal)
            }
        });
        let limit = optional_number(options.get("limit"), 0.0);
        if limit > 0.0 {
            results.truncate(limit as usize);
        }
        results
    }
}

pub fn search_questions(
    questions: Value,
    query: Value,
    options: Option<Value>,
) -> Result<Vec<Value>, String> {
    if !truthy(&query) {
        return Ok(vec![]);
    }
    let query = string_units(&query).ok_or("TypeError: query.trim is not a function")?;
    if query.iter().all(|&c| space(c)) || questions.as_str() == Some("") {
        return Ok(vec![]);
    }
    let questions = questions
        .as_array()
        .ok_or("TypeError: questions.map is not a function")?;
    if questions.is_empty() {
        return Ok(vec![]);
    }
    let options = options.unwrap_or_default();
    let index = SearchIndex::new(questions, &options["chapters"])?;
    Ok(index
        .search(&query, &options)
        .into_iter()
        .map(|hit| {
            json!({
                "question": questions[hit.index],
                "score": js::number(hit.score),
                "matchedFields": hit.matched_fields,
                "matchedNonStemOnly": hit.matched_non_stem_only,
                "stemHighlights": hit.stem_highlights,
            })
        })
        .collect())
}

#[cfg(target_arch = "wasm32")]
pub mod resident {
    use super::{SearchIndex, Value, js};
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    pub struct ResidentQuestionIndex(SearchIndex);

    #[wasm_bindgen]
    impl ResidentQuestionIndex {
        #[wasm_bindgen(constructor)]
        pub fn new(
            questions_json: &str,
            chapters_json: &str,
        ) -> Result<ResidentQuestionIndex, JsError> {
            let questions: Vec<Value> =
                js::from_json(questions_json).map_err(|e| JsError::new(&e))?;
            let chapters = js::from_json(chapters_json).map_err(|e| JsError::new(&e))?;
            SearchIndex::new(&questions, &chapters)
                .map(Self)
                .map_err(|e| JsError::new(&e))
        }

        pub fn search(&self, query: &[u16], options_json: &str) -> Result<String, JsError> {
            let options = js::from_json(options_json).map_err(|e| JsError::new(&e))?;
            serde_json::to_string(&self.0.search(query, &options))
                .map_err(|e| JsError::new(&e.to_string()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chinese_highlight_counts_emoji_and_supplementary_ideographs_as_two_units() {
        let bank = json!([{"stem": "🙂𠀀，梯度—下降！"}]);
        let hits = search_questions(bank, json!("𠀀 梯度下降"), None).unwrap();
        assert_eq!(
            hits[0]["stemHighlights"],
            json!([{"start": 2, "end": 4}, {"start": 5, "end": 10}])
        );
    }

    #[test]
    fn raw_offsets_survive_lone_surrogate_and_fullwidth_ascii() {
        let out = normalize_search_text(json!({"$utf16": [55357, 65313, 20013]})).unwrap();
        assert_eq!(out["text"], "a中");
        assert_eq!(out["indexMap"], json!([1, 2]));
    }
}
