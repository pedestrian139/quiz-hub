import { expect, test } from './helpers/fixtures';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { clickNav, gotoRoute, openApiSettingsModal, openMobileSidebar, selectQuizFilters } from './helpers/selectors';
import { makeEmptyStore } from './helpers/storage';

test('keeps roots minimal and restores the view after a secondary task', async ({ page }, testInfo) => {
  await gotoRoute(page, '#/');
  const header = page.locator('.topnav-shell');
  const back = header.getByTestId('topnav-back-btn');
  await expect(header).toBeVisible();
  await expect(page.locator('.qi-bar, .auth-bar')).toHaveCount(0);
  if (testInfo.project.name === 'desktop') {
    await expect(header.getByRole('navigation').getByRole('link')).toHaveText(['复习中心', '刷题', '知识点手册']);
    const quick = header.getByTestId('quick-theme-toggle');
    const before = await page.locator('html').getAttribute('data-theme');
    await quick.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', before === 'dark' ? 'light' : 'dark');
  } else {
    await expect(header.getByRole('button')).toHaveCount(2);
  }
  for (const pageId of ['hub', 'notes', 'quiz'] as const) {
    await clickNav(page, pageId);
    await expect(back).toHaveCount(0);
  }
  await page.getByTestId('mode-choice').click();
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.getByTestId('mode-choice')).toBeVisible();
  await expect(back).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(testInfo.project.name === 'mobile' ? 390 : 1440);
});

test('uses the avatar drawer for theme and all bank progress actions', async ({ page }) => {
  await gotoRoute(page, '#/quiz');
  await openMobileSidebar(page);
  const drawer = page.getByTestId('right-sidebar');
  await expect(drawer.getByTestId('sidebar-bank-progress')).toContainText('已练 0 / 3 题');
  await expect(page.getByTestId('theme-toggle')).toHaveCount(1);
  await drawer.getByTestId('theme-option-dark').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(drawer).toBeVisible();
  const download = page.waitForEvent('download');
  await drawer.getByTestId('btn-export-json').click();
  expect((await download).suggestedFilename()).toBe('quizhub-backup.json');
  const input = drawer.getByTestId('input-import-file');
  await drawer.getByTestId('btn-import-json').click({ noWaitAfter: true });
  await input.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('oops') });
  await expect(drawer.getByRole('alert')).toContainText('导入失败');
  await input.setInputFiles({
    name: 'progress.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...makeEmptyStore(), records: { 'qh-guide-choice-01': { ok: 1, choice: 0, ts: 1 } } })),
  });
  await expect(drawer.getByTestId('sidebar-bank-progress')).toContainText('已练 1 / 3 题');
  let nativeDialogs = 0;
  page.on('dialog', async (dialog) => { nativeDialogs += 1; await dialog.dismiss(); });
  await drawer.getByTestId('btn-reset-store').click();
  const confirm = page.getByRole('alertdialog', { name: '清空当前题库记录？' });
  await expect(confirm).toContainText('QuizHub 使用引导示例题库');
  await expect(confirm.getByRole('button', { name: '取消' })).toBeFocused();
  await confirm.getByTestId('confirm-clear-progress').click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByTestId('stat-done')).toContainText('0');
  expect(nativeDialogs).toBe(0);
});

test('swipes the mobile drawer with a snap-back threshold and removes the scrim', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile');
  await gotoRoute(page, '#/');
  await openMobileSidebar(page);
  const drawer = page.getByTestId('right-sidebar');
  const initialX = 390 - 320;
  await expect.poll(async () => Math.round((await drawer.boundingBox())!.x)).toBe(initialX);
  const touch = await page.context().newCDPSession(page);
  async function drag(offset: number, slow = false) {
    const title = await drawer.locator('.right-sidebar__title').boundingBox();
    const x = title!.x + 12;
    const y = title!.y + 8;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 10; step += 1) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + offset * step / 10, y }] });
      if (slow) await page.waitForTimeout(30);
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await drag(30, true);
  await expect.poll(async () => Math.round((await drawer.boundingBox())!.x)).toBe(initialX);
  await drag(112);
  await expect(drawer).toHaveCount(0);
  await expect(page.getByTestId('right-sidebar-backdrop')).toHaveCount(0);
  await touch.detach();
});

test('cleans up overlays and accepts rapid quiz keys with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/quiz' });
  const search = page.getByTestId('global-search-trigger');
  await search.click();
  const spotlight = page.locator('#spotlight-search');
  await expect(spotlight.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(spotlight).toHaveCount(0);
  await expect(search).toBeFocused();
  await openApiSettingsModal(page);
  await expect(page.getByTestId('api-settings-modal')).toBeVisible();
  await page.getByTestId('api-settings-backdrop').click({ position: { x: 2, y: 2 } });
  await expect(page.getByTestId('api-settings-backdrop')).toHaveCount(0);
  await selectQuizFilters(page, { count: 10, order: 'seq' });
  await page.getByTestId('mode-choice').click();
  await expect(page.getByTestId('quiz-progress-text')).toContainText('1 / 10');
  await page.evaluate(() => {
    for (let i = 0; i < 5; i += 1) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    for (let i = 0; i < 2; i += 1) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  });
  await expect(page.getByTestId('quiz-progress-text')).toContainText('4 / 10');
  await page.keyboard.press('1');
  const response = page.getByTestId('quiz-feedback');
  await expect(response).toBeVisible();
  const navigation = page.getByTestId('workspace-mobile-bar');
  expect((await navigation.boundingBox())!.y).toBeLessThan((await response.boundingBox())!.y);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('quiz-progress-text')).toContainText('5 / 10');
});
