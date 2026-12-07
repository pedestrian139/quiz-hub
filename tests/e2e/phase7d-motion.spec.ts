import { assertNoHorizontalOverflow } from './helpers/audit';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import { answerSheet, btnNext, btnPrev, btnToggleSheet, modeCard, quizOption, sheetItem, switchThemeMode } from './helpers/selectors';
import { getCorrectChoiceFor, makeEmptyStore } from './helpers/storage';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true },
] as const;

for (const vp of VIEWPORTS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${vp.name} (${vp.width}x${vp.height}) · ${theme} · Phase 7D question switch, feedback & liquid-glass sheet`, async ({
      page,
    }) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.setViewportSize({ width: vp.width, height: vp.height });
      await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/quiz' });
      await switchThemeMode(page, theme);

      await modeCard(page, 'choice').click();
      await expect(page.getByTestId('q-stem')).toBeVisible();
      await assertNoHorizontalOverflow(page, 0);

      // Zero Mac command glyph anywhere & mobile must hide keyboard shortcut hints
      const hasMacGlyph = await page.evaluate(() => document.body.innerText.includes('\u2318'));
      expect(hasMacGlyph).toBe(false);
      if (vp.mobile) {
        await expect(page.locator('.shortcut-hint')).toBeHidden();
      }

      // Module 1A: rapid consecutive mid-flight switch interruption
      await btnNext(page).click();
      await btnNext(page).click();
      await btnNext(page).click();
      await expect(page.getByTestId('quiz-progress-text')).toContainText('4 /');
      await expect(page.getByTestId('q-stem')).toHaveCount(1);

      await btnPrev(page).click();
      await btnPrev(page).click();
      await btnPrev(page).click();
      await expect(page.getByTestId('quiz-progress-text')).toContainText('1 /');

      // Module 1B: wrong answer micro-shake + auto-highlight correct + smooth explanation expand
      const q1Stem = await page.getByTestId('q-stem').innerText();
      const q1 = FIXTURE_BANK.questions.find((item) => q1Stem.includes(item.stem.slice(0, 10)));
      const q1Correct = q1 ? (getCorrectChoiceFor(q1) as number) : 0;
      const q1Wrong = (q1Correct + 1) % 4;

      await quizOption(page, q1Wrong).click();
      await expect(quizOption(page, q1Wrong)).toHaveClass(/is-wrong/);
      await expect(quizOption(page, q1Correct)).toHaveClass(/is-correct/);
      await expect(page.getByTestId('quiz-feedback')).toBeVisible();

      // Advance to Q2 & answer correctly (emerald + animated checkmark SVG)
      await btnNext(page).click();
      await expect(page.getByTestId('quiz-progress-text')).toContainText('2 /');
      const q2Stem = await page.getByTestId('q-stem').innerText();
      const q2 = FIXTURE_BANK.questions.find((item) => q2Stem.includes(item.stem.slice(0, 10)));
      const q2Correct = q2 ? (getCorrectChoiceFor(q2) as number) : 0;

      await quizOption(page, q2Correct).click();
      await expect(quizOption(page, q2Correct)).toHaveClass(/is-correct/);
      await expect(quizOption(page, q2Correct).locator('.phase7d-check-svg')).toBeVisible();

      // Module 2: Liquid Glass Answer Sheet Drawer (3-layer isolation, tabular-nums, jump & close)
      await btnToggleSheet(page).click();
      const sheet = answerSheet(page);
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('.qsheet-lg-clip')).toHaveCSS('isolation', 'isolate');
      await expect(sheet.locator('.qsheet-lg-glass')).not.toHaveCSS('backdrop-filter', 'none');
      await expect(sheetItem(page, 0)).toHaveCSS('font-variant-numeric', 'tabular-nums');
      await expect(sheetItem(page, 0)).toHaveAttribute('data-status', 'wrong');
      await expect(sheetItem(page, 1)).toHaveAttribute('data-status', 'correct');
      await assertNoHorizontalOverflow(page, 0);

      if (vp.mobile) {
        await expect(sheet.locator('.qsheet-kbd')).toBeHidden();
      }

      // Click cell 3 (index 2) -> smooth close + jump to Q3
      await sheetItem(page, 2).click();
      await expect(sheet).toBeHidden();
      await expect(page.getByTestId('quiz-progress-text')).toContainText('3 /');
      await assertNoHorizontalOverflow(page, 0);

      expect(pageErrors).toEqual([]);
    });
  }
}
