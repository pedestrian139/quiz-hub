import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LlmApiError,
  MAX_STUDY_NOTES_INPUT_LENGTH,
  createDefaultApiConfig,
  saveApiConfig,
  synthesizeStudyNotes,
} from '../../src/services';

const input = { bankName: '数据结构', rawText: '栈后进先出。队列先进先出。', preference: '考前高频速记' };
const scope = 'account:study-notes';

function configureApi() {
  saveApiConfig({
    ...createDefaultApiConfig(),
    baseUrl: 'https://llm.example.test/v1',
    apiKey: 'test-key',
    model: 'test-model',
  }, scope);
}

function completion(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
}

describe('study notes AI service', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('requires an explicit call and uses the active scope config and requested preference', async () => {
    const body = '# 数据结构\n\n## 栈和队列\n\n### 易错点\n栈后进先出。';
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(completion(body));
    vi.stubGlobal('fetch', fetchMock);
    configureApi();
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(synthesizeStudyNotes(input, { practiceScope: scope })).resolves.toBe(`${body}\n`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, request] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://llm.example.test/v1/chat/completions');
    expect(request?.headers).toMatchObject({ Authorization: 'Bearer test-key' });
    const payload = JSON.parse(String(request?.body));
    expect(payload).toMatchObject({
      model: 'test-model',
      messages: [
        { role: 'system', content: expect.stringContaining('Markdown') },
        { role: 'user', content: expect.stringContaining(input.rawText) },
      ],
    });
    expect(payload.messages[1].content).toContain(input.bankName);
    expect(payload.messages[1].content).toContain(input.preference);
  });

  it('strips model reasoning and its outer wrapper while keeping internal code fences', async () => {
    configureApi();
    const markdown = '## 栈\n\n```js\nstack.pop();\n```\n\n### 易错点\n空栈检查。';
    const wrapped = ['<THINK>推理过程</THINK>', '```markdown', markdown, '```'].join('\n');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(completion(wrapped)));
    await expect(synthesizeStudyNotes(input, { practiceScope: scope })).resolves.toBe(`${markdown}\n`);
  });

  it('does not use the configured key of another scope', async () => {
    configureApi();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = synthesizeStudyNotes(input, { practiceScope: 'account:different' });
    await expect(result).rejects.toBeInstanceOf(LlmApiError);
    await expect(result).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports empty or overlong source text before fetching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(synthesizeStudyNotes({ ...input, rawText: ' \n ' })).rejects.toThrow(/复习资料/);
    await expect(synthesizeStudyNotes({ ...input, rawText: '字'.repeat(MAX_STUDY_NOTES_INPUT_LENGTH + 1) })).rejects.toThrow(/超长|上限/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not fetch when already aborted and cancels an in-flight request', async () => {
    configureApi();
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((_url, request) =>
      new Promise((_resolve, reject) => {
        request?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const result = synthesizeStudyNotes(input, { signal: controller.signal, practiceScope: scope });
    const rejection = expect(result).rejects.toMatchObject({ code: 'ABORTED' });
    controller.abort();
    await rejection;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await expect(synthesizeStudyNotes(input, { signal: controller.signal, practiceScope: scope })).rejects.toMatchObject({ code: 'ABORTED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports invalid model output instead of returning reasoning or unstructured text', async () => {
    configureApi();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(completion('<think>仅有推理</think>')).mockResolvedValueOnce(completion('只有正文')));
    await expect(synthesizeStudyNotes(input, { practiceScope: scope })).rejects.toMatchObject({ code: 'PARSE_ERROR' });
    await expect(synthesizeStudyNotes(input, { practiceScope: scope })).rejects.toMatchObject({ code: 'PARSE_ERROR' });
  });
});
