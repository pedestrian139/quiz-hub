import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import { installAuthGateway } from './helpers/authGateway';
import { assertFullLayoutAudit } from './helpers/audit';
import {
  clickNav,
  closeMobileSidebar,
  ensureMobileAccountControlsVisible,
  gotoRoute,
} from './helpers/selectors';

const LEGACY_BANK_PATH = path.resolve(process.cwd(), 'src/data/legacy-ai-intro-bank.json');

interface RawQuestion {
  id: string;
  type: 'choice' | 'multi' | 'tf' | 'short' | 'analysis';
  chapter: number;
  stem: string;
  options?: string[];
  answer: unknown;
  explain?: string;
  explanation?: string;
  aiAnalysis?: string;
  keyPoints?: string[];
  tags?: string[];
  source?: Record<string, unknown>;
}

interface RawBankJson {
  meta: {
    title: string;
    version: string;
    generatedAt: string;
    counts: Record<string, unknown>;
  };
  chapters: Array<{ id: number; short: string; title: string; description?: string }>;
  questions: RawQuestion[];
}

function loadDrifted335BankData(options: { mutatePrefix?: string; idPrefix: string }): RawBankJson {
  const raw = JSON.parse(fs.readFileSync(LEGACY_BANK_PATH, 'utf-8')) as RawBankJson;
  const driftedQuestions = raw.questions.map((q, idx) => {
    const next: RawQuestion = {
      ...q,
      id: `${options.idPrefix}-${String(idx + 1).padStart(3, '0')}`,
      options: q.options?.map((opt) =>
        opt.replace(/^\s*A\s+(?=⊑)/u, ''),
      ),
    };
    if (options.mutatePrefix && idx < 2) {
      next.stem = `${next.stem}${options.mutatePrefix}`;
    }
    return next;
  });

  return {
    ...raw,
    questions: driftedQuestions,
  };
}

async function signIn(page: Page, email: string) {
  await ensureMobileAccountControlsVisible(page);
  await page.getByTestId('auth-open-btn').click();
  await page.getByTestId('auth-account-input').fill(email);
  await page.getByTestId('auth-password-input').fill('pass123456');
  await page.getByTestId('auth-submit-btn').click();
  await ensureMobileAccountControlsVisible(page);
  await expect(page.getByTestId('user-menu-trigger')).toBeVisible();
  await closeMobileSidebar(page);
}

test.describe('Duplicate 335-Bank Prevention (Desktop & Mobile)', () => {
  test('never renders duplicate 335-question 人工智能导论 options across HubPage, QuizHome, or reload when legacy progress coexists with drifted/cloned cloud banks', async ({
    page,
  }) => {
    test.skip(process.env.PW_AUTH_DISABLED === '1', 'Requires the test Supabase gateway');

    const gateway = await installAuthGateway(page);
    const email = 'stubborn-335-user@example.com';
    gateway.addAccount(email, 'pass123456', '双端导入用户');

    // Seed two homologous custom 335 banks (both drifted from legacy JSON: imp-* IDs, syn-c3-s3-02 option stripped, 2 mutated stems)
    const driftedPrimary = loadDrifted335BankData({
      idPrefix: 'imp-c1-pc',
      mutatePrefix: '（PC校对）',
    });
    const driftedMobileClone = loadDrifted335BankData({
      idPrefix: 'imp-c1-ios',
      mutatePrefix: '（iOS校对）',
    });

    gateway.seedCloudBank(email, {
      bank_id: 'bank-335-pc-primary',
      name: '人工智能导论 · 全量期末刷题题库',
      description: 'PC 端导入副本',
      source_format: 'json',
      created_at_ms: 1000,
      updated_at_ms: 2000,
      data: driftedPrimary as unknown as Record<string, unknown>,
      revision: 1,
      deleted_at: null,
    });

    gateway.seedCloudBank(email, {
      bank_id: 'bank-335-ios-clone',
      name: '人工智能导论 · 全量期末刷题题库',
      description: '移动端导入副本',
      source_format: 'json',
      created_at_ms: 3000,
      updated_at_ms: 4000,
      data: driftedMobileClone as unknown as Record<string, unknown>,
      revision: 1,
      deleted_at: null,
    });

    // Also seed Phase 1 legacy builtin-ai-intro progress (historically caused a duplicate 335 option!)
    gateway.mutateCloudProgressExternally(email, 'builtin-ai-intro', () => ({
      records: {
        'vid-p043': { ok: 1, choice: 0, ts: 5000 },
        'syn-c1-s1-01': { ok: 0, choice: 1, ts: 5100 },
      },
      fav: { 'vid-p043': true, 'syn-c1-s1-01': true },
      mastery: {},
    }));

    await gotoRoute(page, '#/');
    await signIn(page, email);

    const switcher = page.getByTestId('bank-switcher');

    // Wait for cloud hydration & dedup to settle
    await expect.poll(async () => {
      const texts = await switcher.locator('option').allTextContents();
      return texts.filter((t) => t.includes('335 题')).length;
    }).toBe(1);

    await expect(switcher.locator('option[value="builtin-ai-intro"]')).toHaveCount(0);

    const hubOptionTexts = await switcher.locator('option').allTextContents();
    expect(hubOptionTexts.filter((t) => t.includes('人工智能导论'))).toHaveLength(1);
    await assertFullLayoutAudit(page);

    // Select the single merged 335-question bank and verify migrated progress & QuizHome switcher
    const targetValue = await switcher
      .locator('option', { hasText: '335 题' })
      .first()
      .getAttribute('value');
    expect(targetValue).toBeTruthy();
    expect(targetValue).not.toBe('builtin-ai-intro');
    await switcher.selectOption(targetValue!);

    await clickNav(page, 'quiz');
    await expect(page.getByTestId('stat-done')).toContainText('2');
    await expect(page.getByTestId('stat-wrong')).toContainText('1');
    await expect(page.getByTestId('stat-fav')).toContainText('2');

    const quizOptionTexts = await switcher.locator('option').allTextContents();
    expect(quizOptionTexts.filter((t) => t.includes('335 题'))).toHaveLength(1);
    await expect(switcher.locator('option[value="builtin-ai-intro"]')).toHaveCount(0);
    await assertFullLayoutAudit(page);

    // Reload page and confirm builtin-ai-intro & deleted clone do NOT resurrect
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ensureMobileAccountControlsVisible(page);
    await expect(page.getByTestId('user-menu-trigger')).toBeVisible();
    await closeMobileSidebar(page);
    await expect.poll(async () => {
      const texts = await switcher.locator('option').allTextContents();
      return texts.filter((t) => t.includes('335 题')).length;
    }).toBe(1);
    await expect(switcher.locator('option[value="builtin-ai-intro"]')).toHaveCount(0);
  });
});
