import { assertFullLayoutAudit } from './helpers/audit';
import { FIXTURE_BANK, seedFixtureBank } from './helpers/fixtureBank';
import { expect, test } from './helpers/fixtures';
import { installMockLlm, seedGuestApiConfig } from './helpers/mockLlm';
import {
  gotoRoute,
  openQuizImportWorkbench,
  quizImportDialog,
  switchThemeMode,
} from './helpers/selectors';
import { makeEmptyStore } from './helpers/storage';

const SAMPLE_QUIZ_JSON = JSON.stringify(
  {
    title: '秒导 JSON 测试题库',
    questions: [
      {
        type: 'choice',
        chapter: 1,
        stem: '以下哪项属于无损耗本地结构化导入的格式？',
        options: ['CSV 表格', '扫描版图片', '手写照片', '无大纲录音'],
        answer: 0,
        explain: '结构化 Excel / CSV / JSON 支持 0 Token 秒导。',
      },
      {
        type: 'tf',
        chapter: 1,
        stem: '在 QuizHub 中，标准 JSON 导入不需要消耗 AI Token。',
        answer: true,
      },
    ],
  },
  null,
  2,
);

const SAMPLE_NOTES_MD = [
  '# 操作系统存储管理讲义',
  '## 页式虚拟存储',
  '页表记录逻辑页号到物理帧号的映射关系，TLB 快表利用局部性原理加速地址变换。',
].join('\n\n');

test.describe('QuizImport 2-Tab Information Architecture, My Banks Master-Detail & Smart Auto-Routing', () => {
  test('keeps topbar minimal (2 tabs), embeds practice in My Banks with back button, and auto-routes files & text across light/dark', async ({
    page,
  }) => {
    const longBankName = '超长自定义名称数据结构与算法期末全真模拟强化训练专用题库（含解析版）';
    const longBank = structuredClone(FIXTURE_BANK);
    longBank.meta.title = longBankName;

    await seedGuestApiConfig(page);
    const mockLlm = await installMockLlm(page);
    await seedFixtureBank(page, longBank, makeEmptyStore(), { targetHashRoute: '#/' });

    for (const mode of ['light', 'dark'] as const) {
      await switchThemeMode(page, mode);
      await openQuizImportWorkbench(page);
      const dialog = quizImportDialog(page);
      await expect(dialog).toBeVisible();

      // 1. Topbar has ONLY 2 static tabs — never renders qi-tab-material or dynamic qi-tab-practice
      const tabs = dialog.locator('[role="tablist"] [role="tab"]');
      await expect(tabs).toHaveCount(2);
      await expect(tabs.nth(0)).toHaveText('导入与整理');
      await expect(tabs.nth(1)).toContainText('我的题库');
      await expect(dialog.getByTestId('qi-tab-practice')).toHaveCount(0);
      await expect(dialog.getByTestId('qi-tab-material')).toHaveCount(0);
      await assertFullLayoutAudit(page);

      // 2. Unified hub initial dropzone -> 0 LLM requests -> upload .json auto-routes to structured preview (no bg capsule)
      await expect(dialog.getByTestId('unified-import-hub')).toBeVisible();
      await expect(dialog.getByTestId('unified-import-dropzone')).toContainText(
        '支持 Excel / CSV / JSON（本地秒导）· PPT / PDF / Word / 图片 / TXT / Markdown（AI 智能整理）',
      );
      await expect(dialog.getByTestId('btn-download-xlsx-tpl')).toBeVisible();
      await expect(dialog.getByTestId('btn-download-txt-tpl')).toBeVisible();

      await dialog.getByTestId('bank-import-file-input').setInputFiles({
        name: 'fast-quiz.json',
        mimeType: 'application/json',
        buffer: Buffer.from(SAMPLE_QUIZ_JSON, 'utf-8'),
      });
      await expect(dialog.getByTestId('import-preview')).toBeVisible();
      await expect(dialog.getByTestId('preview-summary')).toContainText('可入库 2 题');
      await expect(page.getByTestId('bg-import-capsule')).toHaveCount(0);
      expect(mockLlm.requests).toHaveLength(0);

      // Reselect resets back to unified dropzone cleanly
      await dialog.getByTestId('import-reselect-btn').click();
      await expect(dialog.getByTestId('unified-import-dropzone')).toBeVisible();

      // 3. Upload .md -> auto-routes to 6B-2 MaterialImportPanel with dual outputs and mode hints
      await dialog.getByTestId('bank-import-file-input').setInputFiles({
        name: '存储管理.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from(SAMPLE_NOTES_MD, 'utf-8'),
      });
      const materialPanel = dialog.getByTestId('material-import-panel');
      await expect(materialPanel).toBeVisible();
      await expect(materialPanel.getByTestId('material-estimate')).toContainText('预计分 1 段调用 API');
      await expect(materialPanel.getByLabel('整理为刷题题库')).toBeChecked();
      await expect(materialPanel.getByLabel('同时整理为知识点手册')).toBeChecked();
      await expect(materialPanel.getByTestId('material-mode-hint')).toBeVisible();
      await assertFullLayoutAudit(page);

      // Reselect resets cleanly
      await materialPanel.getByTestId('import-reselect-btn').click();
      await expect(dialog.getByTestId('unified-import-dropzone')).toBeVisible();

      // 4. Switch to paste mode: JSON auto-routes to structured preview; messy text auto-routes to AI material
      await dialog.getByTestId('import-tab-paste').click();
      await dialog.getByTestId('import-paste-textarea').fill(SAMPLE_QUIZ_JSON);
      await dialog.getByTestId('unified-paste-continue').click();
      await expect(dialog.getByTestId('import-preview')).toBeVisible();
      await dialog.getByTestId('import-reselect-btn').click();

      await dialog.getByTestId('import-tab-paste').click();
      await dialog.getByTestId('import-paste-textarea').fill('离散数学图论复习提纲：欧拉回路存在当且仅当每个顶点度数为偶数。');
      await dialog.getByTestId('unified-paste-continue').click();
      await expect(dialog.getByTestId('material-import-panel')).toBeVisible();
      await expect(dialog.getByTestId('material-estimate')).toContainText('已解析 1 份资料');

      // 5. My Banks Master-Detail: click bank card -> enter level-2 practice subview -> back-to-my-banks-btn returns to list
      await dialog.getByTestId('qi-tab-banks').click();
      await expect(dialog.getByTestId('bank-list')).toBeVisible();
      const targetCard = dialog.getByTestId('bank-card-e2e-fixture-bank');
      await expect(targetCard).toContainText(longBankName);
      await targetCard.click();

      await expect(dialog.getByTestId('qi-practice-home')).toBeVisible();
      const backBtn = dialog.getByTestId('back-to-my-banks-btn');
      await expect(backBtn).toBeVisible();
      await expect(dialog.getByTestId('qi-open-wrong')).toBeVisible();
      await expect(dialog.getByTestId('qi-open-fav')).toBeVisible();
      await assertFullLayoutAudit(page);

      await backBtn.click();
      await expect(dialog.getByTestId('bank-list')).toBeVisible();
      await expect(dialog.getByTestId('qi-practice-home')).toHaveCount(0);

      await dialog.getByTestId('btn-close-quiz-import').click();
      await expect(dialog).toHaveCount(0);
    }

    await gotoRoute(page, '#/quiz');
    await assertFullLayoutAudit(page);
  });
});
