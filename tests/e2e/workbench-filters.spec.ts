import { assertNoHorizontalOverflow } from './helpers/audit.ts';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank.ts';
import { expect, test } from './helpers/fixtures.ts';
import { gotoRoute, switchThemeMode } from './helpers/selectors.ts';
import { makeEmptyStore } from './helpers/storage.ts';

const bank = {
  ...FIXTURE_BANK,
  chapters: FIXTURE_BANK.chapters.slice(0, 2),
  questions: [1, 2].map((chapter) => {
    const question = FIXTURE_BANK.questions.find((q) => q.chapter === chapter)!;
    return { ...question, source: { ...question.source, origin: chapter === 1 ? 'comprehensive_bank' as const : 'video_popup' as const } };
  }),
};

for (const mode of ['light', 'dark'] as const) {
  test(`${mode} filters form a compact workbench, update matches, and recover from zero results`, async ({ page }, testInfo) => {
    await seedFixtureBank(page, bank, makeEmptyStore(), { targetHashRoute: '#/quiz' });
    await switchThemeMode(page, mode);
    const filters = page.getByTestId('workbench-filters');
    const overall = page.getByTestId('mode-all');
    await expect(filters).toContainText('匹配 2 题');
    expect((await filters.boundingBox())!.y).toBeLessThan((await overall.boundingBox())!.y);
    if (testInfo.project.name === 'mobile') {
      expect((await overall.boundingBox())!.y).toBeLessThan(844);
      const rows = await filters.locator('.workbench-trigger').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
      expect(new Set(rows).size).toBe(2);
    }
    await expect(page.locator('main select')).toHaveCount(0);
    await expect(page.getByText('出题设置', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('progress-menu-trigger')).toHaveCount(0);
    for (const id of ['bank-switcher', 'filter-origin', 'filter-count', 'filter-order']) {
      const trigger = page.getByTestId(id);
      await expect(trigger).toHaveAttribute('role', 'combobox');
      await trigger.click();
      await expect(page.getByRole('listbox')).toBeVisible();
      await expect(page.getByRole('option', { selected: true })).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await page.keyboard.press('Escape');
    }

    const chapters = page.getByTestId('chapter-filter-trigger');
    await chapters.click();
    const panel = page.getByTestId('chapter-filter-panel');
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    if (testInfo.project.name === 'mobile') {
      await expect.poll(async () => Math.round((await panel.boundingBox())!.y + (await panel.boundingBox())!.height)).toBe(844);
    } else {
      expect(box.y).toBeGreaterThan((await chapters.boundingBox())!.y);
    }
    await page.getByTestId('chapter-chip-2').click();
    await expect(filters).toContainText('匹配 1 题');
    await expect(overall.locator('.mode-card__count')).toHaveText('1 题');
    if (testInfo.project.name === 'mobile') {
      await panel.getByRole('button', { name: '完成 · 匹配 1 题' }).click();
    } else {
      await page.keyboard.press('Escape');
    }
    await expect(chapters).toHaveAttribute('aria-expanded', 'false');

    await page.getByTestId('filter-origin').click();
    await page.getByTestId('filter-origin-option-video_popup').click();
    await expect(filters).toContainText('匹配 0 题');
    for (const id of ['all', 'choice', 'multi', 'tf', 'short', 'analysis']) {
      await expect(page.getByTestId(`mode-${id}`)).toBeDisabled();
    }
    await expect(page.getByText('当前筛选范围暂无匹配题目')).toBeVisible();
    await page.getByRole('button', { name: '重置筛选' }).click();
    await expect(overall).toBeEnabled();
    await expect(filters).toContainText('匹配 2 题');
    await assertNoHorizontalOverflow(page);
  });
}

test('neutral zero counts remain accessible links to wrong questions and favorites', async ({ page }) => {
  await gotoRoute(page, '#/quiz');
  for (const [id, route] of [['stat-wrong', '#/wrong'], ['stat-fav', '#/fav']]) {
    const card = page.getByTestId(id);
    await expect(card).toHaveAttribute('data-empty', 'true');
    await expect(card.locator('.stat-card__arrow')).toBeVisible();
    const neutral = await card.locator('strong').evaluate((element) => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--apple-text-quaternary)';
      element.append(probe);
      const same = getComputedStyle(probe).color === getComputedStyle(element).color;
      probe.remove();
      return same;
    });
    expect(neutral).toBe(true);
    await card.click();
    expect(new URL(page.url()).hash).toBe(route);
    await gotoRoute(page, '#/quiz');
  }
  await expect(page.getByTestId('stat-done').locator('svg')).toHaveCount(0);
  await expect(page.getByTestId('stat-acc').locator('svg')).toHaveCount(0);
});
