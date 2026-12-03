import { assertFullLayoutAudit, assertNoHorizontalOverflow } from './helpers/audit';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import {
  btnNext,
  btnPrev,
  gotoRoute,
  isMobileViewport,
  openQuizImportWorkbench,
  selectQuizFilters,
  switchThemeMode,
} from './helpers/selectors';
import { getWrongChoiceFor, makeEmptyStore } from './helpers/storage';

test.describe('Phase 6C-1: Mock Exam Mode & Import Hint', () => {
  test('MaterialImportPanel displays concise extract/generate mode hint in light and dark modes', async ({
    page,
  }) => {
    await gotoRoute(page, '#/');

    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await openQuizImportWorkbench(page);
      await page.getByTestId('bank-import-file-input').setInputFiles({
        name: 'hint-check.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('# 讲义\n知识点正文', 'utf-8'),
      });

      const hint = page.getByTestId('material-mode-hint');
      await expect(hint).toBeVisible();
      await expect(hint).toHaveText(
        '资料含现成题目选「提取原题」，纯讲义 / PPT / 笔记选「按讲义出题」。',
      );
      await expect(page.getByText('提取原题', { exact: true })).toBeVisible();
      await expect(page.getByText('按讲义出题', { exact: true })).toBeVisible();
      await assertNoHorizontalOverflow(page);

      await page.getByTestId('btn-close-quiz-import').click();
      await expect(page.getByTestId('quiz-import-dialog')).toHaveCount(0);
    }
  });

  test('runs blind mock exam lifecycle: config, countdown, flag uncertain, mobile 2-btn bar, confirm dialog, chapter report & wrong-book loop', async ({
    page,
  }) => {
    const mobile = isMobileViewport(page);
    const examQuestions = [
      FIXTURE_BANK.questions.find((q) => q.chapter === 1 && q.type === 'choice')!,
      FIXTURE_BANK.questions.find((q) => q.chapter === 2 && q.type === 'tf')!,
      FIXTURE_BANK.questions.find((q) => q.chapter === 3 && q.type === 'multi')!,
      FIXTURE_BANK.questions.find((q) => q.chapter === 4 && q.type === 'short')!,
    ];
    const smallBank = {
      ...FIXTURE_BANK,
      meta: { ...FIXTURE_BANK.meta, title: '模考闭环验证题库' },
      chapters: FIXTURE_BANK.chapters.slice(0, 4),
      questions: examQuestions,
    };

    await seedFixtureBank(page, smallBank, makeEmptyStore(), { targetHashRoute: '#/quiz' });

    // Filter to 0 questions -> mode-mock-exam must disable
    await page.getByTestId('filter-origin').click();
    await page.getByTestId('filter-origin-option-video_popup').click();
    await expect(page.getByTestId('mode-mock-exam')).toBeDisabled();
    await page.getByRole('button', { name: '重置筛选' }).click();
    await expect(page.getByTestId('mode-mock-exam')).toBeEnabled();

    // Use deterministic sequential order so Q1..Q4 match [choice, tf, multi, short]
    await selectQuizFilters(page, { order: 'seq' });

    // Open Mock Exam config modal
    await page.getByTestId('mode-mock-exam').click();
    const configModal = page.getByTestId('mock-exam-config-modal');
    await expect(configModal).toBeVisible();
    await expect(configModal.getByTestId('mock-duration-60')).toHaveAttribute('aria-pressed', 'true');
    await expect(configModal.getByTestId('mock-limit-0')).toHaveAttribute('aria-pressed', 'true');
    await configModal.getByTestId('mock-duration-30').click();
    await expect(configModal.getByTestId('mock-duration-custom')).toHaveValue('30');
    await configModal.getByTestId('mock-duration-custom').fill('45');
    await assertFullLayoutAudit(page);
    await configModal.getByTestId('btn-start-mock-exam').click();

    // Active Mock Exam blind session
    await expect(page.getByTestId('quiz-mode-title')).toHaveText('模拟考场');
    await expect(page.getByTestId('quiz-timer')).toHaveText(/^(45:00|44:5\d)$/);
    await expect(page.locator('.answer-analysis-card')).toHaveCount(0);
    await expect(page.getByTestId('ai-btn-explain')).toHaveCount(0);

    // Q1 (choice): pick WRONG answer -> shows selected only, zero grading feedback or AI button
    const q1 = examQuestions[0]!;
    const wrongChoiceIdx = getWrongChoiceFor(q1) as number;
    const pickedOpt = page.getByTestId(`quiz-option-${wrongChoiceIdx}`);
    await pickedOpt.click();
    await expect(pickedOpt).toHaveClass(/is-selected/);
    await expect(pickedOpt).not.toHaveClass(/is-wrong|is-correct/);
    await expect(page.getByTestId('quiz-feedback')).toHaveCount(0);
    await expect(page.getByTestId('ai-btn-explain')).toHaveCount(0);

    // Flag uncertain on Q1 and verify in answer sheet
    const flagBtn = page.getByTestId('btn-flag-uncertain');
    await flagBtn.click();
    await expect(flagBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(flagBtn).toContainText('已标存疑');

    await page.getByTestId('btn-toggle-sheet').click();
    const sheet = page.getByTestId('answer-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('sheet-item-0')).toHaveAttribute('data-status', 'answered');
    await expect(sheet.getByTestId('sheet-item-0')).toHaveAttribute('data-flagged', 'true');
    await expect(sheet.getByTestId('sheet-filter-flagged')).toContainText('存疑 (1)');

    // Verify mobile bottom bar retains clean symmetric 2 buttons without finish button
    const navBar = page.getByTestId('workspace-mobile-bar');
    await expect(navBar.getByTestId('btn-finish')).toHaveCount(0);
    if (mobile) {
      await expect(navBar.locator('button')).toHaveCount(2);
      await expect(btnPrev(page)).toBeVisible();
      await expect(btnNext(page)).toBeVisible();
    }

    // Light & Dark layout check inside active mock exam session
    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await assertFullLayoutAudit(page);
    }

    // Move to Q2 (TF): pick CORRECT answer -> no reveal until exam submit
    await btnNext(page).click();
    const q2 = examQuestions[1]!;
    const tfChoice = q2.answer === true ? 'tf-btn-true' : 'tf-btn-false';
    await page.getByTestId(tfChoice).click();
    await expect(page.getByTestId(tfChoice)).toHaveClass(/is-selected/);
    await expect(page.getByTestId('quiz-feedback')).toHaveCount(0);

    // Move to last question (Q4): right primary button reads "交卷"
    await btnNext(page).click();
    await btnNext(page).click();
    await expect(btnNext(page)).toContainText('交卷');
    await btnNext(page).click();

    // Unanswered (Q3, Q4) + flagged (Q1) -> custom confirm FluidModal appears
    const confirmModal = page.getByTestId('mock-submit-confirm-modal');
    await expect(confirmModal).toBeVisible();
    await expect(confirmModal.getByTestId('mock-submit-confirm-desc')).toContainText(
      '还有 2 题未作答、1 题标记存疑，确定交卷？',
    );
    await confirmModal.getByTestId('mock-submit-confirm').click();

    // Post-exam diagnostic report
    const report = page.getByTestId('mock-exam-report');
    await expect(report).toBeVisible();
    await expect(report.getByTestId('mock-report-accuracy')).toHaveText('25%');
    await expect(report.getByTestId('mock-report-ratio')).toHaveText('1 / 4');
    await expect(report.getByTestId('mock-report-meta')).toHaveText('2 / 1');

    // Chapters sorted ascending by accuracy: Ch1/Ch3/Ch4 (0%) before Ch2 (100%)
    const chapterIdsOrder = await report
      .locator('[data-testid^="mock-chapter-row-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    expect(chapterIdsOrder.at(-1)).toBe('mock-chapter-row-2');

    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await assertFullLayoutAudit(page);
    }

    // Batch add 3 wrong/unanswered questions to wrong book (deduplicated)
    const addWrongBtn = report.getByTestId('btn-mock-add-wrong-book');
    await addWrongBtn.click();
    await expect(addWrongBtn).toBeDisabled();
    await expect(addWrongBtn).toContainText('已收入错题本');

    // Review wrong questions with full explanations & AI tutor visible
    await report.getByTestId('btn-mock-review-wrong').click();
    await expect(page.getByTestId('quiz-mode-title')).toHaveText('模拟考错题解析');
    await expect(page.getByTestId('quiz-feedback')).toBeVisible();
    await expect(page.getByTestId('ai-btn-explain')).toBeVisible();
    await expect(page.getByTestId('quiz-exit')).toContainText('返回诊断报告');
    await assertFullLayoutAudit(page);

    // Return to report -> back home -> verify wrong count persisted
    await page.getByTestId('quiz-exit').click();
    await expect(page.getByTestId('mock-exam-report')).toBeVisible();
    await page.getByTestId('btn-mock-back-home').click();
    await expect(page.getByTestId('stat-wrong')).toContainText('3');
  });

  test('turns countdown warning/critical below 5 minutes and auto-submits when 00:00 reaches', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/quiz' });

    await page.getByTestId('mode-mock-exam').click();
    const configModal = page.getByTestId('mock-exam-config-modal');
    await configModal.getByTestId('mock-duration-custom').fill('5');
    await configModal.getByTestId('btn-start-mock-exam').click();

    const timer = page.locator('.session-timer--countdown');
    await expect(timer).toHaveAttribute('data-urgency', 'normal');
    await expect(page.getByTestId('quiz-timer')).toHaveText('05:00');

    // Advance 90 seconds -> 03:30 (< 5 min -> warning color)
    await page.clock.fastForward(90_000);
    await page.clock.runFor(300);
    await expect(timer).toHaveAttribute('data-urgency', 'warning');

    // Light & Dark warning color assertions without mounting animated drawer under frozen clock
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await expect(timer).toHaveCSS('color', 'rgb(180, 83, 9)');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await expect(timer).toHaveCSS('color', 'rgb(255, 159, 10)');

    // Advance to remaining <= 1 min (critical) then down to 00:00 -> auto-submit
    await page.clock.fastForward(160_000);
    await page.clock.runFor(300);
    await expect(timer).toHaveAttribute('data-urgency', 'critical');
    await expect(timer).toHaveCSS('color', 'rgb(255, 69, 58)');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await expect(timer).toHaveCSS('color', 'rgb(215, 0, 21)');

    await page.clock.fastForward(60_000);
    await page.clock.runFor(300);
    await expect(page.getByTestId('mock-exam-report')).toBeVisible();
    await expect(page.getByTestId('mock-timeout-badge')).toContainText('考试时间到，已自动交卷');
  });
});
