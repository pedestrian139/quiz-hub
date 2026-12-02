import type { Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import { assertFullLayoutAudit } from './helpers/audit';
import {
  btnConfirmImportSticky,
  openQuizImportWorkbench,
  draftEdit,
  gotoRoute,
  importPasteTextarea,
  importTab,
  quizImportDialog,
  washTargetBankName,
  workbenchSidebarClose,
  workbenchSidebarToggle,
} from './helpers/selectors';

const OS_QUESTIONS_V1 = [
  '1. 进程调度的基本单位是？',
  'A. 进程',
  'B. 线程',
  '答案：B',
  '解析：现代操作系统中线程是调度的基本单位。',
].join('\n');

const OS_QUESTIONS_V2 = [
  '1. 虚拟内存最常用的页面置换算法之一是？',
  'A. LRU 最近最少使用',
  'B. TCP 慢启动',
  '答案：A',
  '解析：LRU 利用局部性原理淘汰最久未访问页面。',
].join('\n');

async function parseAndSetName(
  page: Page,
  pasteText: string,
  targetName: string,
): Promise<void> {
  if (!(await quizImportDialog(page).isVisible())) {
    await openQuizImportWorkbench(page);
    await expect(quizImportDialog(page)).toBeVisible();
  }
  await importTab(page, 'paste').click();
  await importPasteTextarea(page).fill(pasteText);
  await page.getByTestId('btn-parse-paste').click();
  await expect(page.getByTestId('import-preview')).toBeVisible();

  await workbenchSidebarToggle(page).click();
  await washTargetBankName(page).fill(targetName);
  if ((page.viewportSize()?.width ?? 1440) <= 767) {
    await workbenchSidebarClose(page).click();
  }
}

async function readBankSwitcherOptions(page: Page) {
  await page.getByTestId('bank-switcher').click();
  const items = await page.getByRole('listbox', { name: '当前题库' }).getByRole('option').evaluateAll((options) =>
    options.map((option) => ({ value: option.getAttribute('data-value') ?? '', label: option.textContent?.trim() ?? '' })),
  );
  await page.keyboard.press('Escape');
  return items;
}

test.describe('ImportWorkbench duplicate-bank detection & Apple HIG dialog', () => {
  test('supports clean import, exact_content intercept/use/replace, Escape cancel, same_name_diff_content rename/append, and light/dark mobile audits', async ({
    page,
  }) => {
    const isDesktop = (page.viewportSize()?.width ?? 1440) > 767;

    await gotoRoute(page, '#/');

    // 1. Fresh bank imports directly with zero duplicate prompt
    await parseAndSetName(page, OS_QUESTIONS_V1, 'OS复习库');
    await btnConfirmImportSticky(page).click();
    await expect(page.getByTestId('import-duplicate-dialog')).toHaveCount(0);
    await expect(quizImportDialog(page)).toBeHidden();

    let options = await readBankSwitcherOptions(page);
    expect(options.filter((o) => o.label.includes('OS复习库'))).toHaveLength(1);
    const originalOsId = options.find((o) => o.label.includes('OS复习库'))!.value;

    // 2. Re-import exact same content under another name -> exact_content dialog
    await parseAndSetName(page, OS_QUESTIONS_V1, 'OS复习库导出副本');
    await btnConfirmImportSticky(page).click();

    const exactDialog = page.getByTestId('import-duplicate-dialog');
    await expect(exactDialog).toBeVisible();
    await expect(exactDialog).toHaveAttribute('data-match-type', 'exact_content');
    await expect(exactDialog).toContainText('已存在题目内容完全相同的题库：《OS复习库》');
    await assertFullLayoutAudit(page);

    // Esc cancels prompt cleanly while keeping review drafts intact
    await page.keyboard.press('Escape');
    await expect(exactDialog).toBeHidden();
    await expect(page.getByTestId('import-preview')).toBeVisible();

    // Re-trigger and click "直接使用已有题库" -> switches to original bank without creating duplicate
    await btnConfirmImportSticky(page).click();
    await expect(exactDialog).toBeVisible();
    await page.getByTestId('import-dedup-use-existing').click();
    await expect(quizImportDialog(page)).toBeHidden();

    options = await readBankSwitcherOptions(page);
    expect(options.filter((o) => o.label.includes('OS复习库'))).toHaveLength(1);
    await expect(page.getByTestId('bank-switcher')).toHaveAttribute('value', originalOsId);

    // 3. Re-import exact content after editing explanation & test dark mode on desktop + "更新已有题库内容"
    await parseAndSetName(page, OS_QUESTIONS_V1, 'OS校准版');
    await draftEdit(page, 0).click();
    await page.getByTestId('draft-edit-explain-0').fill('补充校对后的核心解析。');
    await btnConfirmImportSticky(page).click();

    await expect(exactDialog).toBeVisible();
    if (isDesktop) {
      await page.evaluate(() => {
        document.documentElement.setAttribute('data-theme', 'dark');
      });
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      const darkSurface = await exactDialog.evaluate((el) => window.getComputedStyle(el).backgroundColor);
      expect(darkSurface).toBe('rgb(31, 31, 34)');
      await assertFullLayoutAudit(page);
      await page.evaluate(() => {
        document.documentElement.setAttribute('data-theme', 'light');
      });
    }
    await page.getByTestId('import-dedup-replace').click();
    await expect(quizImportDialog(page)).toBeHidden();

    options = await readBankSwitcherOptions(page);
    expect(options.filter((o) => o.label.includes('OS复习库'))).toHaveLength(1);
    expect(options.some((o) => o.label.includes('OS校准版'))).toBe(false);

    // 4. Import different questions with the same bank name -> same_name_diff_content dialog
    await parseAndSetName(page, OS_QUESTIONS_V2, 'OS复习库');
    await btnConfirmImportSticky(page).click();

    const sameNameDialog = page.getByTestId('import-duplicate-dialog');
    await expect(sameNameDialog).toBeVisible();
    await expect(sameNameDialog).toHaveAttribute('data-match-type', 'same_name_diff_content');
    await expect(sameNameDialog).toContainText('OS复习库 (2)');
    await assertFullLayoutAudit(page);

    // Choose "自动重命名并新建题库" -> creates OS复习库 (2) without touching original OS复习库 (1 题)
    await page.getByTestId('import-dedup-rename-create').click();
    await expect(quizImportDialog(page)).toBeHidden();

    options = await readBankSwitcherOptions(page);
    expect(options.some((o) => o.value === originalOsId && o.label.includes('1 题'))).toBe(true);
    expect(options.some((o) => o.label.includes('OS复习库 (2)'))).toBe(true);

    // 5. Trigger same_name_diff_content again -> click "追加到同名已有题库" -> original grows to 2 题
    const thirdQuestion = [
      '1. 死锁产生的四个必要条件之一是？',
      'A. 互斥条件',
      'B. 允许抢占',
      '答案：A',
    ].join('\n');
    await parseAndSetName(page, thirdQuestion, 'OS复习库');
    await btnConfirmImportSticky(page).click();
    await expect(sameNameDialog).toBeVisible();
    await page.getByTestId('import-dedup-append').click();
    await expect(quizImportDialog(page)).toBeHidden();

    options = await readBankSwitcherOptions(page);
    expect(options.find((o) => o.value === originalOsId)?.label).toContain('2 题');
  });
});
