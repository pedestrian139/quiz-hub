import { readFile } from 'node:fs/promises';
import { assertNoHorizontalOverflow } from './helpers/audit';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import { navLink } from './helpers/selectors';
import { makeEmptyStore } from './helpers/storage';

const bank = { ...FIXTURE_BANK, meta: { ...FIXTURE_BANK.meta, title: '算法练习题库' } };
const notes = [
  '# 算法复习笔记',
  '',
  '## 基本概念',
  '',
  '时间复杂度可记作 $O(n)$.',
  '',
  '| 类型 | 说明 |',
  '| --- | --- |',
  '| 堆 | 优先队列 |',
  '',
  '```js',
  'const heap = [];',
  '```',
  '',
  '### 操作要点',
  '',
  '插入后调整堆结构。',
  '',
  '## 例题总结',
  '',
  '先分析边界，再描述复杂度。',
].join('\n');

test.beforeEach(async ({ page }) => {
  await seedFixtureBank(page, bank, makeEmptyStore(), { targetHashRoute: '#/notes' });
});

test('shows the current bank empty state and makes offline AI organization explicit', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (/\/chat\/completions\b/.test(request.url())) requests.push(request.url());
  });
  const empty = page.getByTestId('study-notes-empty');
  await expect(empty).toContainText(bank.meta.title);
  await expect(empty).toContainText('当前题库暂未绑定知识点手册');
  await expect(page.getByText('QuizHub 使用指南与功能手册', { exact: true })).toHaveCount(0);
  await empty.getByRole('button', { name: /AI 整理复习资料/ }).click();
  const workbench = page.getByRole('dialog', { name: '导入知识点手册' });
  await expect(workbench.getByRole('tab', { name: 'AI 智能整理资料' })).toHaveAttribute('aria-selected', 'true');
  await expect(workbench.getByText(/正式 AI 整理将消耗 API 额度/)).toBeVisible();
  await workbench.getByRole('textbox', { name: '复习资料' }).fill('堆可用于实现优先队列。');
  await expect(workbench.getByTestId('study-notes-preview')).not.toContainText('核心考点');
  expect(requests).toEqual([]);
  await workbench.getByRole('button', { name: '生成整理预览' }).click();
  await expect(workbench.getByTestId('study-notes-preview')).toContainText('核心考点');
  await workbench.getByRole('button', { name: '保存到当前题库' }).click();
  await expect(page.locator('main')).toContainText('堆可用于实现优先队列。');
  expect(requests).toEqual([]);
});

test('imports Markdown, navigates the outline, exports and reloads in both themes', async ({ page }, testInfo) => {
  await page.getByRole('button', { name: /直接导入笔记/ }).click();
  const workbench = page.getByRole('dialog', { name: '导入知识点手册' });
  await workbench.getByRole('textbox', { name: 'Markdown 或笔记正文' }).fill(notes);
  const preview = workbench.getByTestId('study-notes-preview');
  await expect(preview).toContainText('操作要点');
  await expect(preview).toContainText('例题总结');
  await workbench.getByRole('button', { name: '保存到当前题库' }).click();
  const reader = page.getByTestId('study-notes-reader');
  await expect(reader.getByRole('heading', { name: '算法复习笔记' })).toBeVisible();
  await expect(reader.locator('.katex').first()).toBeVisible();
  await expect(reader.locator('pre code')).toHaveText('const heap = [];\n');
  await expect(reader.getByRole('table')).toContainText('优先队列');

  const toggle = page.getByTestId('study-notes-toc-toggle');
  for (const theme of ['light', 'dark']) {
    await page.getByTestId(`theme-option-${theme}`).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const content = reader.getByTestId('study-notes-content');
    await expect.poll(async () => {
      const readerWidth = (await reader.boundingBox())!.width;
      return readerWidth - (await content.boundingBox())!.width;
    }).toBeLessThan(4);
    const closedWidth = (await content.boundingBox())!.width;
    await toggle.click();
    const toc = page.getByTestId('notes-toc');
    await expect(toc).toBeVisible();
    if (testInfo.project.name === 'desktop') {
      await expect.poll(async () => (await content.boundingBox())!.width).toBeLessThan(closedWidth - 100);
    }
    await assertNoHorizontalOverflow(page);
    await toc.getByRole('button', { name: '例题总结' }).click();
    await expect(reader.getByRole('heading', { name: '例题总结' })).toBeInViewport();
    if (testInfo.project.name === 'desktop') {
      await expect(toc.getByRole('button', { name: '例题总结' })).toHaveAttribute('aria-current', 'location');
      await toggle.click();
    } else {
      await expect(toc).toBeHidden();
    }
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }

  const downloadPromise = page.waitForEvent('download');
  await reader.getByRole('button', { name: '导出 .md' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('算法复习笔记.md');
  expect(await readFile((await download.path())!, 'utf8')).toBe(notes + '\n');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: '算法复习笔记' })).toBeVisible();
  await assertNoHorizontalOverflow(page);
});

test('imports a TXT file, appends Markdown, and restores the correct reader after a bank switch', async ({ page }) => {
  const empty = page.getByTestId('study-notes-empty');
  await empty.getByRole('button', { name: /直接导入笔记/ }).click();
  const workbench = page.getByRole('dialog', { name: '导入知识点手册' });
  await workbench.getByTestId('study-notes-file').setInputFiles({
    name: '原始笔记.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('## 有序结构\n\n顺序表支持随机访问。'),
  });
  await expect(workbench.getByTestId('study-notes-preview')).toContainText('有序结构');
  await workbench.getByRole('button', { name: '保存到当前题库' }).click();
  await expect(page.getByRole('heading', { name: '原始笔记' })).toBeVisible();

  await page.getByRole('button', { name: '补充或重新导入' }).click();
  await workbench.getByRole('textbox', { name: 'Markdown 或笔记正文' }).fill('## 补充考点\n\n链表插入需要更新指针。');
  await workbench.getByLabel('保存方式').selectOption('append');
  await workbench.getByRole('button', { name: '保存到当前题库' }).click();
  await expect(page.getByRole('heading', { name: '有序结构' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '补充考点' })).toBeVisible();

  await navLink(page, 'quiz').click();
  const bankSwitcher = page.locator('#quiz-bank-switcher');
  const bankId = await bankSwitcher.inputValue();
  await bankSwitcher.selectOption('builtin-quizhub-guide');
  await expect(bankSwitcher).toHaveValue('builtin-quizhub-guide');
  await navLink(page, 'notes').click();
  await expect(page.getByRole('heading', { name: 'QuizHub 使用指南与功能手册' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '补充考点' })).toHaveCount(0);

  await navLink(page, 'quiz').click();
  await bankSwitcher.selectOption(bankId);
  await expect(bankSwitcher).toHaveValue(bankId);
  await navLink(page, 'notes').click();
  await expect(page.getByRole('heading', { name: '补充考点' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'QuizHub 使用指南与功能手册' })).toHaveCount(0);
});
