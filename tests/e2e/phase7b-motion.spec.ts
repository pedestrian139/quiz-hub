import { assertNoHorizontalOverflow } from './helpers/audit';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import { isMobileViewport, switchThemeMode } from './helpers/selectors';
import { makeEmptyStore } from './helpers/storage';

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} · Phase 7B Spotlight search, Ctrl K desktop/hidden mobile shortcut & StackedToast`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const seededStore = {
      ...makeEmptyStore(),
      records: {
        [FIXTURE_BANK.questions[0]!.id]: { ok: 1 as const, choice: 0, ts: Date.now() },
      },
    };
    await seedFixtureBank(page, FIXTURE_BANK, seededStore, { targetHashRoute: '#/quiz' });
    await switchThemeMode(page, theme);
    await assertNoHorizontalOverflow(page, 0);

    // 1. Search trigger shortcut check: desktop shows "Ctrl K" (no Mac command glyph), mobile hides kbd
    const searchTrigger = page.getByTestId('global-search-trigger');
    await expect(searchTrigger).toBeVisible();
    const kbd = searchTrigger.locator('kbd');
    if (isMobileViewport(page)) {
      await expect(kbd).toHaveCount(0);
    } else {
      await expect(kbd).toHaveText('Ctrl K');
      await expect(searchTrigger).not.toContainText('⌘');
    }

    // 2. Open Spotlight modal & verify 3-layer liquid glass + zero native blue outline + live search
    await searchTrigger.click();
    const dialog = page.locator('#spotlight-search');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.p7b-lg-shell .p7b-lg-clip .p7b-lg-glass')).toHaveCount(1);

    const searchInput = dialog.locator('input[type="search"]');
    await expect(searchInput).toBeFocused();
    await expect(searchInput).toHaveCSS('outline-style', 'none');

    // Empty state quick-search chip fills input and filters results cleanly
    const firstChip = dialog.locator('.spotlight__chip').first();
    await expect(firstChip).toBeVisible();
    await firstChip.click();
    await expect(dialog.getByTestId('spotlight-results-count')).toBeVisible();
    await assertNoHorizontalOverflow(page, 0);

    // Clear and search specific stem keyword
    const clearBtn = dialog.getByRole('button', { name: '清空搜索' });
    if (await clearBtn.isVisible()) {
      await clearBtn.click();
    }
    const sampleStemWord = FIXTURE_BANK.questions[0]!.stem.slice(0, 4);
    await searchInput.fill(sampleStemWord);
    await expect(dialog.locator('.spotlight__result').first()).toBeVisible();
    await expect(dialog.locator('.spotlight__stem mark').first()).toBeVisible();
    await assertNoHorizontalOverflow(page, 0);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // 3. Trigger StackedToast via Clear Progress flow & verify 3-layer glass + dismiss
    await page.getByTestId('right-sidebar-toggle').click();
    await page.getByTestId('btn-reset-store').click();
    await page.getByTestId('confirm-clear-progress').click();

    const toastDeck = page.getByTestId('stacked-toast-deck');
    await expect(toastDeck).toBeVisible();
    const toastItem = toastDeck.getByTestId('stacked-toast-item').first();
    await expect(toastItem).toContainText('已清空当前题库记录');
    await expect(toastItem.locator('.p7b-lg-clip .p7b-lg-glass')).toHaveCount(1);
    await assertNoHorizontalOverflow(page, 0);

    await toastItem.getByTestId('stacked-toast-close').click();
    await expect(toastDeck).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
}
