import type { Locator } from '@playwright/test';
import { assertNoHorizontalOverflow } from './helpers/audit';
import { BUILTIN_GUIDE_BANK_ID, FIXTURE_BANK_ID, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import { clickNav, modeCard, openMobileSidebar, openQuizImportWorkbench, switchThemeMode } from './helpers/selectors';

async function assertAligned(group: Locator, trigger: Locator) {
  const pill = group.locator('[data-elastic-capsule]');
  await expect(pill).toHaveCount(1);
  await expect.poll(async () => {
    const [a, b] = await Promise.all([pill.boundingBox(), trigger.boundingBox()]);
    if (!a || !b) return Infinity;
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
  }).toBeLessThanOrEqual(1);
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} · Hero contrast and concentric glass bank pickers`, async ({ page, viewportKind }) => {
    await seedFixtureBank(page, undefined, undefined, { targetHashRoute: '#/quiz' });
    await switchThemeMode(page, theme);
    const hero = page.locator('.hero-card--quiz');
    await expect(hero).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(hero).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    await expect(hero).toHaveCSS('font-variant-numeric', 'tabular-nums');
    expect(await page.locator('html').evaluate((el) => {
      const duration = getComputedStyle(el).getPropertyValue('--continuity-duration').trim();
      return parseFloat(duration) * (duration.endsWith('ms') ? 1 : 1000);
    }))
      .toBe(viewportKind === 'desktop' ? 240 : 360);
    const contrast = await hero.evaluate((surface) => {
      const rgb = (css: string) => (css.match(/[\d.]+/g) ?? []).map(Number);
      const luminance = ([r, g, b]: number[]) =>
        [r, g, b].map((channel) => channel / 255)
          .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
          .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
      const stops = [...getComputedStyle(surface).backgroundImage.matchAll(/rgb\([^)]*\)/g)].map(([color]) => rgb(color));
      const brightest = stops.reduce((best, color) => luminance(best) > luminance(color) ? best : color, [0, 0, 0]);
      return ['h1', '.hero-subtitle', '.workbench-trigger', '.stat-card__label'].map((selector) => {
        const element = surface.querySelector(selector)!;
        const foreground = rgb(getComputedStyle(element).color);
        const opacity = selector === '.workbench-trigger' ? .14 : selector === '.stat-card__label' ? .085 : 0;
        const background = brightest.map((channel) => channel * (1 - opacity) + 255 * opacity);
        return (luminance(foreground) + 0.05) / (luminance(background) + 0.05);
      });
    });
    expect(await hero.evaluate((node) => getComputedStyle(node).backgroundImage)).toContain('oklch');
    expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5);
    console.log(`PHASE_7A_CONTRAST ${viewportKind} ${theme} ${Math.min(...contrast).toFixed(2)}:1`);

    const bank = page.getByTestId('bank-switcher');
    await expect(bank).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.14)');
    await expect(bank).toHaveCSS('border-top-width', '0px');
    await bank.click();
    await expect(bank).toHaveAttribute('aria-expanded', 'true');
    await expect(bank.locator('.liquid-chevron')).toHaveCSS('rotate', '180deg');
    const list = page.getByRole('listbox', { name: '当前题库' });
    await expect(list).toHaveCSS('border-top-left-radius', '20px');
    await expect(list.getByRole('option', { selected: true })).toHaveCSS('border-top-left-radius', '14px');
    await assertNoHorizontalOverflow(page, 0);
    await page.getByTestId(`bank-switcher-option-${BUILTIN_GUIDE_BANK_ID}`).click();
    await expect(bank).toHaveAttribute('aria-expanded', 'false');
    await expect(bank).toHaveAttribute('value', BUILTIN_GUIDE_BANK_ID);

    await openMobileSidebar(page);
    const sidebarToggle = page.getByTestId('sidebar-bank-switcher');
    await sidebarToggle.click();
    await expect(sidebarToggle.locator('.liquid-chevron')).toHaveCSS('rotate', '180deg');
    await expect(page.getByTestId('sidebar-bank-switcher-list')).toHaveCSS('border-top-left-radius', '20px');
    await page.getByTestId(`sidebar-bank-option-${FIXTURE_BANK_ID}`).click();
    await expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(bank).toHaveAttribute('value', FIXTURE_BANK_ID);
    await assertNoHorizontalOverflow(page, 0);
  });

  test(`${theme} · shared capsule survives switching, including rapid reversal`, async ({ page, viewportKind }) => {
    await seedFixtureBank(page, undefined, undefined, { targetHashRoute: '#/quiz' });
    await switchThemeMode(page, theme);
    if (viewportKind === 'desktop') {
      const nav = page.getByRole('navigation', { name: '主导航' });
      const capsule = await nav.locator('[data-elastic-capsule]').elementHandle();
      await page.getByTestId('nav-hub').click();
      await expect(page.getByTestId('nav-hub')).toHaveAttribute('aria-current', 'page');
      await page.getByTestId('nav-quiz').click();
      await assertAligned(nav, page.getByTestId('nav-quiz'));
      expect(await capsule?.evaluate((node) => node.isConnected)).toBe(true);
    }

    await openQuizImportWorkbench(page);
    const dialog = page.getByTestId('quiz-import-dialog');
    const tabs = dialog.getByRole('tablist');
    await dialog.getByTestId('qi-tab-banks').click();
    await assertAligned(tabs, dialog.getByTestId('qi-tab-banks'));
    await dialog.getByTestId('qi-tab-import').click();
    await assertAligned(tabs, dialog.getByTestId('qi-tab-import'));
    await dialog.getByTestId('btn-close-quiz-import').click();
    await expect(dialog).toHaveCount(0);

    await clickNav(page, 'quiz');
    await modeCard(page, 'choice').click();
    const modes = page.getByTestId('recite-mode-toggle');
    const pill = await modes.locator('[data-elastic-capsule]').elementHandle();
    const practice = modes.getByTestId('mode-toggle-practice');
    const recite = modes.getByTestId('mode-toggle-recite');
    await recite.click();
    await expect(recite).toHaveAttribute('aria-pressed', 'true');
    await practice.click();
    await expect(practice).toHaveAttribute('aria-pressed', 'true');
    await modes.evaluate((group) => {
      const normal = group.querySelector<HTMLButtonElement>('[data-testid="mode-toggle-practice"]')!;
      const study = group.querySelector<HTMLButtonElement>('[data-testid="mode-toggle-recite"]')!;
      study.click();
      normal.click();
      study.click();
    });
    await expect(recite).toHaveAttribute('aria-pressed', 'true');
    await assertAligned(modes, recite);
    expect(await pill?.evaluate((node) => node.isConnected)).toBe(true);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await practice.click();
    await assertAligned(modes, practice);
    await expect(practice).toHaveAttribute('aria-pressed', 'true');
    await assertNoHorizontalOverflow(page, 0);
  });
}
