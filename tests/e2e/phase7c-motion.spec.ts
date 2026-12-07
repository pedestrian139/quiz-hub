import { assertNoHorizontalOverflow } from './helpers/audit';
import { BUILTIN_GUIDE_BANK_ID, FIXTURE_BANK, FIXTURE_BANK_ID, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import { installMockLlm, seedGuestApiConfig } from './helpers/mockLlm';
import { btnNext, modeCard, quizOption, switchThemeMode } from './helpers/selectors';
import { getCorrectChoiceFor, makeEmptyStore } from './helpers/storage';

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} · Phase 7C activity rings, rolling numbers, AI reasoning collapse & mock countdown`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await seedGuestApiConfig(page);
    await installMockLlm(page, {
      chunkDelayMs: 55,
      explainContent: [
        '<think>',
        '第一步：定位题干核心概念与限定条件。',
        '第二步：排除常见干扰陷阱并验证答案唯一性。',
        '</think>',
        '',
        '### 【核心考点】',
        '合成层动效优先驱动 transform 与 opacity。',
      ].join('\n'),
    });

    const seededStore = {
      ...makeEmptyStore(),
      records: {
        [FIXTURE_BANK.questions[0]!.id]: { ok: 1 as const, choice: 0, ts: Date.now() },
      },
    };
    await seedFixtureBank(page, FIXTURE_BANK, seededStore, { targetHashRoute: '#/quiz' });
    await switchThemeMode(page, theme);

    // Module 2: Concentric Activity Rings & Rolling Numbers on Workbench
    const rings = page.getByTestId('activity-rings');
    await expect(rings).toBeVisible();
    await expect(rings.locator('.activity-rings__arc')).toHaveCount(3);
    await expect(page.getByTestId('activity-rings-composite')).toHaveText(/^\d+%$/);
    await expect(page.getByTestId('stat-done').locator('.stat-card__value')).toHaveText('1');
    await expect(page.getByTestId('stat-acc-value')).toHaveText('100%');
    await assertNoHorizontalOverflow(page, 0);

    // Switch bank to confirm rings & rolling numbers update smoothly, then switch back
    await page.getByTestId('bank-switcher').click();
    await page.getByTestId(`bank-switcher-option-${BUILTIN_GUIDE_BANK_ID}`).click();
    await expect(page.getByTestId('stat-done').locator('.stat-card__value')).toHaveText('0');
    await expect(page.getByTestId('stat-acc-value')).toHaveText('—');
    await assertNoHorizontalOverflow(page, 0);

    await page.getByTestId('bank-switcher').click();
    await page.getByTestId(`bank-switcher-option-${FIXTURE_BANK_ID}`).click();
    await expect(page.getByTestId('stat-done').locator('.stat-card__value')).toHaveText('1');
    await expect(page.getByTestId('stat-acc-value')).toHaveText('100%');

    // Module 1: AI Reasoning Seamless Collapse in QuizSession
    await modeCard(page, 'choice').click();
    const firstStem = await page.getByTestId('q-stem').innerText();
    const firstQ = FIXTURE_BANK.questions.find((item) => firstStem.includes(item.stem.slice(0, 8)));
    const choiceIdx = firstQ ? (getCorrectChoiceFor(firstQ) as number) : 0;
    await quizOption(page, choiceIdx).click();

    await expect(page.getByTestId('session-live-score')).toBeVisible();
    await expect(page.getByTestId('session-live-score')).toContainText('100%');

    await page.getByTestId('ai-btn-explain').click();
    const explainCard = page.getByTestId('ai-explain-card');
    await expect(explainCard).toBeVisible();
    await expect(explainCard).toContainText('合成层动效优先驱动 transform 与 opacity');

    const reasoningToggle = page.getByTestId('reasoning-toggle');
    await expect(reasoningToggle).toBeVisible();
    await expect(reasoningToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('reasoning-done-label')).toContainText('已完成深度思考');

    // Expand & rapid mid-flight toggle
    await reasoningToggle.click();
    await expect(reasoningToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('reasoning-trace')).toContainText('第一步：定位题干核心概念与限定条件');

    await reasoningToggle.click();
    await reasoningToggle.click();
    await reasoningToggle.click();
    await expect(reasoningToggle).toHaveAttribute('aria-expanded', 'false');
    await assertNoHorizontalOverflow(page, 0);

    // Module 3: Mock Exam live countdown & report rolling numbers
    await page.getByTestId('quiz-exit').click();
    await page.getByTestId('mode-mock-exam').click();
    await page.getByTestId('mock-duration-30').click();
    await page.getByTestId('btn-start-mock-exam').click();

    const timer = page.getByTestId('quiz-timer');
    await expect(timer).toHaveText(/^(30:00|29:5\d)$/);
    await expect(timer).toHaveCSS('font-variant-numeric', 'tabular-nums');
    await assertNoHorizontalOverflow(page, 0);

    await btnNext(page).click();
    await expect(page.getByTestId('quiz-progress-text')).toContainText('2 /');
    expect(pageErrors).toEqual([]);
  });
}
