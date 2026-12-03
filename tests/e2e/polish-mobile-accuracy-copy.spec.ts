import { assertFullLayoutAudit } from './helpers/audit.ts';
import { seedFixtureBank } from './helpers/fixtureBank.ts';
import { expect, onlyMobile, test } from './helpers/fixtures.ts';
import {
  btnNext,
  gotoRoute,
  modeCard,
  quizFeedback,
  quizOption,
  selectQuizFilters,
  switchThemeMode,
  workspaceMobileBar,
} from './helpers/selectors.ts';
import { makeEmptyStore, type BankData, type Question, type UserStore } from './helpers/storage.ts';

function buildPolishTestBank(noteQ1?: string, noteQ2?: string): BankData {
  const questions: Question[] = Array.from({ length: 20 }, (_, i) => {
    const idx = i + 1;
    const note = idx === 1 ? noteQ1 : idx === 2 ? noteQ2 : undefined;
    return {
      id: `polish-q-${idx}`,
      type: 'choice',
      chapter: 1,
      stem: `收口验证测试第 ${idx} 题：下列哪个结论正确？`,
      options: ['正确选项 A', '干扰选项 B'],
      answer: 0,
      explain: `第 ${idx} 题解析正文。`,
      source: {
        origin: 'comprehensive_bank',
        file: 'polish.json',
        ref: `#${idx}`,
        ...(note !== undefined ? { note } : {}),
      },
    };
  });

  return {
    meta: {
      title: '发版收口验收题库',
      version: '2.0.0',
      generatedAt: '2026-12-02T00:00:00Z',
      counts: {
        total: questions.length,
        byType: { choice: questions.length, multi: 0, tf: 0, short: 0, analysis: 0 },
        byOrigin: {
          comprehensive_bank: questions.length,
          video_popup: 0,
          review_notes_synthesized: 0,
        },
      },
    },
    chapters: [{ id: 1, short: '收口章节', title: '第 1 章 收口测试章节' }],
    questions,
  };
}

function buildStoreWithAccuracy(correctCount: number, totalPracticed: number): UserStore {
  const store = makeEmptyStore();
  for (let i = 0; i < totalPracticed; i += 1) {
    const id = `polish-q-${i + 1}`;
    const isOk = i < correctCount ? 1 : 0;
    store.records[id] = { ok: isOk, choice: isOk === 1 ? 0 : 1, ts: 1000 + i };
  }
  return store;
}

const EXPECTED_COLORS = {
  light: {
    empty: 'rgb(99, 99, 102)',
    low: 'rgb(215, 0, 21)',
    fair: 'rgb(180, 83, 9)',
    good: 'rgb(0, 102, 204)',
    excellent: 'rgb(21, 128, 61)',
  },
  dark: {
    empty: 'rgb(166, 166, 176)',
    low: 'rgb(255, 69, 58)',
    fair: 'rgb(255, 159, 10)',
    good: 'rgb(92, 163, 255)',
    excellent: 'rgb(48, 209, 88)',
  },
} as const;

test.describe('Pre-release polish: Mobile nav, Accuracy colors, Note sanitization & Dark contrast', () => {
  test('Mobile 390x844 has symmetric 2-button nav bar and moves early finish into Answer Sheet', async ({
    page,
  }, testInfo) => {
    onlyMobile(testInfo);
    await seedFixtureBank(page, buildPolishTestBank('JSON 导入', '注意区分过拟合与欠拟合'), makeEmptyStore(), {
      targetHashRoute: '#/quiz',
    });

    await selectQuizFilters(page, { count: 10, order: 'seq' });
    await modeCard(page, 'choice').click();

    const mobileBar = workspaceMobileBar(page);
    await expect(mobileBar).toBeVisible();
    // Strict: NO standalone finish button in the bottom bar on Q1
    await expect(mobileBar.getByTestId('btn-finish')).toHaveCount(0);

    const visibleNavButtons = await mobileBar.evaluate((bar) =>
      Array.from(bar.querySelectorAll('button'))
        .filter((btn) => window.getComputedStyle(btn).display !== 'none')
        .map((btn) => btn.textContent?.trim() ?? ''),
    );
    expect(visibleNavButtons).toEqual(['上一题', '下一题']);

    // Answer Q1 -> bar stays above feedback card
    await quizOption(page, 0).click();
    await expect(quizFeedback(page)).toBeVisible();
    const geometry = await page.evaluate(() => {
      const barRect = document
        .querySelector('[data-testid="workspace-mobile-bar"]')!
        .getBoundingClientRect();
      const fbRect = document.querySelector('[data-testid="quiz-feedback"]')!.getBoundingClientRect();
      return { barBottom: barRect.bottom, fbTop: fbRect.top };
    });
    expect(geometry.barBottom).toBeLessThanOrEqual(geometry.fbTop + 2);
    await assertFullLayoutAudit(page);

    // Open Answer Sheet -> early finish button settles cleanly
    await page.getByTestId('btn-toggle-sheet').click();
    const sheetFinishBtn = page.getByTestId('answer-sheet').getByTestId('btn-finish');
    await expect(sheetFinishBtn).toBeVisible();
    await assertFullLayoutAudit(page);
    await sheetFinishBtn.click();
    await expect(page.getByTestId('result-score')).toBeVisible();

    // Final question switches right button copy to 完成交卷 and settles cleanly
    await gotoRoute(page, '#/quiz');
    await selectQuizFilters(page, { count: 10, order: 'seq' });
    await modeCard(page, 'choice').click();
    for (let i = 0; i < 9; i += 1) {
      await btnNext(page).click();
    }
    await expect(btnNext(page)).toContainText('完成交卷');
    await btnNext(page).click();
    await expect(page.getByTestId('result-score')).toBeVisible();
  });

  test('Accuracy score color scales across thresholds in Light & Dark modes without coloring card background', async ({
    page,
  }) => {
    const scenarios = [
      { correct: 0, practiced: 0, tone: 'empty' as const },
      { correct: 1, practiced: 2, tone: 'low' as const }, // 50%
      { correct: 13, practiced: 20, tone: 'fair' as const }, // 65%
      { correct: 3, practiced: 4, tone: 'good' as const }, // 75%
      { correct: 9, practiced: 10, tone: 'excellent' as const }, // 90%
    ];

    const bank = buildPolishTestBank();

    for (const s of scenarios) {
      await seedFixtureBank(page, bank, buildStoreWithAccuracy(s.correct, s.practiced), {
        targetHashRoute: '#/quiz',
      });

      for (const mode of ['light', 'dark'] as const) {
        await gotoRoute(page, '#/quiz');
        await switchThemeMode(page, mode);
        await expect(page.locator('html')).toHaveAttribute('data-theme', mode);

        const accValue = page.getByTestId('stat-acc-value');
        const accCard = page.getByTestId('stat-acc');
        await expect(accValue).toHaveAttribute('data-accuracy-tone', s.tone);
        const heroInk = {
          empty: 'rgb(193, 205, 226)', low: 'rgb(255, 170, 165)', fair: 'rgb(255, 220, 148)',
          good: 'rgb(178, 216, 255)', excellent: 'rgb(120, 234, 170)',
        };
        await expect(accValue).toHaveCSS('color', heroInk[s.tone]);

        const cardBg = await accCard.evaluate((el) => window.getComputedStyle(el).backgroundColor);
        expect(cardBg).toBe('rgba(255, 255, 255, 0.086)');

        // Check Hub page accuracy display as well
        await gotoRoute(page, '#/');
        const hubAcc = page.getByTestId('hub-acc-value');
        await expect(hubAcc).toHaveAttribute('data-accuracy-tone', s.tone);
        await expect(hubAcc).toHaveCSS('color', EXPECTED_COLORS[mode][s.tone]);
      }
    }
  });

  test('Hides dirty JSON 导入 note completely while preserving genuine teaching note', async ({
    page,
  }) => {
    const bank = buildPolishTestBank('JSON 导入', '注意区分过拟合与欠拟合的泛化表现');
    await seedFixtureBank(page, bank, makeEmptyStore(), { targetHashRoute: '#/quiz' });

    await selectQuizFilters(page, { count: 10, order: 'seq' });
    await modeCard(page, 'choice').click();

    // Q1 has dirty boilerplate note "JSON 导入" -> zero "补充说明" rendered
    await quizOption(page, 0).click();
    await expect(quizFeedback(page)).toBeVisible();
    await expect(quizFeedback(page)).not.toContainText('补充说明');
    await expect(quizFeedback(page)).not.toContainText('JSON 导入');
    await expect(page.getByTestId('quiz-feedback-note')).toHaveCount(0);

    // Q2 has genuine teaching note -> rendered cleanly
    await btnNext(page).click();
    await quizOption(page, 0).click();
    await expect(page.getByTestId('quiz-feedback-note')).toHaveText(
      '补充说明：注意区分过拟合与欠拟合的泛化表现',
    );
  });

  test('Dark mode lifts secondary text (>=9:1) and placeholder contrast (>=5:1) against #1A1A1A / #262626', async ({
    page,
  }) => {
    await seedFixtureBank(page, buildPolishTestBank(), makeEmptyStore(), {
      targetHashRoute: '#/quiz',
    });
    await switchThemeMode(page, 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await assertFullLayoutAudit(page);

    const contrastCheck = await page.evaluate(() => {
      const parseRgb = (css: string): [number, number, number] => {
        const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
      };
      const lum = ([r, g, b]: [number, number, number]) => {
        const lin = [r, g, b].map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
      };
      const ratio = (fg: [number, number, number], bg: [number, number, number]) => {
        const l1 = lum(fg);
        const l2 = lum(bg);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };

      const subtitle = document.querySelector<HTMLElement>('.hero-subtitle')!;
      const modeDesc = document.querySelector<HTMLElement>('.mode-card__desc')!;
      const label = document.querySelector<HTMLElement>('.stat-card__label')!;
      const subColor = parseRgb(window.getComputedStyle(subtitle).color);
      const descColor = parseRgb(window.getComputedStyle(modeDesc).color);
      const labelColor = parseRgb(window.getComputedStyle(label).color);

      return {
        subColorCss: window.getComputedStyle(subtitle).color,
        descColorCss: window.getComputedStyle(modeDesc).color,
        labelColorCss: window.getComputedStyle(label).color,
        subVsSurfaceRatio: ratio(subColor, [22, 52, 98]),
        descVsSurfaceRatio: ratio(descColor, [26, 26, 26]),
        labelVsSubtleRatio: ratio(labelColor, [42, 69, 112]),
      };
    });

    expect(contrastCheck.subColorCss).toBe('rgb(220, 228, 242)');
    expect(contrastCheck.descColorCss).toBe('rgb(220, 220, 226)');
    expect(contrastCheck.labelColorCss).toBe('rgb(193, 205, 226)');
    expect(contrastCheck.subVsSurfaceRatio).toBeGreaterThanOrEqual(9.0);
    expect(contrastCheck.descVsSurfaceRatio).toBeGreaterThanOrEqual(9.0);
    expect(contrastCheck.labelVsSubtleRatio).toBeGreaterThanOrEqual(5.0);

    // Check Spotlight search input placeholder color, opacity === 1, and >= 5.0:1 contrast on #1A1A1A/#262626
    await page.getByTestId('global-search-trigger').click();
    const searchInput = page.locator('#spotlight-search input[type="search"]');
    await expect(searchInput).toBeVisible();
    const placeholderMetrics = await searchInput.evaluate((input) => {
      const ph = window.getComputedStyle(input, '::placeholder');
      const m = ph.color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      const rgb: [number, number, number] = m
        ? [Number(m[1]), Number(m[2]), Number(m[3])]
        : [0, 0, 0];
      const lum = ([r, g, b]: [number, number, number]) => {
        const lin = [r, g, b].map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
      };
      const l1 = lum(rgb);
      const l2 = lum([26, 26, 26]);
      const l3 = lum([38, 38, 38]);
      return {
        color: ph.color,
        opacity: ph.opacity,
        ratioOn1A: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
        ratioOn26: (Math.max(l1, l3) + 0.05) / (Math.min(l1, l3) + 0.05),
      };
    });

    expect(placeholderMetrics.color).toBe('rgb(166, 166, 176)');
    expect(placeholderMetrics.opacity).toBe('1');
    expect(placeholderMetrics.ratioOn1A).toBeGreaterThanOrEqual(5.0);
    expect(placeholderMetrics.ratioOn26).toBeGreaterThanOrEqual(5.0);
  });
});
