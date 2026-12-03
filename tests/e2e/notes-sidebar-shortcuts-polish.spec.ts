import type { Page } from '@playwright/test';
import { assertFullLayoutAudit, assertNoHorizontalOverflow } from './helpers/audit';
import { installAuthGateway } from './helpers/authGateway';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, onlyDesktop, onlyMobile, test } from './helpers/fixtures';
import {
  closeMobileSidebar,
  gotoRoute,
  isMobileViewport,
  modeCard,
  openMobileSidebar,
  quizFeedback,
  switchThemeMode,
  tfBtn,
} from './helpers/selectors';
import { makeEmptyStore } from './helpers/storage';

const POLISH_NOTE_MARKDOWN = [
  '# 操作系统与体系结构总览',
  '',
  '## 第一章 进程与线程调度',
  '',
  '现代操作系统通过时间片轮转与优先级抢占平衡吞吐量与响应延迟。',
  '',
  '- 上下文切换需要保存 `PC` 与通用寄存器状态。',
  '- 多核调度关注缓存亲和性与负载均衡。',
  '',
  '### 关键调度原语与实现要点',
  '',
  '调用 `schedule()` 时需确保原子切换队列指针，详见 [调度器设计参考](https://example.test/scheduler-design)。',
  '',
  '> 核心提示：在持有自旋锁的临界区内禁止主动睡眠，避免引发死锁或调度器卡死。',
  '',
  '记忆口径：<mark>就绪队列按时间片流转，阻塞态需等待事件唤醒</mark>。',
  '',
  ...Array.from({ length: 14 }, (_, idx) =>
    `补充说明第 ${idx + 1} 节：分析平均周转时间、带权周转时间与实时任务截止期调度约束在长文档滚动场景下的版式稳定性。`,
  ),
  '',
  '## 第二章 虚拟内存与页表',
  '',
  '多级页表配合 `TLB` 快表显著降低地址翻译访存开销。',
  '',
  ...Array.from({ length: 12 }, (_, idx) =>
    `分页策略第 ${idx + 1} 条：缺页异常触发后，页面置换算法会在驻留集范围内选择牺牲帧并维护脏页写回状态。`,
  ),
].join('\n\n');

async function measureCompositeContrast(page: Page, selector: string, pseudo?: string) {
  return page.evaluate(
    ({ sel, ps }) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return null;
      type Rgba = [number, number, number, number];
      const parseRgba = (css: string): Rgba | null => {
        const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (!m) return null;
        return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
      };
      const compositeOver = (fg: Rgba, bg: [number, number, number]): [number, number, number] => {
        const a = fg[3];
        return [
          fg[0] * a + bg[0] * (1 - a),
          fg[1] * a + bg[1] * (1 - a),
          fg[2] * a + bg[2] * (1 - a),
        ];
      };
      const chain: Rgba[] = [];
      let cur: Element | null = el;
      while (cur) {
        const parsed = parseRgba(window.getComputedStyle(cur).backgroundColor);
        if (parsed && parsed[3] > 0) chain.unshift(parsed);
        cur = cur.parentElement;
      }
      let bg: [number, number, number] =
        document.documentElement.getAttribute('data-theme') === 'dark' ? [0, 0, 0] : [255, 255, 255];
      for (const layer of chain) {
        bg = compositeOver(layer, bg);
      }
      const st = ps ? window.getComputedStyle(el, ps) : window.getComputedStyle(el);
      const fgParsed = parseRgba(st.color);
      if (!fgParsed) return null;
      const fg = compositeOver(fgParsed, bg);
      const lum = (rgb: [number, number, number]) => {
        const lin = rgb.map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
      };
      const l1 = lum(fg);
      const l2 = lum(bg);
      return {
        color: st.color,
        opacity: st.opacity,
        ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      };
    },
    { sel: selector, ps: pseudo },
  );
}

test.describe('Study Notes, RightSidebar & Mobile Shortcuts Polish', () => {
  test('Study Notes toolbar stays static and scrolls out of view while dual-mode multi-color tokens meet >= 4.5:1 contrast', async ({
    page,
  }) => {
    const mobile = isMobileViewport(page);

    // 1. Verify "刷本章题" pill contrast and static toolbar + sticky TOC on built-in guide
    await gotoRoute(page, '#/notes');
    const toolbar = page.locator('.study-reader__toolbar');
    await expect(toolbar).toBeVisible();
    await expect(toolbar).toHaveCSS('position', 'static');

    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      const practicePill = await measureCompositeContrast(page, '[data-testid^="btn-quiz-chapter-"]');
      expect(practicePill).not.toBeNull();
      expect(practicePill!.ratio).toBeGreaterThanOrEqual(4.5);
    }

    // 2. Seed rich note with H2/H3/list/code/link/blockquote/mark and test scroll + colors
    await seedFixtureBank(page, { ...FIXTURE_BANK, meta: { ...FIXTURE_BANK.meta, title: '色彩验证题库' } }, makeEmptyStore(), {
      targetHashRoute: '#/notes',
    });
    await page.getByRole('button', { name: /直接导入笔记/ }).click();
    const importDialog = page.getByRole('dialog', { name: '导入知识点手册' });
    await importDialog.getByRole('textbox', { name: 'Markdown 或笔记正文' }).fill(POLISH_NOTE_MARKDOWN);
    await importDialog.getByRole('button', { name: '保存到当前题库' }).click();

    await expect(page.getByRole('heading', { name: '第一章 进程与线程调度' })).toBeVisible();
    await expect(toolbar).toHaveCSS('position', 'static');

    if (!mobile) {
      await page.getByTestId('study-notes-toc-toggle').click();
      await expect(page.getByTestId('notes-toc')).toBeVisible();
    }

    // Scroll down 800px: static toolbar must leave the viewport completely (y < 0)
    await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
    await expect
      .poll(async () => (await toolbar.boundingBox())?.y ?? 999)
      .toBeLessThan(0);

    if (!mobile) {
      // Desktop left TOC stays independently sticky near top (~14px) without a gap or overlap
      const tocBox = await page.locator('.study-reader__sidebar-content').boundingBox();
      expect(tocBox).not.toBeNull();
      expect(tocBox!.y).toBeGreaterThanOrEqual(10);
      expect(tocBox!.y).toBeLessThanOrEqual(24);
      await assertNoHorizontalOverflow(page);
    }

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await expect(page.locator('html')).toHaveAttribute('data-theme', mode);

      const checks = await page.evaluate(() => {
        const reader = document.querySelector<HTMLElement>('.study-reader');
        const h2 = document.querySelector<HTMLElement>('h2.study-section__title');
        const h3 = document.querySelector<HTMLElement>('h3.study-section__title');
        const li = document.querySelector<HTMLElement>('.study-section .rich-content li');
        const quote = document.querySelector<HTMLElement>('.study-section .rich-content blockquote');
        const searchInput = document.querySelector<HTMLInputElement>('[data-testid="notes-search"]');
        return {
          readerStripeH: reader ? getComputedStyle(reader, '::before').height : null,
          readerStripeBg: reader ? getComputedStyle(reader, '::before').backgroundImage : null,
          h2BarW: h2 ? getComputedStyle(h2, '::before').width : null,
          h2BarBg: h2 ? getComputedStyle(h2, '::before').backgroundImage : null,
          h2BarColor: h2 ? getComputedStyle(h2, '::before').backgroundColor : null,
          h3Accent: h3 ? getComputedStyle(h3, '::before').backgroundColor : null,
          liMarker: li ? getComputedStyle(li, '::marker').color : null,
          quoteBorder: quote ? getComputedStyle(quote).borderLeftColor : null,
          placeholderColor: searchInput ? getComputedStyle(searchInput, '::placeholder').color : null,
          placeholderOpacity: searchInput ? getComputedStyle(searchInput, '::placeholder').opacity : null,
        };
      });

      if (mode === 'dark') {
        expect(checks.readerStripeH).toBe('2.5px');
        expect(checks.readerStripeBg).toContain('rgb(0, 136, 232)');
        expect(checks.readerStripeBg).toContain('rgb(28, 105, 212)');
        expect(checks.readerStripeBg).toContain('rgb(226, 39, 24)');
        expect(checks.h2BarW).toBe('3px');
        expect(checks.h2BarBg).toContain('rgb(0, 136, 232)');
        expect(checks.h2BarBg).toContain('rgb(28, 105, 212)');
        expect(checks.h2BarBg).toContain('rgb(226, 39, 24)');
        expect(checks.h3Accent).toBe('rgb(56, 189, 248)');
        expect(checks.liMarker).toBe('rgb(56, 189, 248)');
        expect(checks.quoteBorder).toBe('rgb(226, 39, 24)');
        expect(checks.placeholderColor).toBe('rgb(166, 166, 176)');
        expect(checks.placeholderOpacity).toBe('1');
      } else {
        expect(checks.h2BarW).toBe('3px');
        expect(checks.h2BarColor).toBe('rgb(0, 113, 227)');
        expect(checks.h3Accent).toBe('rgb(13, 148, 136)');
        expect(checks.liMarker).toBe('rgb(13, 148, 136)');
        expect(checks.quoteBorder).toBe('rgb(245, 158, 11)');
      }

      const selectors = [
        '.study-section .rich-content--block p',
        '.study-reader__actions .study-button--accent',
        '.study-section .rich-content :not(pre) > code',
        '.study-section .rich-content a',
        '.study-section .rich-content blockquote p',
        '.study-section .rich-content mark',
      ];
      if (!mobile) {
        selectors.push(
          '.study-outline button[aria-current="location"]',
          '.study-outline button:not([aria-current="location"])',
        );
      }
      for (const sel of selectors) {
        const res = await measureCompositeContrast(page, sel);
        expect(res, `${mode} ${sel}`).not.toBeNull();
        expect(res!.ratio, `${mode} ${sel} ratio=${res!.ratio}`).toBeGreaterThanOrEqual(4.5);
      }

      const placeholderRes = await measureCompositeContrast(page, '[data-testid="notes-search"]', '::placeholder');
      expect(placeholderRes).not.toBeNull();
      expect(placeholderRes!.opacity).toBe('1');
      expect(placeholderRes!.ratio).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('Desktop RightSidebar removes top gap and centers full-width action buttons', async ({
    page,
  }, testInfo) => {
    onlyDesktop(testInfo);
    test.skip(process.env.PW_AUTH_DISABLED === '1', 'Requires the test Supabase gateway');

    const gateway = await installAuthGateway(page);
    gateway.addAccount('sidebar-polish@example.com', 'pass123456', '极光测试员');

    await gotoRoute(page, '#/');

    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await openMobileSidebar(page);

      const headBox = await page.locator('.right-sidebar__head').boundingBox();
      const accountBox = await page.locator('.right-sidebar__account').boundingBox();
      expect(headBox).not.toBeNull();
      expect(accountBox).not.toBeNull();
      const verticalGap = accountBox!.y - (headBox!.y + headBox!.height);
      expect(verticalGap).toBeGreaterThanOrEqual(0);
      expect(verticalGap).toBeLessThanOrEqual(32);

      await closeMobileSidebar(page);
    }

    // Sign in and verify centered full-width action buttons + tight top gap
    await openMobileSidebar(page);
    await page.getByTestId('auth-open-btn').click();
    await page.getByTestId('auth-account-input').fill('sidebar-polish@example.com');
    await page.getByTestId('auth-password-input').fill('pass123456');
    await page.getByTestId('auth-submit-btn').click();
    await expect(page.getByTestId('auth-modal')).toBeHidden();

    await openMobileSidebar(page);
    const headBoxSigned = await page.locator('.right-sidebar__head').boundingBox();
    const accountBoxSigned = await page.locator('.right-sidebar__account').boundingBox();
    expect(accountBoxSigned!.y - (headBoxSigned!.y + headBoxSigned!.height)).toBeLessThanOrEqual(32);

    for (const btnId of ['auth-sync-btn', 'auth-logout-btn'] as const) {
      const btn = page.getByTestId(btnId);
      await expect(btn).toBeVisible();
      await expect(btn).toHaveCSS('justify-content', 'center');
      await expect(btn).toHaveCSS('text-align', 'center');
    }
    await assertFullLayoutAudit(page);
    await closeMobileSidebar(page);
  });

  test('Mobile RightSidebar keeps 1:1 right-swipe close intact', async ({ page }, testInfo) => {
    onlyMobile(testInfo);
    await gotoRoute(page, '#/');
    await openMobileSidebar(page);
    const drawer = page.getByTestId('right-sidebar');
    await expect(drawer).toBeVisible();

    const touch = await page.context().newCDPSession(page);
    const titleBox = await drawer.locator('.right-sidebar__title').boundingBox();
    expect(titleBox).not.toBeNull();
    const startX = titleBox!.x + 12;
    const y = titleBox!.y + 8;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y }] });
    for (let step = 1; step <= 10; step += 1) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: startX + (112 * step) / 10, y }],
      });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();

    await expect(drawer).toHaveCount(0);
    await expect(page.getByTestId('right-sidebar-backdrop')).toHaveCount(0);
  });

  test('Removes TF 1/0 badges on all viewports while keeping desktop 1/0 keyboard grading', async ({
    page,
  }, testInfo) => {
    await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/quiz' });
    await modeCard(page, 'tf').click();

    await expect(tfBtn(page, true).locator('kbd')).toHaveCount(0);
    await expect(tfBtn(page, false).locator('kbd')).toHaveCount(0);
    await expect(tfBtn(page, true)).toHaveText('正确');
    await expect(tfBtn(page, false)).toHaveText('错误');

    if (testInfo.project.name === 'desktop') {
      await page.keyboard.press('1');
      await expect(quizFeedback(page)).toBeVisible();
    }
  });

  test('Mobile hides all keyboard shortcut hints site-wide while keeping A/B/C/D choice badges', async ({
    page,
  }, testInfo) => {
    onlyMobile(testInfo);
    await seedFixtureBank(page, FIXTURE_BANK, makeEmptyStore(), { targetHashRoute: '#/quiz' });

    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await expect(page.locator('.topnav-shell__search kbd')).toHaveCount(0);
      await expect(page.locator('.hero-subtitle')).toHaveText(
        '选择目标题库与范围，点击任一题型卡片即可开始练习，支持 AI 深度解析。',
      );
      const bodyText = await page.evaluate(() => document.body.innerText);
      expect(bodyText).not.toMatch(/⌘K|Ctrl\+K|1–4|1 \/ 0 判断|Enter 提交/);
      await assertFullLayoutAudit(page);
    }

    // Spotlight modal on mobile shows no shortcut hints
    await page.getByTestId('global-search-trigger').click();
    const spotlight = page.getByRole('dialog', { name: '搜索题目', exact: true });
    await expect(spotlight).toBeVisible();
    expect(await spotlight.locator('kbd:visible').count()).toBe(0);
    const spotlightText = await spotlight.evaluate((el) => (el as HTMLElement).innerText);
    expect(spotlightText).not.toMatch(/⌘K|Ctrl\+K|↑↓|Esc 关闭/);
    await spotlight.getByRole('button', { name: '关闭搜题' }).click();
    await expect(spotlight).toBeHidden();

    // Choice session: shortcut-hint hidden, A/B/C/D option badges visible
    await modeCard(page, 'choice').click();
    await expect(page.locator('.shortcut-hint')).toBeHidden();

    const sessionText = await page.evaluate(() => document.body.innerText);
    expect(sessionText).not.toMatch(/⌘K|Ctrl\+K|1–4|1 \/ 0 判断|Enter 提交|← \/ →/);

    const badges = page.locator('.option-btn__badge');
    await expect(badges).toHaveCount(4);
    await expect(badges).toHaveText(['A', 'B', 'C', 'D']);
    for (let i = 0; i < 4; i += 1) {
      await expect(badges.nth(i)).toBeVisible();
    }
    await assertFullLayoutAudit(page);
  });
});
