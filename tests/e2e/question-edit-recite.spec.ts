import { assertFullLayoutAudit, assertNoHorizontalOverflow } from './helpers/audit';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import {
  btnNext,
  btnPrev,
  gotoRoute,
  isMobileViewport,
  selectQuizFilters,
  switchThemeMode,
} from './helpers/selectors';
import { getWrongChoiceFor, makeEmptyStore } from './helpers/storage';

function makeOrderedSampleBank() {
  const sampleQuestions = [
    FIXTURE_BANK.questions.find((q) => q.chapter === 1 && q.type === 'choice')!,
    FIXTURE_BANK.questions.find((q) => q.chapter === 2 && q.type === 'tf')!,
    FIXTURE_BANK.questions.find((q) => q.chapter === 3 && q.type === 'multi')!,
    FIXTURE_BANK.questions.find((q) => q.chapter === 4 && q.type === 'short')!,
  ];
  return {
    ...FIXTURE_BANK,
    meta: { ...FIXTURE_BANK.meta, title: '背题与纠错验证题库' },
    chapters: FIXTURE_BANK.chapters.slice(0, 4),
    questions: sampleQuestions,
  };
}

test.describe('Phase 6C-2: Single-Question Quick Edit & Recite Mode', () => {
  test('recite mode highlights answers, expands explanations, flips via keyboard without recording stats, and aligns desktop/mobile layouts', async ({
    page,
  }) => {
    const mobile = isMobileViewport(page);
    const smallBank = makeOrderedSampleBank();
    const [qChoice, qTf, qMulti] = smallBank.questions;

    await seedFixtureBank(page, smallBank, makeEmptyStore(), { targetHashRoute: '#/quiz' });

    // Workbench card respects filters: disables at 0 questions and recovers on reset
    await page.getByTestId('filter-origin').click();
    await page.getByTestId('filter-origin-option-video_popup').click();
    await expect(page.getByTestId('mode-recite')).toBeDisabled();
    await page.getByRole('button', { name: '重置筛选' }).click();
    await expect(page.getByTestId('mode-recite')).toBeEnabled();

    await selectQuizFilters(page, { order: 'seq' });
    await page.getByTestId('mode-recite').click();

    // Q1 (choice): segmented toggle active, correct option highlighted & disabled, feedback open by default
    await expect(page.getByTestId('quiz-mode-title')).toHaveText('背题模式');
    const toggleGroup = page.getByTestId('recite-mode-toggle');
    await expect(toggleGroup).toBeVisible();
    await expect(toggleGroup.getByTestId('mode-toggle-recite')).toHaveAttribute('aria-pressed', 'true');
    await expect(toggleGroup.getByTestId('mode-toggle-practice')).toHaveAttribute('aria-pressed', 'false');

    const correctChoiceIdx = qChoice!.answer as number;
    const wrongChoiceIdx = getWrongChoiceFor(qChoice!) as number;
    await expect(page.getByTestId(`quiz-option-${correctChoiceIdx}`)).toHaveClass(/is-correct/);
    await expect(page.getByTestId(`quiz-option-${correctChoiceIdx}`)).toBeDisabled();
    await expect(page.getByTestId(`quiz-option-${wrongChoiceIdx}`)).toBeDisabled();
    await expect(page.getByTestId(`quiz-option-${wrongChoiceIdx}`)).not.toHaveClass(/is-wrong|is-correct/);

    // Keyboard shortcut '2' must be ignored in read-only recite mode
    await page.keyboard.press('2');
    await expect(page.getByTestId('btn-toggle-sheet')).toContainText('答题卡 (0/4)');

    const feedback = page.getByTestId('quiz-feedback');
    await expect(feedback).toBeVisible();
    await expect(feedback).toHaveClass(/is-recite/);
    await expect(feedback).toContainText('正确答案');
    await expect(feedback.getByTestId('btn-edit-question')).toBeVisible();
    await expect(page.getByTestId('ai-btn-explain')).toBeVisible();

    // Verify Light & Dark layout audit + mobile 2-button symmetric bar above analysis card
    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await assertFullLayoutAudit(page);
    }
    if (mobile) {
      const navBar = page.getByTestId('workspace-mobile-bar');
      await expect(navBar.locator('button')).toHaveCount(2);
      await expect(navBar.getByTestId('mobile-btn-submit')).toHaveCount(0);
      await expect(navBar.getByTestId('btn-finish')).toHaveCount(0);
      await expect(btnPrev(page)).toBeVisible();
      await expect(btnNext(page)).toBeVisible();
      const navBox = await navBar.boundingBox();
      const analysisBox = await page.locator('.answer-analysis-card').boundingBox();
      expect(navBox).not.toBeNull();
      expect(analysisBox).not.toBeNull();
      expect(navBox!.y + navBox!.height).toBeLessThanOrEqual(analysisBox!.y + 2);
    }

    // Flip to Q2 (TF) via ArrowRight
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('quiz-progress-text')).toHaveText('2 / 4');
    const correctTfId = qTf!.answer === true ? 'tf-btn-true' : 'tf-btn-false';
    const wrongTfId = qTf!.answer === true ? 'tf-btn-false' : 'tf-btn-true';
    await expect(page.getByTestId(correctTfId)).toHaveClass(/is-correct/);
    await expect(page.getByTestId(correctTfId)).toBeDisabled();
    await expect(page.getByTestId(wrongTfId)).toBeDisabled();
    await expect(page.getByTestId('quiz-feedback')).toBeVisible();

    // Blur sidebar theme toggle focus by clicking non-interactive question stem before Enter shortcut
    await page.locator('.question-stem').click();
    // Flip to Q3 (multi) via Enter
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('quiz-progress-text')).toHaveText('3 / 4');
    for (const idx of qMulti!.answer as number[]) {
      await expect(page.getByTestId(`quiz-option-${idx}`)).toHaveClass(/is-correct/);
      await expect(page.getByTestId(`quiz-option-${idx}`)).toBeDisabled();
    }
    await expect(page.getByTestId('btn-submit-multi')).toHaveCount(0);

    // Flip to Q4 (short) via ArrowRight
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('quiz-progress-text')).toHaveText('4 / 4');
    await expect(page.locator('.subjective-block')).toHaveCount(0);
    const refCard = page.getByTestId('q-ref-answer');
    await expect(refCard).toBeVisible();
    await expect(refCard).toContainText('标准参考答案');
    await expect(refCard.getByTestId('btn-edit-question')).toBeVisible();

    // Return to Q3 via ArrowLeft then exit; confirm zero stats & zero wrong-book entries
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('quiz-progress-text')).toHaveText('3 / 4');
    await page.getByTestId('quiz-exit').click();

    await expect(page.getByTestId('stat-done').locator('.stat-card__value')).toHaveText('0');
    await expect(page.getByTestId('stat-acc-value')).toHaveText('—');
    await expect(page.getByTestId('stat-wrong').locator('.stat-card__value')).toHaveText('0');
  });

  test('edits question inline with validation, live update, reload persistence, practice/recite switching, and mock exam isolation', async ({
    page,
  }) => {
    const smallBank = makeOrderedSampleBank();
    const [qChoice] = smallBank.questions;
    const wrongIdx = getWrongChoiceFor(qChoice!) as number;
    const nextCorrectIdx = 1; // B

    await seedFixtureBank(page, smallBank, makeEmptyStore(), { targetHashRoute: '#/quiz' });
    await selectQuizFilters(page, { order: 'seq' });

    // Start standard practice session
    await page.getByTestId('mode-all').click();
    await expect(page.getByTestId('recite-mode-toggle')).toBeVisible();

    // Answer Q1 wrong -> feedback opens with 编辑本题 button
    await page.getByTestId(`quiz-option-${wrongIdx}`).click();
    const feedback = page.getByTestId('quiz-feedback');
    await expect(feedback).toHaveClass(/is-wrong/);
    await expect(feedback.getByTestId('btn-edit-question')).toBeVisible();

    // Check Light & Dark modal layout cleanly (never switch theme while modal backdrop is mounted)
    await feedback.getByTestId('btn-edit-question').click();
    await expect(page.getByTestId('question-edit-modal')).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await page.getByTestId('btn-close-question-edit').click();
    await expect(page.getByTestId('question-edit-modal')).toHaveCount(0);

    await switchThemeMode(page, 'dark');
    await feedback.getByTestId('btn-edit-question').click();
    await expect(page.getByTestId('question-edit-modal')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Validation check: empty stem blocks submit and displays inline alert
    await page.getByTestId('edit-q-stem').fill('   ');
    await expect(page.getByTestId('edit-q-validation-error')).toContainText('题干不能为空');
    await expect(page.getByTestId('btn-save-question-edit')).toBeDisabled();

    // Fill corrected stem (with LaTeX), option B, correct answer radio, and explanation
    const newStem = '修正后的题干：已知 $\\alpha + \\beta = \\pi$，求 $\\sin(\\alpha)$？';
    const newOptionB = '恒等于 $\\sin(\\beta)$';
    const newExplain = '修正后的解析：使用诱导公式 $\\sin(\\pi - \\beta) = \\sin(\\beta)$。';

    await page.getByTestId('edit-q-stem').fill(newStem);
    await page.getByTestId(`edit-q-option-${nextCorrectIdx}`).fill(newOptionB);
    await page.getByTestId(`edit-q-answer-radio-${nextCorrectIdx}`).check();
    await page.getByTestId('edit-q-explanation').fill(newExplain);

    await expect(page.getByTestId('btn-save-question-edit')).toBeEnabled();
    await page.getByTestId('btn-save-question-edit').click();

    await expect(page.getByTestId('question-edit-modal')).toHaveCount(0);
    await expect(page.getByText('题目已更新')).toBeVisible();

    // Live UI reflects edit immediately without losing current progress (1/4)
    await expect(page.locator('.question-stem')).toContainText('修正后的题干');
    await expect(page.getByTestId(`quiz-option-${nextCorrectIdx}`)).toContainText('恒等于');
    await expect(page.getByTestId('quiz-feedback')).toContainText('正确答案：B');
    await expect(page.getByTestId('quiz-feedback')).toContainText('修正后的解析');
    await expect(page.getByTestId('btn-toggle-sheet')).toContainText('答题卡 (1/4)');

    // Reload browser and verify persistence inside Recite Mode + Practice/Recite segmented toggle
    await page.reload({ waitUntil: 'domcontentloaded' });
    await gotoRoute(page, '#/quiz');
    await selectQuizFilters(page, { order: 'seq' });
    await page.getByTestId('mode-recite').click();

    await expect(page.locator('.question-stem')).toContainText('修正后的题干');
    await expect(page.getByTestId(`quiz-option-${nextCorrectIdx}`)).toHaveClass(/is-correct/);
    await expect(page.getByTestId('quiz-feedback')).toContainText('修正后的解析');

    // Toggle Recite -> Practice on ungraded question hides feedback and enables picking; toggle back restores recite highlight
    await page.getByTestId('mode-toggle-practice').click();
    await expect(page.getByTestId('mode-toggle-practice')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('quiz-feedback')).toHaveCount(0);
    await expect(page.getByTestId(`quiz-option-${nextCorrectIdx}`)).toBeEnabled();

    await page.getByTestId('mode-toggle-recite').click();
    await expect(page.getByTestId('mode-toggle-recite')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId(`quiz-option-${nextCorrectIdx}`)).toHaveClass(/is-correct/);
    await expect(page.getByTestId('quiz-feedback')).toBeVisible();

    // Mock exam must stay strictly blind: no recite toggle, no analysis card, no edit button
    await page.getByTestId('quiz-exit').click();
    await page.getByTestId('mode-mock-exam').click();
    await page.getByTestId('btn-start-mock-exam').click();

    await expect(page.getByTestId('quiz-mode-title')).toHaveText('模拟考场');
    await expect(page.getByTestId('recite-mode-toggle')).toHaveCount(0);
    await expect(page.locator('.answer-analysis-card')).toHaveCount(0);
    await expect(page.getByTestId('btn-edit-question')).toHaveCount(0);
  });
});
