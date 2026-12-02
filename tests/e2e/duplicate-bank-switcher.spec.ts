import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from './helpers/fixtures';
import { assertFullLayoutAudit } from './helpers/audit';
import { installAuthGateway } from './helpers/authGateway';
import {
  closeMobileSidebar,
  ensureMobileAccountControlsVisible,
  gotoRoute,
  statCard,
} from './helpers/selectors';
import { BUILTIN_AI_BANK_ID, BUILTIN_GUIDE_BANK_ID } from './helpers/fixtureBank';
import type { BankData } from './helpers/storage';

const authDisabled = process.env.PW_AUTH_DISABLED === '1';

function loadBuiltin335BankData(): BankData {
  const bankPath = path.resolve(process.cwd(), 'src/data/legacy-ai-intro-bank.json');
  return JSON.parse(fs.readFileSync(bankPath, 'utf8')) as BankData;
}

const BUILTIN_335_DATA = loadBuiltin335BankData();

function buildCloned335Data(title: string) {
  const cloned = structuredClone(BUILTIN_335_DATA);
  cloned.meta.title = title;
  return cloned as unknown as Record<string, unknown>;
}

function buildSameNameDiffContentData(title: string) {
  return {
    meta: {
      title,
      version: '2.0.0',
      generatedAt: '2026-12-01T00:00:00Z',
      counts: {
        total: 1,
        byType: { choice: 1, multi: 0, tf: 0, short: 0, analysis: 0 },
        byOrigin: {
          comprehensive_bank: 1,
          video_popup: 0,
          review_notes_synthesized: 0,
        },
      },
    },
    chapters: [{ id: 1, short: '第1章', title: '补充章节' }],
    questions: [
      {
        id: 'diff-q-01',
        chapter: 1,
        chapterTitle: '补充章节',
        type: 'choice',
        origin: 'comprehensive_bank',
        stem: '这是一道同名但内容完全不同的新题，不应被错误去重合并？',
        options: ['A. 保留该独立题库', 'B. 错误合并'],
        answer: 'A',
        explain: '内容指纹不同时必须保留。',
      },
    ],
  };
}

test.describe('Duplicate bank-switcher deduplication & legacy merge', () => {
  test.skip(authDisabled, 'Requires the test Supabase gateway');

  test('deduplicates cloned 335-question cloud banks while keeping same-name different-content bank across QuizHome and Hub', async ({
    page,
  }) => {
    const gateway = await installAuthGateway(page);
    const email = 'dup-switcher@example.com';
    gateway.addAccount(email, 'pass123456', '双端同库同学');

    const q1 = BUILTIN_335_DATA.questions[0]!.id;
    const q2 = BUILTIN_335_DATA.questions[1]!.id;

    // Seed two content-identical 335-question banks (simulating PC + iOS Chrome separate imports)
    // plus one same-name bank whose question content is completely different.
    gateway.seedCloudBank(email, {
      bank_id: 'bank-335-checked',
      name: '人工智能导论',
      description: '带练习记录的主副本',
      source_format: 'json',
      created_at_ms: 1000,
      updated_at_ms: 2000,
      data: buildCloned335Data('人工智能导论'),
      revision: 2,
      deleted_at: null,
    });
    gateway.seedCloudBank(email, {
      bank_id: 'bank-335-unchecked',
      name: '人工智能导论',
      description: '另一端重复导入的无进度副本',
      source_format: 'json',
      created_at_ms: 3000,
      updated_at_ms: 4000,
      data: buildCloned335Data('人工智能导论'),
      revision: 1,
      deleted_at: null,
    });
    gateway.seedCloudBank(email, {
      bank_id: 'bank-same-name-diff',
      name: '人工智能导论',
      description: '同名但题目内容不同',
      source_format: 'json',
      created_at_ms: 5000,
      updated_at_ms: 6000,
      data: buildSameNameDiffContentData('人工智能导论'),
      revision: 1,
      deleted_at: null,
    });

    gateway.mutateCloudProgressExternally(email, 'bank-335-checked', () => ({
      records: { [q1]: { ok: 1, choice: 0, ts: 1000 } },
      fav: { [q1]: true },
      mastery: {},
    }));
    gateway.mutateCloudProgressExternally(email, 'bank-335-unchecked', () => ({
      records: { [q2]: { ok: 1, choice: 0, ts: 2000 } },
      fav: {},
      mastery: {},
    }));

    await gotoRoute(page, 'quiz');
    await ensureMobileAccountControlsVisible(page);
    await page.getByTestId('auth-open-btn').click();
    await page.getByTestId('auth-account-input').fill(email);
    await page.getByTestId('auth-password-input').fill('pass123456');
    await page.getByTestId('auth-submit-btn').click();
    await expect(page.getByTestId('auth-modal')).toBeHidden();
    await closeMobileSidebar(page);

    // Auto-cleanup deletes the redundant clone from cloud, leaving 2 custom banks: 335 + 1
    await expect.poll(() => gateway.getCloudBanks(email).length).toBe(2);

    const quizSwitcher = page.getByTestId('bank-switcher');
    await expect(quizSwitcher).toBeVisible();

    const inspectOptions = async () =>
      quizSwitcher.evaluate((el) => {
        const select = el as HTMLSelectElement;
        return Array.from(select.options).map((opt) => ({
          value: opt.value,
          label: opt.textContent?.trim() ?? '',
        }));
      });

    await expect.poll(async () => {
      const opts = await inspectOptions();
      return opts.filter((opt) => opt.label.includes('335 题')).length;
    }).toBe(1);

    const quizOptions = await inspectOptions();
    expect(new Set(quizOptions.map((o) => o.value)).size).toBe(quizOptions.length);
    expect(quizOptions.filter((o) => o.label.includes('335 题'))).toHaveLength(1);
    expect(quizOptions.some((o) => o.value === 'bank-same-name-diff' && o.label.includes('1 题'))).toBe(true);
    expect(quizOptions.some((o) => o.value === BUILTIN_GUIDE_BANK_ID)).toBe(true);
    expect(quizOptions.some((o) => o.value === BUILTIN_AI_BANK_ID)).toBe(false);

    const surviving335Id = quizOptions.find((o) => o.label.includes('335 题'))!.value;
    await quizSwitcher.selectOption(surviving335Id);
    // Merged progress from both cloned 335 banks -> 2 done, 1 fav
    await expect(statCard(page, 'done')).toContainText('2');
    await expect(statCard(page, 'fav')).toContainText('1');
    await assertFullLayoutAudit(page);

    // Also verify HubPage (#/) dropdown stays deduplicated with zero horizontal overflow
    await gotoRoute(page, 'hub');
    const hubSwitcher = page.getByTestId('bank-switcher');
    await expect(hubSwitcher).toBeVisible();
    const hubOptions = await hubSwitcher.evaluate((el) => {
      const select = el as HTMLSelectElement;
      return Array.from(select.options).map((opt) => ({
        value: opt.value,
        label: opt.textContent?.trim() ?? '',
      }));
    });
    expect(new Set(hubOptions.map((o) => o.value)).size).toBe(hubOptions.length);
    expect(hubOptions.filter((o) => o.label.includes('335 题'))).toHaveLength(1);
    expect(hubOptions.some((o) => o.value === 'bank-same-name-diff')).toBe(true);
    await assertFullLayoutAudit(page);
  });

  test('does not show legacy builtin-ai-intro alongside a custom 335-question bank and preserves legacy progress', async ({
    page,
  }) => {
    const gateway = await installAuthGateway(page);
    const email = 'legacy-clone@example.com';
    gateway.addAccount(email, 'pass123456', '老题库迁移同学');

    const q1 = BUILTIN_335_DATA.questions[0]!.id;
    gateway.mutateCloudProgressExternally(email, BUILTIN_AI_BANK_ID, () => ({
      records: { [q1]: { ok: 1, choice: 0, ts: 5000 } },
      fav: { [q1]: true },
      mastery: {},
    }));
    gateway.seedCloudBank(email, {
      bank_id: 'bank-custom-335',
      name: '人工智能导论（335题）',
      description: '新版导入库',
      source_format: 'json',
      created_at_ms: 2000,
      updated_at_ms: 3000,
      data: buildCloned335Data('人工智能导论（335题）'),
      revision: 1,
      deleted_at: null,
    });

    await gotoRoute(page, 'quiz');
    await ensureMobileAccountControlsVisible(page);
    await page.getByTestId('auth-open-btn').click();
    await page.getByTestId('auth-account-input').fill(email);
    await page.getByTestId('auth-password-input').fill('pass123456');
    await page.getByTestId('auth-submit-btn').click();
    await expect(page.getByTestId('auth-modal')).toBeHidden();
    await closeMobileSidebar(page);

    const switcher = page.getByTestId('bank-switcher');
    await expect.poll(async () => {
      return switcher.evaluate((el) =>
        Array.from((el as HTMLSelectElement).options).filter((o) =>
          (o.textContent ?? '').includes('335 题'),
        ).length,
      );
    }).toBe(1);

    const options = await switcher.evaluate((el) =>
      Array.from((el as HTMLSelectElement).options).map((o) => ({
        value: o.value,
        label: o.textContent?.trim() ?? '',
      })),
    );
    expect(options.some((o) => o.value === BUILTIN_AI_BANK_ID)).toBe(false);
    expect(options.some((o) => o.value === 'bank-custom-335')).toBe(true);

    await switcher.selectOption('bank-custom-335');
    await expect(statCard(page, 'done')).toContainText('1');
    await expect(statCard(page, 'fav')).toContainText('1');
  });
});
