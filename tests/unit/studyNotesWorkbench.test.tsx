import JSZip from 'jszip';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeScope } from '../../src/core/practiceScope';
import { exportStudyNoteAsMarkdown, parseStudyNoteFile } from '../../src/core/studyNotesParser';
import { StudyNotesImport } from '../../src/features/study-notes/StudyNotesImport';
import { StudyNotesView } from '../../src/features/study-notes/StudyNotesView';
import {
  buildManualStudyNoteDraft,
  mergeAppendedStudyNote,
  splitStudyNoteSections,
} from '../../src/features/study-notes/studyNotesAdapter';
import { PracticeScopeContext } from '../../src/hooks/practiceScope';
import {
  createDefaultApiConfig,
  MAX_STUDY_NOTES_INPUT_LENGTH,
  saveApiConfig,
} from '../../src/services';
import { saveStudyNote } from '../../src/utils/useStudyNotes';

const customBank = { id: 'bank-a', name: '数据结构', builtin: false };
const otherBank = { id: 'bank-b', name: '人工智能导论', builtin: false };
const legacyBank = { id: 'builtin-ai-intro', name: '人工智能导论', builtin: true };
const guideBank = { id: 'builtin-quizhub-guide', name: 'QuizHub 使用引导示例题库', builtin: true };

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('study notes 5C integration & workbench', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    sessionStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('delegates section splitting, duplicate slugs, and append merging cleanly to 5A parser', () => {
    const markdown = ['前言', '# 手册', '## 重名 ##', '### 重名', '```sh', '## 注释', '```'].join('\n');
    const sections = splitStudyNoteSections(markdown);
    expect(sections.flatMap(({ heading }) => (heading ? [heading] : []))).toMatchObject([
      { level: 1, slug: '手册', title: '手册', label: '手册' },
      { level: 2, slug: '重名', title: '重名', label: '重名' },
      { level: 3, slug: '重名-2', title: '重名', label: '重名' },
    ]);
    expect(sections[sections.length - 1]?.body).toContain('## 注释');

    const draft = buildManualStudyNoteDraft('\uFEFF\r\n## 核心\r\n内容', '默认标题');
    expect(draft).toMatchObject({
      title: '默认标题',
      markdown: '## 核心\n内容\n',
      sourceType: 'manual_import',
    });

    const appended = mergeAppendedStudyNote(
      { title: '已有手册', markdown: '# 已有手册\n\n第一节' },
      { markdown: '## 新增章节\n\n第二节', sourceType: 'ai_synthesized' },
    );
    expect(appended).toEqual({
      title: '已有手册',
      markdown: '# 已有手册\n\n第一节\n\n---\n\n## 新增章节\n\n第二节\n',
      sourceType: 'ai_synthesized',
    });

    expect(exportStudyNoteAsMarkdown({ title: '../导出:笔记', markdown: '## 考点\n\n正文' })).toEqual({
      filename: '导出-笔记.md',
      content: '# ../导出:笔记\n\n## 考点\n\n正文\n',
    });
  });

  it('wires StudyNotesView to real 5A storage, legacy migration, and strict bank/scope isolation', () => {
    root = createRoot(container);
    const renderView = (bank: typeof customBank, scope: PracticeScope) => {
      act(() => {
        root!.render(
          <PracticeScopeContext.Provider value={scope}>
            <StudyNotesView bank={bank} />
          </PracticeScopeContext.Provider>,
        );
      });
    };

    // Unbound custom bank named "人工智能导论" must still show empty state (no legacy leak)
    renderView(otherBank, 'account:user1');
    expect(container.querySelector('[data-testid="study-notes-empty"]')?.textContent).toContain('人工智能导论');

    // Built-in legacy AI bank automatically migrates via 5A
    renderView(legacyBank, 'account:user1');
    expect(container.querySelector('[data-testid="study-notes-reader"]')?.textContent).toContain('人工智能导论期末复习资料');

    // Switching back to custom bank clears reader immediately with zero leftover
    renderView(customBank, 'account:user1');
    expect(container.querySelector('[data-testid="study-notes-empty"]')?.textContent).toContain('数据结构');

    // Save note under account:user1 and verify account:user2 stays isolated
    act(() => {
      saveStudyNote(customBank.id, { title: '树与图', markdown: '# 树与图\n\n## 遍历\nDFS/BFS', sourceType: 'manual_import' }, 'account:user1');
    });
    expect(container.querySelector('[data-testid="study-notes-reader"]')?.textContent).toContain('树与图');

    renderView(customBank, 'account:user2');
    expect(container.querySelector('[data-testid="study-notes-empty"]')).not.toBeNull();

    // Guide bank falls back to bundled guide when unbound
    renderView(guideBank, 'account:user2');
    expect(container.querySelector('[data-testid="study-notes-reader"]')?.textContent).toContain('QuizHub 使用指南');
  });

  it('parses real DOCX via 5A and displays inline errors on invalid files without window.alert', async () => {
    const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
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
      `<w:styles xmlns:w="${namespace}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
    );
    zip.file(
      'word/document.xml',
      `<w:document xmlns:w="${namespace}"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Word 手册</w:t></w:r></w:p><w:p><w:r><w:t>正文</w:t></w:r></w:p></w:body></w:document>`,
    );
    const docxFile = Object.assign(new File([], '课堂文档.docx'), {
      arrayBuffer: () => zip.generateAsync({ type: 'arraybuffer' }),
    });
    await expect(parseStudyNoteFile(docxFile)).resolves.toMatchObject({
      title: 'Word 手册',
      markdown: '# Word 手册\n\n正文\n',
    });

    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    root = createRoot(container);
    act(() => {
      root!.render(
        <StudyNotesImport
          bank={customBank}
          scope="account:u1"
          existing={null}
          initialTab="direct"
          onClose={() => {}}
          onSave={() => {}}
        />,
      );
    });

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="study-notes-file"]')!;
    const badFile = Object.assign(new File(['not-a-zip'], 'broken.docx'), {
      arrayBuffer: async () => new TextEncoder().encode('not-a-zip').buffer,
    });
    Object.defineProperty(input, 'files', { value: [badFile], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
    });

    expect(alertSpy).not.toHaveBeenCalled();
    expect(document.body.querySelector('[data-testid="study-notes-import-error"]')?.textContent).toContain('Word');
  });

  it('handles missing key jump, overlong guard, real AI synthesis, and AbortController cancellation', async () => {
    const scope = 'account:ai-notes';
    const onOpenApiSettings = vi.fn();
    const onSave = vi.fn();
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    root = createRoot(container);
    act(() => {
      root!.render(
        <StudyNotesImport
          bank={customBank}
          scope={scope}
          existing={null}
          initialTab="ai"
          onClose={() => {}}
          onSave={onSave}
          onOpenApiSettings={onOpenApiSettings}
        />,
      );
    });

    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea')!;
    const overlongText = '知'.repeat(MAX_STUDY_NOTES_INPUT_LENGTH + 1);
    act(() => {
      setInputValue(textarea, overlongText);
    });
    const genBtn = () => document.body.querySelector<HTMLButtonElement>('[data-testid="study-notes-ai-generate"]')!;

    // 1. Overlength guard blocks with 0 LLM requests and preserves textarea
    act(() => {
      genBtn().click();
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.body.querySelector('[data-testid="study-notes-import-error"]')?.textContent).toContain('超长');
    expect(textarea.value).toBe(overlongText);

    // 2. Missing API key renders inline CTA with 0 requests and preserves input
    act(() => {
      setInputValue(textarea, '栈是后进先出结构，队列是先进先出结构。');
    });
    act(() => {
      genBtn().click();
    });
    expect(fetchMock).not.toHaveBeenCalled();
    const jumpBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="study-notes-open-api-settings"]');
    expect(jumpBtn).not.toBeNull();
    act(() => {
      jumpBtn!.click();
    });
    expect(onOpenApiSettings).toHaveBeenCalledTimes(1);
    expect(textarea.value).toBe('栈是后进先出结构，队列是先进先出结构。');

    // 3. Configure key -> missing-key prompt disappears; click cancel aborts real AbortSignal
    let capturedSignal: AbortSignal | undefined;
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          capturedSignal = init?.signal ?? undefined;
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    );

    act(() => {
      saveApiConfig(
        {
          ...createDefaultApiConfig(),
          baseUrl: 'https://llm.example.test/v1',
          apiKey: 'sk-study-notes',
          model: 'mock-study-model',
        },
        scope,
      );
    });
    expect(document.body.querySelector('[data-testid="study-notes-missing-key"]')).toBeNull();

    act(() => {
      genBtn().click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const cancelBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="study-notes-ai-cancel"]')!;
    expect(cancelBtn).not.toBeNull();
    await act(async () => {
      cancelBtn.click();
      await flushMicrotasks();
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(textarea.value).toBe('栈是后进先出结构，队列是先进先出结构。');

    // 4. Retry succeeds and saves ai_synthesized record
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '<think>整理思路</think>\n```markdown\n# 栈与队列\n\n## 核心定义\n栈后进先出。\n```',
              },
            },
          ],
        }),
      ),
    );
    await act(async () => {
      genBtn().click();
      await flushMicrotasks();
    });
    expect(document.body.querySelector('[data-testid="study-notes-preview"]')?.textContent).toContain('核心定义');
    const saveBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('保存到当前题库'),
    )!;
    act(() => {
      saveBtn.click();
    });
    expect(onSave).toHaveBeenCalledWith({
      title: '栈与队列',
      markdown: '# 栈与队列\n\n## 核心定义\n栈后进先出。\n',
      sourceType: 'ai_synthesized',
    });
  });
});
