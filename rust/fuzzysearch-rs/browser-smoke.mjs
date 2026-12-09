import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';

const source = JSON.parse(readFileSync(new URL('../../src/data/legacy-ai-intro-bank.json', import.meta.url), 'utf8'));
const bank = {
  ...source,
  meta: { ...source.meta, title: 'WASM smoke test bank' },
  questions: Array.from({ length: 500 }, (_, i) => ({
    ...source.questions[i % source.questions.length],
    id: 'wasm-smoke-' + i,
    ...(i === 0 ? { stem: '🙂𠀀，梯度—下降！ ＡＩ' } : {}),
  })),
};

async function seedBank(page) {
  await page.goto(process.env.QUIZHUB_FUZZY_URL ?? 'http://127.0.0.1:4187');
  await expect(page.locator('main.app-main')).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(async (data) => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('quizhub-v2', 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['banks', 'meta'], 'readwrite');
        const bankId = 'wasm-smoke';
        const now = Date.now();
        tx.objectStore('banks').put({
          id: bankId, name: data.meta.title, builtin: false, createdAt: now,
          updatedAt: now, sourceFormat: 'json', data,
        });
        const meta = tx.objectStore('meta');
        meta.put({ key: 'activeBankId', value: bankId });
        meta.put({ key: 'v1Migrated', value: true });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, bank);
  await page.reload();
  await expect(page.locator('main.app-main')).toHaveAttribute('aria-busy', 'false');
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const blockWasm of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const uncaught = [];
    page.on('pageerror', (error) => uncaught.push(error.message));
    await page.addInitScript(() => {
      const counts = { new: 0, search: 0, firstHit: null };
      window.fuzzyNativeCalls = counts;
      const instantiate = WebAssembly.instantiateStreaming;
      WebAssembly.instantiateStreaming = async (...args) => {
        const result = await instantiate.apply(WebAssembly, args);
        const exports = result.instance.exports;
        if (!exports.residentquestionindex_search) return result;
        return {
          module: result.module,
          instance: {
            exports: {
              ...exports,
              residentquestionindex_new(...callArgs) {
                counts.new += 1;
                return exports.residentquestionindex_new(...callArgs);
              },
              residentquestionindex_search(...callArgs) {
                counts.search += 1;
                const response = exports.residentquestionindex_search(...callArgs);
                const [ptr, len, , failed] = response;
                if (!failed) {
                  const json = new TextDecoder().decode(new Uint8Array(exports.memory.buffer, ptr, len));
                  counts.firstHit = JSON.parse(json).find(({ index }) => index === 0)?.stemHighlights ?? null;
                }
                return response;
              },
            },
          },
        };
      };
    });
    await seedBank(page);
    const wasmAsset = /\/fuzzysearch_rs_bg-[^/]+\.wasm$/;
    if (blockWasm) await page.route(wasmAsset, (route) => route.abort());
    const asset = blockWasm
      ? page.waitForEvent('requestfailed', { predicate: (req) => wasmAsset.test(req.url()) })
      : page.waitForResponse((res) => wasmAsset.test(res.url()) && res.ok());
    await page.getByTestId('global-search-trigger').click();
    await asset;
    const dialog = page.getByRole('dialog', { name: '搜索题目', exact: true });
    const input = dialog.getByRole('searchbox');
    const match = dialog.getByTestId('spotlight-result-wasm-smoke-0');
    if (!blockWasm) {
      // Loading the response and instantiating it are separate async steps.
      await expect.poll(async () => {
        await input.fill('');
        await input.fill('𠀀 梯度下降');
        return page.evaluate(() => window.fuzzyNativeCalls.search);
      }).toBeGreaterThan(0);
    } else {
      await input.fill('𠀀 梯度下降');
    }
    await expect(match).toContainText('🙂𠀀，梯度—下降！ ＡＩ');
    if (!blockWasm) {
      const first = await page.evaluate(() => window.fuzzyNativeCalls.firstHit);
      assert.deepEqual(first, [{ start: 2, end: 4 }, { start: 5, end: 10 }]);
    }
    await input.fill('梯度下降 ai');
    await expect(match).toBeVisible();
    const calls = await page.evaluate(() => window.fuzzyNativeCalls);
    if (blockWasm) assert.deepEqual(calls, { new: 0, search: 0, firstHit: null });
    else {
      assert.equal(calls.new, 1);
      assert.ok(calls.search >= 2);
      assert.deepEqual(calls.firstHit, [{ start: 5, end: 10 }, { start: 12, end: 14 }]);
    }
    assert.deepEqual(uncaught, []);
    console.log(blockWasm ? 'PASS: blocked WASM falls back to TS' : 'PASS: one browser WASM index serves repeated UTF-16 queries');
    await page.close();
  }
} finally {
  await browser.close();
}
