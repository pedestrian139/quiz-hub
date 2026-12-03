import type { Page } from '@playwright/test';
import { assertNoHorizontalOverflow } from './helpers/audit';
import { installAuthGateway } from './helpers/authGateway';
import { expect, test } from './helpers/fixtures';
import { API_CONFIG_STORAGE_KEY, buildDefaultApiConfig, installMockLlm, seedGuestApiConfig, type MockLlmHandler } from './helpers/mockLlm';
import { clickNav, gotoRoute, openMobileSidebar, openQuizImportWorkbench, switchThemeMode } from './helpers/selectors';

const chapter = '光的传播';
const notesContent = '## 光的传播\n### 要点\n光在均匀介质中沿直线传播。';
const twoFiles = [
  { name: '光学讲义.md', mimeType: 'text/markdown', buffer: Buffer.from('# 光学\n' + '光沿直线传播。'.repeat(380)) },
  { name: '复习资料.txt', mimeType: 'text/plain', buffer: Buffer.from('直线传播示例。'.repeat(340)) },
];

function holdRequest() {
  let release = () => {};
  const until = new Promise<void>((resolve) => { release = resolve; });
  return { until, release };
}

function mockMaterial(handler?: (stage: 'quiz' | 'notes' | 'outline', index: number) => Promise<string | undefined>): MockLlmHandler {
  const counts = { quiz: 0, notes: 0, outline: 0 };
  return async ({ body }, route) => {
    const system = body.messages?.[0]?.content ?? '';
    const stage = system.includes('制定共用目录') ? 'outline' : system.includes('只输出 JSON 数组') ? 'quiz' : 'notes';
    const index = ++counts[stage];
    const replacement = await handler?.(stage, index);
    const content = replacement ?? (stage === 'outline' ? JSON.stringify({ chapters: [chapter] })
      : stage === 'notes' ? notesContent
      : JSON.stringify([{ type: 'boolean', stem: `第 ${index} 段光学判断题`, options: [], answer: true, analysis: '它沿直线传播。', chapter }]));
    await route.fulfill({ json: { choices: [{ message: { content } }] } }).catch(() => undefined);
    return true;
  };
}

async function prepare(page: Page) {
  await openQuizImportWorkbench(page);
  await page.getByTestId('qi-tab-material').click();
  await page.getByTestId('material-file-input').setInputFiles(twoFiles);
  await expect(page.getByTestId('material-estimate')).toContainText('预计分 2 段调用 API');
  await expect(page.getByLabel('整理为刷题题库')).toBeChecked();
  await expect(page.getByLabel('同时整理为知识点手册')).toBeChecked();
  await page.getByLabel('任务标题').fill('光学背景任务');
}

async function start(page: Page) {
  await page.getByRole('button', { name: '开始后台整理' }).click();
  await expect(page.getByTestId('material-import-progress')).toBeVisible();
}

async function assertImported(page: Page, name: string) {
  await expect(page.getByTestId('bg-import-capsule')).toHaveCount(0);
  await expect(page.getByTestId('quiz-import-dialog')).toHaveCount(0);
  await expect(page.getByText(`已将整理结果保存到《${name}》`)).toBeVisible();
  await clickNav(page, 'notes');
  await expect(page.getByText('光在均匀介质中沿直线传播。')).toBeVisible();
  await page.getByRole('button', { name: '刷本章题：光的传播' }).click();
  await expect(page.getByText(/光学判断题|校对后的判断题/)).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} · 最小化后继续，取消终止或保留半成品，再审核双入库`, async ({ page, healthTrap }) => {
    const gate = holdRequest();
    const startupMaterialRequests: string[] = [];
    page.on('request', (request) => {
      if (/GlobalMaterialImport|MaterialImportPanel|pdf\.worker|jszip\.min/.test(request.url())) {
        startupMaterialRequests.push(request.url());
      }
    });
    await seedGuestApiConfig(page);
    const api = await installMockLlm(page, { customHandler: mockMaterial(async (stage, index) => {
      if (stage === 'quiz' && index === 2) await gate.until;
      return undefined;
    }) });
    await gotoRoute(page, '#/quiz');
    await switchThemeMode(page, theme);
    expect(startupMaterialRequests).toEqual([]);
    await prepare(page);
    expect(api.requests).toHaveLength(0);
    const startButton = page.getByRole('button', { name: '开始后台整理' });
    await page.getByLabel('整理为刷题题库').uncheck();
    await page.getByLabel('同时整理为知识点手册').uncheck();
    await expect(startButton).toBeDisabled();
    await page.getByLabel('整理为刷题题库').check();
    await page.getByLabel('同时整理为知识点手册').check();
    await start(page);
    const progress = page.getByTestId('material-import-progress');
    await expect(progress).toContainText('已完成 1/2 段');
    await progress.getByRole('button', { name: '终止整理' }).click();
    const abort = page.getByTestId('material-abort-dialog');
    await expect(abort).toContainText('Token');
    await expect(abort).toContainText('不返还');
    await abort.getByRole('button', { name: '继续整理' }).click();

    await page.keyboard.press('Escape');
    const capsule = page.getByTestId('bg-import-capsule');
    await expect(capsule).toContainText('正在整理资料 · 1/2 段');
    await clickNav(page, 'notes');
    await expect(capsule).toBeVisible();
    await clickNav(page, 'quiz');
    await capsule.getByTestId('bg-capsule-abort-btn').click();
    await expect(abort).toContainText('不返还');
    await assertNoHorizontalOverflow(page);
    healthTrap.allowUrlOnce('/v1/chat/completions');
    const cancelled = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/v1/chat/completions'));
    await abort.getByRole('button', { name: '终止并保留已完成内容' }).click();
    expect((await cancelled).failure()?.errorText).toBe('net::ERR_ABORTED');
    gate.release();

    const review = page.getByTestId('material-review');
    await expect(review).toContainText('题目预览 · 1 题');
    await expect(review).toContainText('知识点手册预览');
    await review.getByRole('button', { name: '校对', exact: true }).click();
    await review.getByLabel('题干').fill('校对后的判断题');
    await review.getByLabel('新题库名称').fill('只保存已完成的光学资料');
    await review.getByRole('button', { name: '确认入库' }).click();
    await assertImported(page, '只保存已完成的光学资料');
  });

  test(`${theme} · 三次失败主动提示，重试成功后从完成胶囊审核入库`, async ({ page }) => {
    await seedGuestApiConfig(page);
    let failures = 0;
    await installMockLlm(page, { customHandler: mockMaterial(async (stage) => {
      if (stage === 'quiz' && failures < 3) {
        failures++;
        return '无法解析为题目数组';
      }
      return undefined;
    }) });
    await gotoRoute(page, '#/quiz');
    await switchThemeMode(page, theme);
    await prepare(page);
    await start(page);
    await page.getByTestId('btn-close-quiz-import').click();
    const interrupted = page.getByTestId('material-interrupted-dialog');
    await expect(interrupted).toContainText('模型返回的 JSON 无法解析');
    expect(failures).toBe(3);
    await interrupted.getByRole('button', { name: '重试失败段' }).click();
    const capsule = page.getByTestId('bg-import-capsule');
    await expect(capsule).toHaveAttribute('data-state', 'completed');
    await expect(capsule).toContainText('2 题 + 1 章手册');
    await expect(capsule.locator('.material-capsule__dot')).toHaveCSS('background-color',
      theme === 'dark' ? 'rgb(48, 209, 88)' : 'rgb(52, 199, 89)');
    await assertNoHorizontalOverflow(page);
    await capsule.getByRole('button', { name: /点击审核入库/ }).click();
    const review = page.getByTestId('material-review');
    await expect(review).toContainText('题目预览 · 2 题');
    await review.getByRole('button', { name: '删除第 2 题' }).click();
    await expect(review).toContainText('题目预览 · 1 题');
    await review.getByRole('button', { name: '确认入库' }).click();
    await assertImported(page, '光学背景任务');
  });
}

test('刷新后恢复已持久化的断点并跳过生成过的阶段', async ({ page }) => {
  await seedGuestApiConfig(page);
  let secondChunkAttempts = 0;
  const api = await installMockLlm(page, { customHandler: mockMaterial(async (stage, index) => {
    if (stage === 'quiz' && index > 1 && secondChunkAttempts++ < 3) return '无效结果';
    return undefined;
  }) });
  await gotoRoute(page, '#/quiz');
  await prepare(page);
  await start(page);
  const interrupted = page.getByTestId('material-interrupted-dialog');
  await expect(interrupted).toContainText('已完成 1/2 段');
  await page.reload();
  await expect(interrupted).toContainText('已完成 1/2 段');
  const before = api.requests.length;
  await interrupted.getByRole('button', { name: '重试失败段' }).click();
  await expect(page.getByTestId('bg-import-capsule')).toHaveAttribute('data-state', 'completed');
  expect(api.requests.length - before).toBe(2);
  await assertNoHorizontalOverflow(page);
});

test('登录后追加到原题库，按同一题库 ID 同步题目与手册', async ({ page }) => {
  test.skip(process.env.PW_AUTH_DISABLED === '1', 'Requires the test Supabase gateway');
  const gateway = await installAuthGateway(page);
  const account = gateway.addAccount('material@example.com', 'pass123456', '资料整理测试');
  await page.addInitScript(({ key, config }) => {
    sessionStorage.setItem(key, JSON.stringify({ ...config, accountTabOnly: true }));
  }, {
    key: `${API_CONFIG_STORAGE_KEY}:account:${account.user_id}`,
    config: buildDefaultApiConfig({ storageScope: 'session' }),
  });
  await installMockLlm(page, { customHandler: mockMaterial() });
  await gotoRoute(page, '#/quiz');
  await openMobileSidebar(page);
  await page.getByTestId('auth-open-btn').click();
  await page.getByTestId('auth-account-input').fill('material@example.com');
  await page.getByTestId('auth-password-input').fill('pass123456');
  await page.getByTestId('auth-submit-btn').click();
  await expect(page.getByTestId('auth-modal')).toBeHidden();

  await openQuizImportWorkbench(page);
  await page.getByTestId('qi-tab-banks').click();
  await page.getByTestId('btn-new-bank').click();
  await page.getByTestId('new-bank-name').fill('原光学题库');
  await page.getByTestId('new-bank-starter-stem').fill('原有练习题');
  await page.getByTestId('btn-create-bank-submit').click();
  await expect.poll(() => gateway.getCloudBanks('material@example.com').length).toBe(1);
  const target = gateway.getCloudBanks('material@example.com')[0].bank_id;
  await page.getByTestId('btn-close-quiz-import').click();
  await expect(page.getByTestId('quiz-import-dialog')).toHaveCount(0);

  await prepare(page);
  await page.getByRole('button', { name: '开始后台整理' }).click();
  const review = page.getByTestId('material-review');
  await review.getByLabel('目标题库').selectOption(target);
  const noteWrite = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/rest/v1/study_notes' && response.request().method() === 'POST');
  await review.getByRole('button', { name: '确认入库' }).click();
  const noteResponse = await noteWrite;
  expect(noteResponse.status()).toBe(201);
  expect(noteResponse.request().postDataJSON()).toEqual([expect.objectContaining({
    user_id: account.user_id, bank_id: target, content: expect.stringMatching(/## 光的传播\s+### 要点\s+光在均匀介质中沿直线传播。/),
  })]);
  await expect.poll(() => gateway.getCloudBanks('material@example.com')).toEqual([
    expect.objectContaining({
      bank_id: target,
      data: expect.objectContaining({ questions: [
        expect.objectContaining({ stem: '原有练习题' }),
        expect.objectContaining({ stem: '第 1 段光学判断题' }),
        expect.objectContaining({ stem: '第 2 段光学判断题' }),
      ] }),
    }),
  ]);
  await assertImported(page, '原光学题库');
});
