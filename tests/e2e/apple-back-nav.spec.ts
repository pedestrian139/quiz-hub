import { assertFullLayoutAudit } from './helpers/audit';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import {
  btnNext,
  clickNav,
  closeMobileSidebar,
  gotoRoute,
  modeCard,
  openMobileSidebar,
  quizOption,
  quizProgressText,
  switchThemeMode,
} from './helpers/selectors';
import { makeEmptyStore, makeSeededStore } from './helpers/storage';

test('backs out of wrong-book practice one page at a time and clears history when visiting the hub', async ({ page }) => {
  const question = FIXTURE_BANK.questions[0]!;
  await seedFixtureBank(page, FIXTURE_BANK, makeSeededStore({ wrongIds: [question.id] }, FIXTURE_BANK));
  const back = page.getByTestId('topnav-back-btn');
  await expect(back).toHaveCount(0);
  await clickNav(page, 'wrong');
  await expect(back).toHaveAccessibleName('返回上一页');
  await clickNav(page, 'wrong');
  await page.getByTestId('list-redo-all').click();
  await expect(quizProgressText(page)).toContainText('1 / 1');
  await back.click();
  await expect(page).toHaveURL(/#\/wrong$/);
  await expect(page.getByTestId('list-item')).toHaveCount(1);
  await back.click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(back).toHaveCount(0);

  await clickNav(page, 'wrong');
  await clickNav(page, 'notes');
  await clickNav(page, 'hub');
  await clickNav(page, 'quiz');
  await back.click();
  await expect(page).toHaveURL(/#\/$/);
});

test('restores the underlying page after Spotlight practice and distinguishes same-route quiz views', async ({ page }) => {
  const question = FIXTURE_BANK.questions[0]!;
  await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/' });
  const back = page.getByTestId('topnav-back-btn');
  const trigger = page.getByTestId('global-search-trigger');
  const dialog = page.getByRole('dialog', { name: '搜索题目', exact: true });
  await clickNav(page, 'wrong');
  await trigger.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#\/wrong$/);

  await trigger.click();
  await dialog.getByRole('searchbox').fill(question.stem);
  await dialog.getByTestId(`spotlight-result-${question.id}`).getByRole('button', { name: '刷这题' }).click();
  await expect(quizProgressText(page)).toContainText('1 / 1');
  await quizOption(page, 0).click();
  await btnNext(page).click();
  await expect(page).toHaveURL(/#\/quiz\/result$/);
  await back.click();
  await expect(page).toHaveURL(/#\/wrong$/);
  await back.click();
  await expect(back).toHaveCount(0);

  await clickNav(page, 'quiz');
  await modeCard(page, 'choice').click();
  await expect(quizProgressText(page)).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(/#\/quiz$/);
  await expect(modeCard(page, 'choice')).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(/#\/$/);
});

test('safely returns home after refreshing a secondary page', async ({ page }) => {
  await page.goto('about:blank');
  await gotoRoute(page, '#/notes');
  const origin = new URL(page.url()).origin;
  await page.reload();
  await page.getByTestId('topnav-back-btn').click();
  await expect(page).toHaveURL(/#\/$/);
  expect(new URL(page.url()).origin).toBe(origin);
  await expect(page.getByTestId('topnav-back-btn')).toHaveCount(0);
});

test('aligns all secondary header controls in one row in light and dark modes', async ({ page }, testInfo) => {
  const back = page.getByTestId('topnav-back-btn');
  await gotoRoute(page, '#/');
  for (const theme of ['light', 'dark'] as const) {
    await switchThemeMode(page, theme);
    await clickNav(page, 'notes');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const layout = await page.locator('.site-header__inner').evaluate((header) => {
      const controls = [...header.querySelectorAll('button, .site-nav__link')];
      const boxes = controls.map((el) => el.getBoundingClientRect());
      const centers = boxes.map((box) => box.top + box.height / 2);
      return {
        aligned: Math.max(...centers) - Math.min(...centers) < 4,
        contained: boxes.every((box) => box.left >= 0 && box.right <= window.innerWidth),
      };
    });
    expect(layout).toEqual({ aligned: true, contained: true });
    if (testInfo.project.name === 'mobile') {
      await expect(page.locator('.site-header .brand')).toHaveCount(0);
      await openMobileSidebar(page);
      await expect(page.getByTestId('right-sidebar')).toBeVisible();
      await closeMobileSidebar(page);
    } else {
      await expect(page.locator('.site-header .brand')).toBeVisible();
    }
    await assertFullLayoutAudit(page);
    await back.click();
    await expect(back).toHaveCount(0);
  }
});
