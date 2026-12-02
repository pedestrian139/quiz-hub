import { expect, onlyDesktop, onlyMobile, test } from './helpers/fixtures';
import { assertFullLayoutAudit } from './helpers/audit';
import { installAuthGateway } from './helpers/authGateway';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import {
  clickNav,
  closeMobileSidebar,
  gotoRoute,
  modeCard,
  openMobileSidebar,
} from './helpers/selectors';
import { makeEmptyStore } from './helpers/storage';

test.describe('Responsive TopNav & Mobile RightSidebar Navigation', () => {
  test('Desktop (1440x900) separates primary navigation from the shared tools drawer', async ({
    page,
  }, testInfo) => {
    onlyDesktop(testInfo);
    await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/' });

    await expect(page.getByTestId('right-sidebar-toggle')).toBeVisible();
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
    await expect(page.locator('.auth-bar')).toHaveCount(0);

    for (const route of ['hub', 'quiz', 'notes'] as const) {
      await expect(page.getByTestId(`nav-${route}`)).toBeVisible();
    }
    await expect(page.getByTestId('global-search-trigger')).toBeVisible();
    await expect(page.getByTestId('quick-theme-toggle')).toBeVisible();
    await expect(page.getByTestId('theme-toggle')).toHaveCount(0);
    await openMobileSidebar(page);
    await expect(page.getByTestId('btn-api-settings')).toBeVisible();
    await expect(page.getByTestId('theme-toggle')).toHaveCount(1);
    await expect(page.getByTestId('right-sidebar').getByRole('navigation')).toHaveCount(0);
    await closeMobileSidebar(page);

    await page.getByTestId('nav-notes').click();
    await expect(page).toHaveURL(/#\/notes$/);
    await expect(page.getByTestId('topnav-back-btn')).toHaveCount(0);
    await assertFullLayoutAudit(page);
  });

  test('Mobile (390x844) renders minimalist single-row TopNav, exposes < 返回 on secondary views, and hides top auth status bar', async ({
    page,
  }, testInfo) => {
    onlyMobile(testInfo);
    await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/' });

    // Root hub: shows QuizHub brand on left, only search + menu buttons on right, zero theme-toggle / auth-bar
    await expect(page.locator('.auth-bar')).toHaveCount(0);
    const brand = page.locator('.site-header').getByText('QuizHub', { exact: true });
    await expect(brand).toBeVisible();
    await expect(page.getByTestId('topnav-back-btn')).toHaveCount(0);
    await expect(page.getByTestId('global-search-trigger')).toBeVisible();
    await expect(page.getByTestId('right-sidebar-toggle')).toBeVisible();
    await expect(page.getByTestId('theme-toggle')).toHaveCount(0);
    await assertFullLayoutAudit(page);

    // Every secondary route directly exposes < 返回 in the top-left corner in a single clean row
    for (const targetHash of ['#/wrong', '#/fav']) {
      await gotoRoute(page, targetHash);
      await expect(page.locator('.auth-bar')).toHaveCount(0);
      await expect(page.getByTestId('topnav-back-btn')).toBeVisible();
      await expect(brand).toHaveCount(0);
      await expect(page.getByTestId('global-search-trigger')).toBeVisible();
      await expect(page.getByTestId('right-sidebar-toggle')).toBeVisible();
      await expect(page.getByTestId('theme-toggle')).toHaveCount(0);

      const rowMetrics = await page.locator('.site-header').evaluate((header) => {
        const controls = [...header.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
        const centers = controls.map((r) => r.top + r.height / 2);
        return {
          buttonCount: controls.length,
          height: header.getBoundingClientRect().height,
          centerSpread: Math.max(...centers) - Math.min(...centers),
        };
      });
      expect(rowMetrics.buttonCount).toBe(3);
      expect(rowMetrics.height).toBeLessThanOrEqual(60);
      expect(rowMetrics.centerSpread).toBeLessThan(4);
      await assertFullLayoutAudit(page);
    }

    // Active quiz session also keeps < 返回 directly accessible
    await gotoRoute(page, '#/quiz');
    await modeCard(page, 'choice').click();
    await expect(page.getByTestId('topnav-back-btn')).toBeVisible();
    await assertFullLayoutAudit(page);
  });

  test('Mobile (390x844) RightSidebar supports navigation, import portal, API settings, persistent 3-state theme, auth flow, Esc/backdrop close, and zero history pollution', async ({
    page,
  }, testInfo) => {
    onlyMobile(testInfo);
    test.skip(process.env.PW_AUTH_DISABLED === '1', 'Requires the test Supabase gateway');

    const gateway = await installAuthGateway(page);
    gateway.addAccount('sidebar-mobile@example.com', 'pass123456', '侧栏测试用户');

    await gotoRoute(page, '#/');

    // 1. Open drawer -> docked on the right side, unique theme-toggle mounted
    await openMobileSidebar(page);
    await expect(page.getByTestId('theme-toggle')).toHaveCount(1);
    const drawer = page.getByTestId('right-sidebar');
    await expect.poll(async () => (await drawer.boundingBox())?.x).toBeCloseTo(70, 1);
    const box = await drawer.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBe(320);
    expect(box!.x + box!.width).toBeCloseTo(390, 1);

    // 2. Switching theme inside drawer keeps drawer open and passes layout audit in both themes
    await page.getByTestId('theme-option-dark').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('right-sidebar')).toBeVisible();
    await assertFullLayoutAudit(page);

    await page.getByTestId('theme-option-light').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByTestId('right-sidebar')).toBeVisible();
    await assertFullLayoutAudit(page);

    // 3. Backdrop click & Esc close drawer cleanly
    await page.getByTestId('right-sidebar-backdrop').click({ position: { x: 24, y: 200 } });
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);

    await openMobileSidebar(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);

    // 4. Primary nav navigates and closes drawer without polluting back history
    await clickNav(page, 'wrong');
    await expect(page).toHaveURL(/#\/wrong$/);

    // Opening/closing sidebar multiple times on a secondary route must NOT push history entries
    await openMobileSidebar(page);
    await closeMobileSidebar(page);
    await openMobileSidebar(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);

    await page.getByTestId('topnav-back-btn').click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.getByTestId('topnav-back-btn')).toHaveCount(0);

    // 5. Import entry & API Settings entry from sidebar open their modals and close sidebar
    await openMobileSidebar(page);
    await page.getByTestId('sidebar-open-import').click();
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
    await expect(page.getByTestId('quiz-import-dialog')).toBeVisible();
    await page.getByTestId('btn-close-quiz-import').click();
    await expect(page.getByTestId('quiz-import-dialog')).toBeHidden();

    await openMobileSidebar(page);
    await page.getByTestId('btn-api-settings').click();
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
    await expect(page.getByTestId('api-settings-modal')).toBeVisible();
    await page.getByTestId('api-settings-close').click();
    await expect(page.getByTestId('api-settings-modal')).toBeHidden();

    // 6. Account login, sync status, profile expansion, and logout inside mobile RightSidebar
    await openMobileSidebar(page);
    await page.getByTestId('auth-open-btn').click();
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
    await page.getByTestId('auth-account-input').fill('sidebar-mobile@example.com');
    await page.getByTestId('auth-password-input').fill('pass123456');
    await page.getByTestId('auth-submit-btn').click();
    await expect(page.getByTestId('auth-modal')).toBeHidden();

    await openMobileSidebar(page);
    await expect(page.getByTestId('auth-sync-status')).toHaveText('云端已同步');
    await page.getByTestId('user-menu-trigger').click();
    await expect(page.getByTestId('user-menu-bound-account')).toHaveText('sidebar-mobile@example.com');
    await assertFullLayoutAudit(page);

    await page.getByTestId('auth-logout-btn').click();
    await openMobileSidebar(page);
    await expect(page.getByTestId('auth-open-btn')).toBeVisible();
    await closeMobileSidebar(page);
  });
});
