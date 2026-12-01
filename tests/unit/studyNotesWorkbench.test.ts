import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStudyNoteDraft,
  downloadStudyNote,
  localStudyNotesAdapter,
  parseStudyNoteSections,
} from '../../src/features/study-notes/studyNotesAdapter';

const first = { id: 'bank-a', name: '第一题库', scope: 'account:a' } as const;
const second = { ...first, id: 'bank-b', name: '人工智能导论' };

describe('study notes workbench adapter', () => {
  beforeEach(() => localStorage.clear());

  it('keeps notes scoped to the selected bank and account', () => {
    const draft = createStudyNoteDraft('# 第一份手册\n\n## 知识点\n资料内容', '回退标题');
    const document = localStudyNotesAdapter.save(first, draft);
    expect(localStudyNotesAdapter.load(first)).toEqual(document);
    expect(localStudyNotesAdapter.load(second)).toBeNull();
    expect(localStudyNotesAdapter.load({ ...first, scope: 'account:b' })).toBeNull();
    expect(localStudyNotesAdapter.load({ ...first, scope: 'legacy-guest' })).toBeNull();
    expect(localStudyNotesAdapter.load({ ...first, id: 'builtin-quizhub-guide' })?.title).toContain('QuizHub 使用指南');
  });

  it('gives repeated headings separate anchors and skips fenced fake headings', () => {
    const markdown = ['前言', '# 手册', '## 重名', '### 重名', '```sh', '## 注释', '```'].join('\n');
    const sections = parseStudyNoteSections(markdown);
    expect(sections.flatMap(({ heading }) => heading ? [heading] : [])).toMatchObject([
      { level: 1, slug: '手册', title: '手册' },
      { level: 2, slug: '重名', title: '重名' },
      { level: 3, slug: '重名-2', title: '重名' },
    ]);
    expect(sections.at(-1)?.body).toContain('## 注释');
  });

  it('makes an offline preview only when invoked and rejects an aborted generation', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch');
    try {
      const draft = await localStudyNotesAdapter.synthesize(first, '栈是后进先出。');
      expect(draft.markdown).toContain('## 核心考点');
      expect(draft.markdown).toContain('栈是后进先出。');
      expect(fetchSpy).not.toHaveBeenCalled();
      const controller = new AbortController();
      controller.abort();
      await expect(localStudyNotesAdapter.synthesize(first, '资料', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('exports a clean .md filename and includes the document title', () => {
    expect(downloadStudyNote({ title: '../导出:笔记', markdown: '## 考点\n\n正文' })).toEqual({
      filename: '导出-笔记.md',
      content: '# ../导出:笔记\n\n## 考点\n\n正文\n',
    });
  });

  it('imports real Word text and heading styles using the existing browser parser', async () => {
    const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>');
    zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/styles.xml', `<w:styles xmlns:w="${namespace}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`);
    zip.file('word/document.xml', `<w:document xmlns:w="${namespace}"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Word 复习手册</w:t></w:r></w:p>
      <w:p><w:r><w:t>标题和正文保留。</w:t></w:r></w:p>
    </w:body></w:document>`);
    const file = Object.assign(new File([], '课堂文档.docx'), {
      arrayBuffer: () => zip.generateAsync({ type: 'arraybuffer' }),
    });

    await expect(localStudyNotesAdapter.readFile(file)).resolves.toMatchObject({
      title: 'Word 复习手册',
      markdown: '# Word 复习手册\n\n标题和正文保留。\n',
    });
  });
});
