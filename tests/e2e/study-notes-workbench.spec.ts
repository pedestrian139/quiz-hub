import { selectWorkbenchOption } from './helpers/selectors.ts';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { assertFullLayoutAudit, assertNoHorizontalOverflow } from './helpers/audit';
import { installAuthGateway } from './helpers/authGateway';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import { installMockLlm, MOCK_API_BASE } from './helpers/mockLlm';
import {
  clickNav,
  closeMobileSidebar,
  ensureMobileAccountControlsVisible,
  gotoRoute,
  isMobileViewport,
  openMobileSidebar,
  switchThemeMode,
} from './helpers/selectors';
import { makeEmptyStore } from './helpers/storage';

const bank = { ...FIXTURE_BANK, meta: { ...FIXTURE_BANK.meta, title: '算法练习题库' } };
const richNotes = [
  '# 算法复习笔记',
  '',
  '## 基本概念',
  '',
  '时间复杂度可记作 $O(n)$.',
  '',
  '参考长链接：https://example.test/very/long/study-notes/endpoint/with/segments/that/must/wrap/cleanly-without-horizontal-overflow-on-mobile-viewports',
  '',
  '| 数据结构 | 平均查找 | 最坏查找 | 插入开销 | 删除开销 | 适用场景说明 | 备注细节列 |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  '| 二叉堆（优先队列） | $O(n)$ | $O(n)$ | $O(\\log n)$ | $O(\\log n)$ | Top-K 与调度队列 | 数组原地维护完全二叉树 |',
  '| 哈希表（拉链法） | $O(1)$ | $O(n)$ | $O(1)$ | $O(1)$ | 键值快速判重 | 负载因子过高需触发再哈希 |',
  '',
  '```js',
  'const veryLongIdentifierForMobileScrollVerification = ["heap", "priority-queue", "balanced-binary-search-tree", "amortized-analysis"].join("::");',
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

async function buildValidDocxBuffer(): Promise<Buffer> {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/styles.xml',
    `<w:styles xmlns:w="${ns}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>`,
  );
  zip.file(
    'word/document.xml',
    `<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Word 导入复习手册</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>图论遍历</w:t></w:r></w:p>
      <w:p><w:r><w:t>广度优先搜索使用队列记录层级距离。</w:t></w:r></w:p>
    </w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

test.describe('Study Notes 5C Real Integration & Responsive Workbench', () => {
  test('supports desktop/mobile entry, safe back nav, non-conflicting mobile drawers, and legacy 人工智能导论 migration isolation', async ({
    page,
  }) => {
    test.skip(process.env.PW_AUTH_DISABLED === '1', 'Requires the test Supabase gateway');

    const gateway = await installAuthGateway(page);
    const email = 'notes-legacy-migration@example.com';
    gateway.addAccount(email, 'pass123456', '手册学员');
    gateway.seedCloudBank(email, {
      bank_id: 'bank-algo-unbound',
      name: bank.meta.title,
      description: '未绑定手册的自定义题库',
      source_format: 'json',
      created_at_ms: 1000,
      updated_at_ms: 2000,
      data: bank as unknown as Record<string, unknown>,
      revision: 1,
      deleted_at: null,
    });
    gateway.mutateCloudProgressExternally(email, 'builtin-ai-intro', () => ({
      records: { 'qb-c1-ch01': { ok: 1, choice: 0, ts: 100 } },
      fav: {},
      mastery: {},
    }));

    // Sign in on #/, enter #/notes via responsive TopNav / RightSidebar, and verify < 返回
    await gotoRoute(page, '#/');
    await ensureMobileAccountControlsVisible(page);
    await page.getByTestId('auth-open-btn').click();
    await page.getByTestId('auth-account-input').fill(email);
    await page.getByTestId('auth-password-input').fill('pass123456');
    await page.getByTestId('auth-submit-btn').click();
    await expect(page.getByTestId('auth-modal')).toBeHidden();
    await closeMobileSidebar(page);

    // Switch to migrated legacy built-in bank on #/
    const hubSwitcher = page.getByTestId('bank-switcher');
    await hubSwitcher.click();
    const legacyBank = page.getByTestId('bank-switcher-option-builtin-ai-intro');
    await expect(legacyBank).toContainText('335 题');
    await legacyBank.click();

    await clickNav(page, 'notes');
    await expect(page).toHaveURL(/#\/notes$/);
    const backBtn = page.getByTestId('topnav-back-btn');
    await expect(backBtn).toHaveCount(0);

    const reader = page.getByTestId('study-notes-reader');
    await expect(reader).toContainText('人工智能导论期末复习资料');
    await assertNoHorizontalOverflow(page);

    // Mobile drawer coordination: handbook left TOC drawer vs global RightSidebar + Esc preserves back stack
    if (isMobileViewport(page)) {
      await page.getByTestId('study-notes-toc-toggle').click();
      await expect(page.locator('.study-drawer')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('.study-drawer')).toHaveCount(0);
      await expect(page).toHaveURL(/#\/notes$/);

      await openMobileSidebar(page);
      await expect(page.getByTestId('right-sidebar')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
      await expect(page).toHaveURL(/#\/notes$/);
    }

    // Back button returns directly to #/ with zero history pollution
    await clickNav(page, 'hub');
    await expect(page).toHaveURL(/#\/$/);

    // Switch live in same signed-in scope to unbound custom bank -> empty state must NEVER leak legacy AI manual
    await selectWorkbenchOption(hubSwitcher, 'bank-algo-unbound');
    await clickNav(page, 'notes');
    const empty = page.getByTestId('study-notes-empty');
    await expect(empty).toContainText(bank.meta.title);
    await expect(empty).toContainText('当前题库暂未绑定知识点手册');
    await expect(page.locator('main')).not.toContainText('麦卡洛克');
    await expect(page.locator('main')).not.toContainText('QuizHub 使用指南与功能手册');
  });

  test('supports 0-token MD/TXT/DOCX parsing & inline errors, wide mobile tables, Graphite Pro Light/Dark contrast, reload persistence, and .md export', async ({
    page,
  }, testInfo) => {
    const alerts: string[] = [];
    page.on('dialog', (dialog) => {
      alerts.push(dialog.message());
      void dialog.dismiss();
    });

    await seedFixtureBank(page, bank, makeEmptyStore(), { targetHashRoute: '#/notes' });

    // Light & Dark contrast verification on empty state solid button (zero blue, crisp ink)
    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
      const primaryBtn = page.getByTestId('study-notes-empty').locator('.study-button--accent');
      await expect(primaryBtn).toHaveCSS(
        'background-color',
        mode === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 113, 227)',
      );
      await expect(primaryBtn).toHaveCSS(
        'color',
        mode === 'dark' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)',
      );
    }

    // Direct import error resilience (corrupted .docx + empty .txt -> inline error, 0 window.alert)
    await page.getByRole('button', { name: /直接导入笔记/ }).click();
    const workbench = page.getByRole('dialog', { name: '导入知识点手册' });
    await workbench.getByTestId('study-notes-file').setInputFiles({
      name: '损坏文档.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: Buffer.from('corrupted-zip-payload'),
    });
    await expect(workbench.getByTestId('study-notes-import-error')).toContainText('Word (.docx) 解析失败');

    await workbench.getByTestId('study-notes-file').setInputFiles({
      name: '空白.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('   \n  '),
    });
    await expect(workbench.getByTestId('study-notes-import-error')).toContainText('没有可导入');

    // Valid .docx local 0-Token import works cleanly
    const docxBuffer = await buildValidDocxBuffer();
    await workbench.getByTestId('study-notes-file').setInputFiles({
      name: '图论.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: docxBuffer,
    });
    await expect(workbench.getByTestId('study-notes-preview')).toContainText('图论遍历');

    // Fill rich Markdown with LaTeX, wide table, long code line & long URL, save and inspect
    await workbench.getByRole('textbox', { name: 'Markdown 或笔记正文' }).fill(richNotes);
    await expect(workbench.getByTestId('study-notes-preview')).toContainText('操作要点');
    await workbench.getByRole('button', { name: '保存到当前题库' }).click();

    const reader = page.getByTestId('study-notes-reader');
    await expect(reader.getByRole('heading', { name: '算法复习笔记' })).toBeVisible();
    await expect(reader.locator('.katex').first()).toBeVisible();
    await expect(reader.getByRole('table')).toContainText('二叉堆');
    await assertFullLayoutAudit(page, { checkTables: true });

    const toggle = page.getByTestId('study-notes-toc-toggle');
    for (const theme of ['light', 'dark'] as const) {
      await switchThemeMode(page, theme);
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

    // Export .md downloads exact normalized Markdown and reload preserves persisted notes
    const downloadPromise = page.waitForEvent('download');
    await reader.getByRole('button', { name: '导出 .md' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('算法复习笔记.md');
    expect(await readFile((await download.path())!, 'utf8')).toBe(richNotes + '\n');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '算法复习笔记' })).toBeVisible();
    await assertFullLayoutAudit(page, { checkTables: true });

    // Append TXT notes & isolate against QuizHub guide bank
    await page.getByRole('button', { name: '补充或重新导入' }).click();
    const appendModal = page.getByRole('dialog', { name: '导入知识点手册' });
    await appendModal.getByTestId('study-notes-file').setInputFiles({
      name: '补充要点.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('## 补充考点\n\n链表插入需要更新指针。'),
    });
    await appendModal.getByLabel('保存方式').selectOption('append');
    await appendModal.getByRole('button', { name: '保存到当前题库' }).click();
    await expect(page.getByRole('heading', { name: '例题总结' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '补充考点' })).toBeVisible();

    await clickNav(page, 'quiz');
    const bankSwitcher = page.locator('#quiz-bank-switcher');
    const bankId = (await bankSwitcher.getAttribute('value'))!;
    await selectWorkbenchOption(bankSwitcher, 'builtin-quizhub-guide');
    await expect(bankSwitcher).toHaveAttribute('value', 'builtin-quizhub-guide');
    await clickNav(page, 'notes');
    await expect(page.getByRole('heading', { name: 'QuizHub 使用指南与功能手册' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '补充考点' })).toHaveCount(0);

    await clickNav(page, 'quiz');
    await selectWorkbenchOption(bankSwitcher, bankId);
    await expect(bankSwitcher).toHaveAttribute('value', bankId);
    await clickNav(page, 'notes');
    await expect(page.getByRole('heading', { name: '补充考点' })).toBeVisible();
    expect(alerts).toEqual([]);
  });

  test('executes full real AI synthesis lifecycle: 0 calls before trigger, missing-key jump to ApiSettingsModal, abort cancel, think/fence strip, ai_synthesized save & reload persistence', async ({
    page,
    healthTrap,
  }) => {
    let serverCallCount = 0;
    let releaseFirstCall: (() => void) | undefined;
    const chatRequests: Array<{ model: string; bodyText: string }> = [];

    const llm = await installMockLlm(page, {
      customHandler: async ({ body }, route) => {
        serverCallCount += 1;
        chatRequests.push({
          model: String(body.model ?? ''),
          bodyText: JSON.stringify(body.messages ?? []),
        });
        if (serverCallCount === 1) {
          // Hold first request open so test can verify AbortController cancel button
          await new Promise<void>((resolve) => {
            releaseFirstCall = resolve;
            setTimeout(resolve, 4_000);
          });
        }
        try {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              model: body.model ?? 'mock-study-model',
              choices: [
                {
                  message: {
                    content: [
                      '<think>先按高频考点与对比梳理结构。</think>',
                      '```markdown',
                      '# 动态规划复习手册',
                      '',
                      '## 最优子结构与状态转移',
                      '满足最优子结构与无后效性的问题可使用状态转移方程求解。',
                      '',
                      '### 常见易错点',
                      '注意初始化边界与滚动数组遍历方向。',
                      '```',
                    ].join('\n'),
                  },
                },
              ],
            }),
          });
        } catch {
          // Request may already be aborted by the user clicking cancel
        }
        return true;
      },
    });

    await seedFixtureBank(page, bank, makeEmptyStore(), { targetHashRoute: '#/notes' });

    await page.getByRole('button', { name: /AI 整理复习资料/ }).click();
    const workbench = page.getByRole('dialog', { name: '导入知识点手册' });
    await expect(workbench.getByTestId('study-notes-ai-notice')).toContainText('消耗额度');

    const rawMaterial = '动态规划要求最优子结构与无后效性，背包问题需要注意逆序遍历压缩空间。';
    await workbench.getByRole('textbox', { name: '复习资料' }).fill(rawMaterial);
    await workbench.getByTestId('study-notes-ai-preference').fill('突出易错点');
    expect(llm.requests).toHaveLength(0);

    // 1. Click generate without API key -> 0 LLM calls, inline CTA shown, opens ApiSettingsModal above workbench
    await workbench.getByTestId('study-notes-ai-generate').click();
    expect(llm.requests).toHaveLength(0);
    await expect(workbench.getByTestId('study-notes-missing-key')).toBeVisible();
    await workbench.getByTestId('study-notes-open-api-settings').click();

    const apiModal = page.getByTestId('api-settings-modal');
    await expect(apiModal).toBeVisible();
    await page.getByTestId('api-preset-custom').click();
    await page.getByTestId('api-input-baseurl').fill(MOCK_API_BASE);
    await page.getByTestId('api-input-key').fill('sk-study-notes-e2e');
    await page.getByTestId('api-input-model').fill('mock-study-model');
    await page.getByTestId('api-btn-save').click();
    await expect(apiModal).toBeHidden();

    // Workbench retains pasted material & preference and clears missing-key banner automatically
    await expect(workbench.getByTestId('study-notes-missing-key')).toHaveCount(0);
    await expect(workbench.getByRole('textbox', { name: '复习资料' })).toHaveValue(rawMaterial);

    // 2. Trigger AI synthesis -> click cancel mid-flight -> aborts without writing draft
    healthTrap.allowUrlOnce(`${MOCK_API_BASE}/chat/completions`);
    await workbench.getByTestId('study-notes-ai-generate').click();
    await expect(workbench.getByTestId('study-notes-ai-cancel')).toBeVisible();
    await workbench.getByTestId('study-notes-ai-cancel').click();
    if (releaseFirstCall) {
      releaseFirstCall();
    }
    await expect(workbench.getByTestId('study-notes-ai-cancel')).toHaveCount(0);
    await expect(workbench.getByTestId('study-notes-preview')).not.toContainText('最优子结构');
    await expect(workbench.getByRole('textbox', { name: '复习资料' })).toHaveValue(rawMaterial);

    // 3. Re-generate -> strips <think> & outer code fence, previews outline, persists sourceType='ai_synthesized'
    await workbench.getByTestId('study-notes-ai-generate').click();
    const preview = workbench.getByTestId('study-notes-preview');
    await expect(preview).toContainText('动态规划复习手册');
    await expect(preview).toContainText('最优子结构与状态转移');
    await expect(preview).toContainText('常见易错点');
    expect(chatRequests.at(-1)?.model).toBe('mock-study-model');
    expect(chatRequests.at(-1)?.bodyText).toContain('突出易错点');

    await workbench.getByRole('button', { name: '保存到当前题库' }).click();
    const reader = page.getByTestId('study-notes-reader');
    await expect(reader).toContainText('动态规划复习手册');
    await expect(reader).not.toContainText('<think>');

    const storedSourceType = await page.evaluate(() => {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k?.includes('quizhub:study-notes:v1')) {
          const val = localStorage.getItem(k);
          if (val?.includes('动态规划复习手册')) {
            return (JSON.parse(val) as { sourceType?: string }).sourceType ?? null;
          }
        }
      }
      return null;
    });
    expect(storedSourceType).toBe('ai_synthesized');

    // Reload preserves the AI-synthesized study manual
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '动态规划复习手册' })).toBeVisible();
    await expect(page.getByTestId('study-notes-reader')).toContainText('注意初始化边界与滚动数组遍历方向。');
    await assertFullLayoutAudit(page);
  });
});
