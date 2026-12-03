import type { Page } from '@playwright/test';
import { expect, onlyDesktop, onlyMobile, test } from './helpers/fixtures.ts';
import { assertFullLayoutAudit } from './helpers/audit.ts';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank.ts';
import {
  API_CONFIG_STORAGE_KEY,
  buildDefaultApiConfig,
  installMockLlm,
  seedGuestApiConfig,
  type MockLlmHandler,
} from './helpers/mockLlm.ts';
import {
  aiBtnExplain,
  aiExplainDrawer,
  aiTutorPanel,
  btnNext,
  btnRevealAnswer,
  modeCard,
  qRefAnswer,
  qStem,
  quizFeedback,
  quizOption,
  quizProgressText,
  selectQuizFilters,
  switchThemeMode,
  tfBtn,
  workspaceMobileBar,
} from './helpers/selectors.ts';
import { makeEmptyStore } from './helpers/storage.ts';

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  tolerancePx = 1,
): boolean {
  const ixW = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const ixH = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return ixW > tolerancePx && ixH > tolerancePx;
}

async function stabilizeSessionViewport(page: Page): Promise<void> {
  await expect(qStem(page)).toBeVisible();
  await page.evaluate(async () => {
    const target = document.querySelector('.session-topbar') ?? document.querySelector('.question-card');
    if (target) {
      target.scrollIntoView({ behavior: 'instant', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
}

test.describe('QuizSession Shortcuts, Apple HIG Polish & Mobile Thumb Bar', () => {
  test('Desktop: shortcut hint bar, 1/0 TF, two-stage Enter, input/modal isolation & light/dark audit', async ({
    page,
  }, testInfo) => {
    onlyDesktop(testInfo);
    await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/quiz' });

    // Light theme checks on Mixed mode
    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'choice').click();

    const hint = page.locator('.shortcut-hint');
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('← / → 切题');
    await expect(hint).toContainText('1–4 / A–D 选项');
    await expect(hint).toContainText('1 / 0 判断');
    await expect(hint).toContainText('Enter 提交 / 下一题');
    await expect(hint).not.toContainText('Space');
    await expect(hint).not.toContainText('T/F');

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await assertFullLayoutAudit(page);

    // Choice: Enter before grading does not skip; '1' grades; Enter advances
    await page.keyboard.press('Enter');
    await expect(quizProgressText(page)).toContainText('1 / 10');
    await page.keyboard.press('1');
    await expect(quizFeedback(page)).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(quizProgressText(page)).toContainText('2 / 10');

    // Open Spotlight modal -> single-key shortcuts must be isolated
    await page.getByTestId('global-search-trigger').click();
    const dialog = page.getByRole('dialog', { name: '搜索题目', exact: true });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(quizProgressText(page)).toContainText('2 / 10');

    // Switch to dark theme and test Multi two-stage Enter
    await page.getByTestId('quiz-exit').click();
    await switchThemeMode(page, 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'multi').click();
    await expect(quizProgressText(page)).toContainText('1 /');

    // 0 selected + Enter -> silent no-op
    await page.keyboard.press('Enter');
    await expect(quizProgressText(page)).toContainText('1 /');
    await expect(quizFeedback(page)).toBeHidden();

    // Click option -> focus stays on .option-btn--multi; 1st Enter submits; 2nd Enter advances
    await page.getByTestId('quiz-option-0').click();
    await page.keyboard.press('Enter');
    await expect(quizFeedback(page)).toBeVisible();
    await expect(quizProgressText(page)).toContainText('1 /');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await assertFullLayoutAudit(page);

    await page.keyboard.press('Enter');
    await expect(quizProgressText(page)).toContainText('2 /');

    // TF in dark theme: T/F ignored, 1/0 work, no 1/0 badges inside buttons, Enter advances
    await page.getByTestId('quiz-exit').click();
    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'tf').click();
    await expect(tfBtn(page, true).locator('.tf-btn__kbd')).toHaveCount(0);
    await expect(tfBtn(page, false).locator('.tf-btn__kbd')).toHaveCount(0);
    await expect(tfBtn(page, true)).toHaveText('正确');
    await expect(tfBtn(page, false)).toHaveText('错误');

    await page.keyboard.press('T');
    await page.keyboard.press('F');
    await expect(quizFeedback(page)).toBeHidden();

    await page.keyboard.press('1');
    await expect(quizFeedback(page)).toBeVisible();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await assertFullLayoutAudit(page);
    await page.keyboard.press('Enter');
    await expect(quizProgressText(page)).toContainText('2 /');

    // Short-answer: Space does NOT reveal; textarea Enter inserts newline without advancing
    await page.getByTestId('quiz-exit').click();
    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'short').click();
    await page.keyboard.press('Space');
    await expect(btnRevealAnswer(page)).toBeVisible();
    await expect(qRefAnswer(page)).toBeHidden();

    await page.getByTestId('short-mode-ai').click();
    const textarea = page.getByTestId('short-ai-textarea');
    await textarea.click();
    await page.keyboard.type('第一行');
    await page.keyboard.press('Enter');
    await page.keyboard.type('第二行');
    await expect(textarea).toHaveValue('第一行\n第二行');
    await expect(quizProgressText(page)).toContainText('1 /');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await assertFullLayoutAudit(page);

    // Self-eval short answer: reveal -> click selfcheck-2 (focus stays on active button) -> Enter advances
    await page.getByTestId('short-mode-self').click();
    await btnRevealAnswer(page).click();
    await page.getByTestId('selfcheck-2').click();
    await expect(page.getByTestId('selfcheck-2')).toHaveClass(/is-active/);
    await page.keyboard.press('Enter');
    await expect(quizProgressText(page)).toContainText('2 /');
  });

  test('Desktop (1440x900): nav bar sits above feedback, ref answer, AI controls & inline tutor without overlapping right drawer', async ({
    page,
  }, testInfo) => {
    onlyDesktop(testInfo);
    await seedGuestApiConfig(page);
    await installMockLlm(page, {
      customHandler: async ({ body }, route) => {
        const sys = body.messages?.find((m) => m.role === 'system')?.content ?? '';
        if (!/阅卷助教|recommendedMastery/.test(sys)) return false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            model: 'mock-quizhub-chat',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    score: 88,
                    suggestedLevel: 2,
                    recommendedMastery: 2,
                    matchedPoints: ['核心概念准确'],
                    missingPoints: [],
                    comment: '回答完整清晰。',
                    summary: '回答完整清晰。',
                  }),
                },
              },
            ],
          }),
        });
        return true;
      },
    });
    await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/quiz' });

    // Choice mode: answer + open AI explain -> verify vertical ordering & right drawer non-overlap
    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'choice').click();

    const analysisCard = page.locator('.answer-analysis-card');
    await expect(analysisCard).toHaveClass(/answer-analysis-card--empty/);
    await page.emulateMedia({ media: 'print' });
    expect(await analysisCard.evaluate((el) => window.getComputedStyle(el).display)).toBe('none');
    await page.emulateMedia({ media: 'screen' });
    expect(await analysisCard.evaluate((el) => window.getComputedStyle(el).display)).not.toBe('none');

    await quizOption(page, 0).click();
    await expect(quizFeedback(page)).toBeVisible();
    await expect(analysisCard).not.toHaveClass(/answer-analysis-card--empty/);
    await page.emulateMedia({ media: 'print' });
    expect(await analysisCard.evaluate((el) => window.getComputedStyle(el).display)).not.toBe('none');
    await page.emulateMedia({ media: 'screen' });

    await aiBtnExplain(page).click();
    await expect(aiExplainDrawer(page)).toBeVisible();
    await expect(aiExplainDrawer(page)).toContainText('核心考点');

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

    const navBox = await workspaceMobileBar(page).boundingBox();
    const feedbackBox = await quizFeedback(page).boundingBox();
    const aiControlsBox = await page.locator('.ai-workspace-controls').boundingBox();
    const aiBtnBox = await aiBtnExplain(page).boundingBox();
    const tutorPanelBox = await aiTutorPanel(page).boundingBox();
    const drawerBox = await aiExplainDrawer(page).boundingBox();
    const stemBox = await qStem(page).boundingBox();
    const opt0Box = await quizOption(page, 0).boundingBox();

    expect(navBox).not.toBeNull();
    expect(feedbackBox).not.toBeNull();
    expect(aiControlsBox).not.toBeNull();
    expect(aiBtnBox).not.toBeNull();
    expect(tutorPanelBox).not.toBeNull();
    expect(drawerBox).not.toBeNull();
    expect(stemBox).not.toBeNull();
    expect(opt0Box).not.toBeNull();

    const navBottom = navBox!.y + navBox!.height;
    expect(navBottom).toBeLessThanOrEqual(feedbackBox!.y);
    expect(navBottom).toBeLessThanOrEqual(aiControlsBox!.y);
    expect(navBottom).toBeLessThanOrEqual(aiBtnBox!.y);
    expect(navBottom).toBeLessThanOrEqual(tutorPanelBox!.y);
    expect(boxesOverlap(navBox!, feedbackBox!)).toBe(false);
    expect(boxesOverlap(drawerBox!, stemBox!)).toBe(false);
    expect(boxesOverlap(drawerBox!, opt0Box!)).toBe(false);
    await assertFullLayoutAudit(page);

    // Short mode: reveal ref answer -> nav stays strictly above ref answer
    await page.getByTestId('quiz-exit').click();
    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'short').click();
    await btnRevealAnswer(page).click();
    await expect(qRefAnswer(page)).toBeVisible();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

    const shortNavBox = await workspaceMobileBar(page).boundingBox();
    const refAnswerBox = await qRefAnswer(page).boundingBox();
    expect(shortNavBox).not.toBeNull();
    expect(refAnswerBox).not.toBeNull();
    expect(shortNavBox!.y + shortNavBox!.height).toBeLessThanOrEqual(refAnswerBox!.y);
    expect(boxesOverlap(shortNavBox!, refAnswerBox!)).toBe(false);
    await assertFullLayoutAudit(page);

    // Short AI mode graded state: compact cost hint (<80px) between short-ai-result and q-ref-answer
    await page.getByTestId('short-mode-ai').click();
    await page.getByTestId('short-ai-textarea').fill('核心结构约束与边界条件验证。');
    await page.getByTestId('short-ai-submit').click();
    await expect(page.getByTestId('short-ai-result')).toBeVisible();
    await expect(qRefAnswer(page)).toBeVisible();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

    const aiShortNavBox = await workspaceMobileBar(page).boundingBox();
    const aiShortResBox = await page.getByTestId('short-ai-result').boundingBox();
    const aiShortCostBox = await page.getByTestId('short-ai-cost-hint').boundingBox();
    const aiShortRefBox = await qRefAnswer(page).boundingBox();
    expect(aiShortNavBox).not.toBeNull();
    expect(aiShortResBox).not.toBeNull();
    expect(aiShortCostBox).not.toBeNull();
    expect(aiShortRefBox).not.toBeNull();
    expect(aiShortCostBox!.height).toBeLessThan(80);
    expect(aiShortNavBox!.y + aiShortNavBox!.height).toBeLessThanOrEqual(aiShortResBox!.y);
    expect(aiShortResBox!.y + aiShortResBox!.height).toBeLessThanOrEqual(aiShortCostBox!.y);
    expect(aiShortCostBox!.y + aiShortCostBox!.height).toBeLessThan(aiShortRefBox!.y);
    await assertFullLayoutAudit(page);
  });

  test('Mobile (390x844): in-flow nav bar above feedback & AI tutor, first-screen reachability, >=16px textarea & light/dark audit', async ({
    page,
    healthTrap,
  }, testInfo) => {
    onlyMobile(testInfo);
    await seedGuestApiConfig(page);
    const gradeSuccessHandler: MockLlmHandler = async ({ body }, route) => {
      const sys = body.messages?.find((m) => m.role === 'system')?.content ?? '';
      if (!/阅卷助教|recommendedMastery/.test(sys)) return false;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          model: 'mock-quizhub-chat',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  score: 86,
                  suggestedLevel: 2,
                  recommendedMastery: 2,
                  matchedPoints: ['阐述了核心结构约束'],
                  missingPoints: ['可补充边界条件'],
                  comment: '整体表达清晰。',
                  summary: '整体表达清晰。',
                }),
              },
            },
          ],
        }),
      });
      return true;
    };
    const mock = await installMockLlm(page, {
      customHandler: gradeSuccessHandler,
    });
    await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/quiz' });

    // Multi mode in light theme: 4-button in-flow bar fits without overflow or sticky overlay
    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'multi').click();
    await stabilizeSessionViewport(page);

    await expect(page.locator('.shortcut-hint')).toBeHidden();
    const mobileBar = workspaceMobileBar(page);
    await expect(mobileBar).toBeVisible();
    const mobileSubmit = page.getByTestId('mobile-btn-submit');
    await expect(mobileSubmit).toBeVisible();
    await expect(mobileSubmit).toBeDisabled();
    await expect(mobileBar.getByTestId('btn-finish')).toHaveCount(0);

    const barMetrics = await mobileBar.evaluate((el) => {
      const st = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        position: st.position,
        height: r.height,
      };
    });
    expect(['static', 'relative']).toContain(barMetrics.position);
    expect(barMetrics.height).toBeGreaterThanOrEqual(44);

    const barDocTopBeforeAnswer = await mobileBar.evaluate(
      (el) => el.getBoundingClientRect().top + window.scrollY,
    );

    await quizOption(page, 0).click();
    await expect(mobileSubmit).toBeEnabled();
    await assertFullLayoutAudit(page);

    // Submit via mobile contextual button: feedback expands BELOW nav, so nav stays in viewport and doesn't shift down
    await mobileSubmit.click();
    await expect(quizFeedback(page)).toBeVisible();
    await expect(mobileSubmit).toBeHidden();

    const nextBoxAfterAnswer = await btnNext(page).boundingBox();
    const navBoxAfterAnswer = await mobileBar.boundingBox();
    const barDocTopAfterAnswer = await mobileBar.evaluate(
      (el) => el.getBoundingClientRect().top + window.scrollY,
    );
    expect(nextBoxAfterAnswer).not.toBeNull();
    expect(navBoxAfterAnswer).not.toBeNull();
    expect(nextBoxAfterAnswer!.y).toBeGreaterThanOrEqual(0);
    expect(nextBoxAfterAnswer!.y + nextBoxAfterAnswer!.height).toBeLessThanOrEqual(844);
    expect(navBoxAfterAnswer!.y + navBoxAfterAnswer!.height).toBeLessThanOrEqual(844);
    expect(barDocTopAfterAnswer).toBeLessThanOrEqual(barDocTopBeforeAnswer + 2);

    // Expand AI explain and assert nav remains strictly above feedback, AI controls, inline tutor & drawer
    await aiBtnExplain(page).click();
    await expect(aiExplainDrawer(page)).toBeVisible();
    await expect(aiExplainDrawer(page)).toContainText('核心考点');

    const navBox = await mobileBar.boundingBox();
    const feedbackBox = await quizFeedback(page).boundingBox();
    const aiControlsBox = await page.locator('.ai-workspace-controls').boundingBox();
    const aiBtnBox = await aiBtnExplain(page).boundingBox();
    const tutorPanelBox = await aiTutorPanel(page).boundingBox();
    const drawerBox = await aiExplainDrawer(page).boundingBox();
    const barDocTopAfterAi = await mobileBar.evaluate(
      (el) => el.getBoundingClientRect().top + window.scrollY,
    );

    expect(navBox).not.toBeNull();
    expect(feedbackBox).not.toBeNull();
    expect(aiControlsBox).not.toBeNull();
    expect(aiBtnBox).not.toBeNull();
    expect(tutorPanelBox).not.toBeNull();
    expect(drawerBox).not.toBeNull();

    const navBottom = navBox!.y + navBox!.height;
    expect(navBottom).toBeLessThanOrEqual(feedbackBox!.y);
    expect(navBottom).toBeLessThanOrEqual(aiControlsBox!.y);
    expect(navBottom).toBeLessThanOrEqual(aiBtnBox!.y);
    expect(navBottom).toBeLessThanOrEqual(tutorPanelBox!.y);
    expect(navBottom).toBeLessThanOrEqual(drawerBox!.y);
    expect(boxesOverlap(navBox!, feedbackBox!)).toBe(false);
    expect(boxesOverlap(navBox!, drawerBox!)).toBe(false);
    expect(barDocTopAfterAi).toBeLessThanOrEqual(barDocTopBeforeAnswer + 2);

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await assertFullLayoutAudit(page);

    // Short mode in dark theme: check 3-col compact selfcheck, >=16px textarea, missing-key/error banners, ref answer & AI result below nav
    await page.getByTestId('quiz-exit').click();
    await switchThemeMode(page, 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'short').click();
    await stabilizeSessionViewport(page);

    await btnRevealAnswer(page).click();
    await expect(qRefAnswer(page)).toBeVisible();
    await expect(btnNext(page)).toBeVisible();

    const sc2Box = await page.getByTestId('selfcheck-2').boundingBox();
    const sc1Box = await page.getByTestId('selfcheck-1').boundingBox();
    const sc0Box = await page.getByTestId('selfcheck-0').boundingBox();
    expect(sc2Box).not.toBeNull();
    expect(sc1Box).not.toBeNull();
    expect(sc0Box).not.toBeNull();
    expect(sc2Box!.height).toBeGreaterThanOrEqual(44);
    expect(sc1Box!.height).toBeGreaterThanOrEqual(44);
    expect(sc0Box!.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(sc2Box!.y - sc1Box!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(sc1Box!.y - sc0Box!.y)).toBeLessThanOrEqual(2);

    const selfNavBox = await mobileBar.boundingBox();
    const selfNextBox = await btnNext(page).boundingBox();
    const selfRefBox = await qRefAnswer(page).boundingBox();
    expect(selfNavBox).not.toBeNull();
    expect(selfNextBox).not.toBeNull();
    expect(selfRefBox).not.toBeNull();
    expect(selfNavBox!.y + selfNavBox!.height).toBeLessThanOrEqual(selfRefBox!.y);
    expect(boxesOverlap(selfNavBox!, selfRefBox!)).toBe(false);
    expect(selfNextBox!.y).toBeGreaterThanOrEqual(0);
    expect(selfNextBox!.y + selfNextBox!.height).toBeLessThanOrEqual(844);
    await assertFullLayoutAudit(page);

    await page.getByTestId('short-mode-ai').click();
    const textarea = page.getByTestId('short-ai-textarea');
    await expect(textarea).toBeVisible();
    const fontSizePx = await textarea.evaluate((el) =>
      parseFloat(window.getComputedStyle(el).fontSize),
    );
    expect(fontSizePx).toBeGreaterThanOrEqual(16);

    const preCostHintBox = await page.getByTestId('short-ai-cost-hint').boundingBox();
    expect(preCostHintBox).not.toBeNull();
    expect(preCostHintBox!.height).toBeLessThan(80);

    await expect(mobileSubmit).toBeVisible();
    await expect(mobileSubmit).toBeDisabled();
    await textarea.fill('阐述核心结构约束与边界条件验证方法。');
    await expect(mobileSubmit).toBeEnabled();
    await assertFullLayoutAudit(page);

    // Missing API key banner mobile layout audit
    await page.evaluate((key: string) => {
      localStorage.removeItem(key);
    }, API_CONFIG_STORAGE_KEY);
    await mobileSubmit.click();
    await expect(page.getByTestId('short-ai-missing-key')).toBeVisible();
    await assertFullLayoutAudit(page);

    // Restore API key and verify 429 API error banner mobile layout audit
    await page.evaluate(
      ([key, val]) => {
        localStorage.setItem(key, val);
      },
      [API_CONFIG_STORAGE_KEY, JSON.stringify(buildDefaultApiConfig())] as const,
    );
    mock.setHandler(async (_ctx, route) => {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'rate limit exceeded' } }),
      });
      return true;
    });
    healthTrap.expectHttpError(/chat\/completions/, 429);
    await mobileSubmit.click();
    await expect(page.getByTestId('short-ai-error')).toBeVisible();
    await assertFullLayoutAudit(page);

    // Successful AI grading: compact cost hint (<80px) & ordering
    mock.setHandler(gradeSuccessHandler);
    await mobileSubmit.click();
    const aiResult = page.getByTestId('short-ai-result');
    await expect(aiResult).toBeVisible();
    await expect(qRefAnswer(page)).toBeVisible();

    const aiNavBox = await mobileBar.boundingBox();
    const aiNextBox = await btnNext(page).boundingBox();
    const aiResultBox = await aiResult.boundingBox();
    const aiCostHintBox = await page.getByTestId('short-ai-cost-hint').boundingBox();
    const aiRefBox = await qRefAnswer(page).boundingBox();
    expect(aiNavBox).not.toBeNull();
    expect(aiNextBox).not.toBeNull();
    expect(aiResultBox).not.toBeNull();
    expect(aiCostHintBox).not.toBeNull();
    expect(aiRefBox).not.toBeNull();
    expect(aiCostHintBox!.height).toBeLessThan(80);
    expect(aiNavBox!.y + aiNavBox!.height).toBeLessThanOrEqual(aiResultBox!.y);
    expect(aiResultBox!.y + aiResultBox!.height).toBeLessThanOrEqual(aiCostHintBox!.y);
    expect(aiCostHintBox!.y + aiCostHintBox!.height).toBeLessThan(aiRefBox!.y);
    expect(boxesOverlap(aiNavBox!, aiResultBox!)).toBe(false);
    expect(boxesOverlap(aiNavBox!, aiRefBox!)).toBe(false);
    expect(aiNextBox!.y).toBeGreaterThanOrEqual(0);
    expect(aiNextBox!.y + aiNextBox!.height).toBeLessThanOrEqual(844);

    await assertFullLayoutAudit(page);

    // Analysis mode on narrow 360x740 mobile: 3-col selfcheck & AI grading layout audit
    await page.getByTestId('quiz-exit').click();
    await selectQuizFilters(page, { count: 10 });
    await modeCard(page, 'analysis').click();
    await page.setViewportSize({ width: 360, height: 740 });
    await page.getByTestId('short-mode-self').click();
    await stabilizeSessionViewport(page);

    await btnRevealAnswer(page).click();
    await expect(qRefAnswer(page)).toBeVisible();
    const nSc2 = await page.getByTestId('selfcheck-2').boundingBox();
    const nSc1 = await page.getByTestId('selfcheck-1').boundingBox();
    const nSc0 = await page.getByTestId('selfcheck-0').boundingBox();
    expect(nSc2).not.toBeNull();
    expect(nSc1).not.toBeNull();
    expect(nSc0).not.toBeNull();
    expect(nSc2!.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(nSc2!.y - nSc1!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(nSc1!.y - nSc0!.y)).toBeLessThanOrEqual(2);
    await assertFullLayoutAudit(page);

    await page.getByTestId('short-mode-ai').click();
    await page.getByTestId('short-ai-textarea').fill('分析边界条件并提出改进验证方案。');
    await mobileSubmit.click();
    await expect(aiResult).toBeVisible();
    const narrowCostHintBox = await page.getByTestId('short-ai-cost-hint').boundingBox();
    expect(narrowCostHintBox).not.toBeNull();
    expect(narrowCostHintBox!.height).toBeLessThan(80);
    await assertFullLayoutAudit(page);

    await page.setViewportSize({ width: 390, height: 844 });
    // Early finish is cleanly housed inside the Answer Sheet footer
    await page.getByTestId('btn-toggle-sheet').click();
    await expect(page.getByTestId('answer-sheet')).toBeVisible();
    await page.getByTestId('answer-sheet').getByTestId('btn-finish').click();
    await expect(page.getByTestId('result-score')).toBeVisible();
  });
});
