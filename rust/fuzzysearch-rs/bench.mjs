import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { gzipSync } from 'node:zlib';
import { createQuestionSearchIndex } from '../../src/core/fuzzySearch.ts';
import init, { ResidentQuestionIndex } from './web/fuzzysearch_rs.js';

const wasm = readFileSync(new URL('./web/fuzzysearch_rs_bg.wasm', import.meta.url));
await init({ module_or_path: wasm });
const readJson = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const bank = readJson('../../src/data/legacy-ai-intro-bank.json');
const queries = [
  '人工智能', '机器学习', '知识图谱', '多层 感知机',
  '反传算法', '神经网路', '推理 专家', '神经卷积',
  'transformer', 'nueral', 'backpropagaton', '未见词语龘',
];

function bankOfSize(size) {
  return Array.from({ length: size }, (_, i) => {
    const source = bank.questions[i % bank.questions.length];
    if (i < bank.questions.length) return source;
    const version = 1 + Math.floor(i / bank.questions.length);
    return {
      ...source,
      id: i + ':' + source.id,
      stem: '【复习卷 ' + version + '】' + source.stem,
    };
  });
}

function wrapResident(resident, questions) {
  return (query, options) => {
    const units = new Uint16Array(query.length);
    for (let i = 0; i < query.length; i++) units[i] = query.charCodeAt(i);
    return JSON.parse(resident.search(units, JSON.stringify(options ?? {})))
      .map(({ index, ...hit }) => ({ question: questions[index], ...hit }));
  };
}

function quantile(samples, q) {
  const ordered = [...samples].sort((a, b) => a - b);
  return ordered[Math.floor((ordered.length - 1) * q)];
}

function timeQueries(search, order, times) {
  let hits = 0;
  for (const query of order) {
    const start = performance.now();
    hits += search(query).length;
    times?.push(performance.now() - start);
  }
  return hits;
}

const results = [];
const rounds = 15;
for (const size of [500, 2000]) {
  const questions = bankOfSize(size);
  let t0 = performance.now();
  const tsIndex = createQuestionSearchIndex(questions, { chapters: bank.chapters });
  const tsSetupMs = performance.now() - t0;
  t0 = performance.now();
  const searchable = questions.map(({ stem, options, chapter, chapterName, tags, explain, explanation, aiAnalysis, keyPoints }) => (
    { stem, options, chapter, chapterName, tags, explain, explanation, aiAnalysis, keyPoints }
  ));
  const wasmIndex = new ResidentQuestionIndex(JSON.stringify(searchable), JSON.stringify(bank.chapters));
  const wasmSetupMs = performance.now() - t0;
  try {
    const ts = tsIndex.search;
    const wasm = wrapResident(wasmIndex, questions);
    for (const query of queries) {
      for (const opts of [{}, { limit: 30 }, { limit: 10, minScore: 0.6, fieldWeights: { stem: 5 } }]) {
        assert.deepStrictEqual(wasm(query, opts), ts(query, opts), size + ' / ' + query);
      }
    }
    for (let i = 0; i < 10; i += 1) {
      assert.equal(timeQueries(ts, queries), timeQueries(wasm, queries));
    }
    const tsTimes = [];
    const wasmTimes = [];
    for (let i = 0; i < rounds; i += 1) {
      const offset = i % queries.length;
      const order = [...queries.slice(offset), ...queries.slice(0, offset)];
      if (i % 2 === 0) {
        assert.equal(timeQueries(ts, order, tsTimes), timeQueries(wasm, order, wasmTimes));
      } else {
        assert.equal(timeQueries(wasm, order, wasmTimes), timeQueries(ts, order, tsTimes));
      }
    }
    const tsMedian = quantile(tsTimes, 0.5);
    const wasmMedian = quantile(wasmTimes, 0.5);
    results.push({
      size, parityCases: queries.length * 3, samplesPerEngine: tsTimes.length,
      tsMedianMs: tsMedian, wasmMedianMs: wasmMedian, medianSpeedup: tsMedian / wasmMedian,
      tsP95Ms: quantile(tsTimes, 0.95), wasmP95Ms: quantile(wasmTimes, 0.95),
      tsSetupMs, wasmSetupMs,
      byQuery: Object.fromEntries(queries.map((query, index) => {
        const takeQuery = (_sample, i) => (i + Math.floor(i / queries.length)) % queries.length === index;
        return [query, {
          ts: quantile(tsTimes.filter(takeQuery), 0.5),
          wasm: quantile(wasmTimes.filter(takeQuery), 0.5),
        }];
      })),
    });
  } finally {
    wasmIndex.free();
  }
}

console.log(JSON.stringify({
  node: process.version, v8: process.versions.v8, cpu: cpus()[0]?.model,
  rawWasmBytes: wasm.length, gzipWasmBytes: gzipSync(wasm, { level: 9 }).length,
  results,
}, null, 2));
