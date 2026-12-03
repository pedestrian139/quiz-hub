import { assertNoHorizontalOverflow } from './helpers/audit';
import { expect, test } from './helpers/fixtures';
import { BUILTIN_GUIDE_BANK_ID, FIXTURE_BANK, FIXTURE_BANK_ID, seedFixtureBank } from './helpers/fixtureBank';
import { clickNav, closeMobileSidebar, gotoRoute, openMobileSidebar, switchThemeMode } from './helpers/selectors';
import { makeSeededStore } from './helpers/storage';

const fixtureName = FIXTURE_BANK.meta.title;
const guideName = 'QuizHub 使用引导示例题库';

test('switches the workbench and notes in place with per-bank progress', async ({ page }) => {
  const questionId = FIXTURE_BANK.questions[0]!.id;
  const progress = makeSeededStore({ wrongIds: [questionId], favIds: [questionId] }, FIXTURE_BANK);
  await seedFixtureBank(page, FIXTURE_BANK, progress, { activate: false, targetHashRoute: '#/quiz' });
  await switchThemeMode(page, 'light');
  await openMobileSidebar(page);
  const drawer = page.getByTestId('right-sidebar');
  const toggle = drawer.getByTestId('sidebar-bank-switcher');
  const options = drawer.getByTestId('sidebar-bank-switcher-list');
  await expect(toggle).toContainText(guideName);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const fixtureBank = options.getByTestId(`sidebar-bank-option-${FIXTURE_BANK_ID}`);
  const guideBank = options.getByTestId(`sidebar-bank-option-${BUILTIN_GUIDE_BANK_ID}`);
  await expect(guideBank).toHaveAttribute('aria-current', 'true');
  await expect(guideBank.locator('svg')).toHaveCSS('color', 'rgb(0, 113, 227)');
  await expect(fixtureBank).toContainText(`1 / ${FIXTURE_BANK.questions.length} 题`);
  await fixtureBank.click();
  await expect(toggle).toContainText(fixtureName);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(options).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await closeMobileSidebar(page);
  await expect(page.getByRole('heading', { name: `${fixtureName} · 刷题工作台` })).toBeVisible();

  await clickNav(page, 'wrong');
  await expect(page.locator('main')).toContainText(FIXTURE_BANK.questions[0]!.stem);
  await openMobileSidebar(page);
  await toggle.click();
  await guideBank.click();
  await closeMobileSidebar(page);
  await expect(page).toHaveURL(/#\/wrong$/);
  await expect(page.locator('main')).toContainText('当前没有待攻克的错题');

  await clickNav(page, 'notes');
  await expect(page.getByTestId('study-notes-reader')).toBeVisible();
  await switchThemeMode(page, 'dark', { keepSidebarOpen: true });
  await toggle.click();
  await expect(guideBank.locator('svg')).toHaveCSS('color', 'rgb(59, 139, 255)');
  await fixtureBank.click();
  await expect(toggle).toContainText(fixtureName);
  await closeMobileSidebar(page);
  await expect(page).toHaveURL(/#\/notes$/);
  await expect(page.getByTestId('study-notes-empty')).toContainText(fixtureName);
  await expect(page.getByTestId('study-notes-reader')).toHaveCount(0);

  await clickNav(page, 'fav');
  await expect(page.locator('main')).toContainText(FIXTURE_BANK.questions[0]!.stem);
  await openMobileSidebar(page);
  await toggle.click();
  await guideBank.click();
  await closeMobileSidebar(page);
  await expect(page).toHaveURL(/#\/fav$/);
  await expect(page.locator('main')).toContainText('收藏夹暂时为空');
});

test('leaves an active session safely and opens the import workbench from the list', async ({ page }) => {
  await seedFixtureBank(page, FIXTURE_BANK, undefined, { activate: false, targetHashRoute: '#/quiz' });
  await page.getByTestId('mode-choice').click();
  await expect(page.getByTestId('quiz-progress-text')).toBeVisible();
  await openMobileSidebar(page);
  const toggle = page.getByTestId('sidebar-bank-switcher');
  await toggle.click();
  await page.getByTestId(`sidebar-bank-option-${FIXTURE_BANK_ID}`).click();
  await expect(page.getByTestId('quiz-progress-text')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: `${fixtureName} · 刷题工作台` })).toBeVisible();
  await expect(page.getByTestId('topnav-back-btn')).toHaveCount(0);
  await toggle.click();
  await page.getByTestId('sidebar-bank-import').click();
  await expect(page.getByTestId('quiz-import-dialog')).toBeVisible();
  await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
});

test('scrolls the inline list with a vertical touch gesture on mobile', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'Requires mobile touch input');
  for (let index = 0; index < 6; index += 1) {
    const bank = {
      ...FIXTURE_BANK,
      meta: { ...FIXTURE_BANK.meta, title: `滚动测试题库 ${index}` },
      questions: FIXTURE_BANK.questions.map((question) => ({ ...question, stem: `${question.stem} ${index}` })),
    };
    await seedFixtureBank(page, bank, undefined, { bankId: `scroll-bank-${index}`, activate: false });
  }
  await openMobileSidebar(page);
  const drawer = page.getByTestId('right-sidebar');
  await drawer.getByTestId('sidebar-bank-switcher').click();
  const list = drawer.getByTestId('sidebar-bank-switcher-list');
  await expect(list).toHaveCSS('max-height', '220px');
  await expect(list).toHaveCSS('touch-action', 'pan-y');
  await expect.poll(() => list.evaluate((element) => {
    const { left, top } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + 20, top + 160));
  })).toBe(true);
  const bounds = (await list.boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  try {
    const x = bounds.x + 20;
    const y = bounds.y + 160;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 10; step += 1) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + step, y: y - step * 12 }] });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(10);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('sidebar-bank-switcher')).toHaveAttribute('aria-expanded', 'true');
    await assertNoHorizontalOverflow(page);
  } finally {
    await touch.detach();
  }
});

test('keeps heavy chunks off the production home and drawer request paths', async ({ page }) => {
  test.skip(process.env.PW_USE_DEV === '1', 'Measures production chunk requests');
  const heavyRequests: string[] = [];
  page.on('request', (request) => {
    if (/\/assets\/(?:RichContent|vendor-katex|rich-content|importer-docx|importer-xlsx|StudyNotesView|SpotlightSearchModal|QuizImportPortal)-.*\.js$/.test(request.url())) {
      heavyRequests.push(request.url());
    }
  });
  await gotoRoute(page, '#/');
  await openMobileSidebar(page);
  await closeMobileSidebar(page);
  expect(heavyRequests).toEqual([]);
  await clickNav(page, 'notes');
  await expect(page.getByTestId('study-notes-reader')).toBeVisible();
  expect(heavyRequests.some((url) => url.includes('/StudyNotesView-'))).toBe(true);
  expect(heavyRequests.some((url) => url.includes('/vendor-katex-'))).toBe(true);
  expect(heavyRequests.some((url) => url.includes('/importer-docx-'))).toBe(false);
});
