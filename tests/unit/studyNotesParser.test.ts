import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  exportStudyNoteAsMarkdown,
  extractStudyNoteOutline,
  parseStudyNoteFile,
} from '../../src/core/studyNotesParser';

function textFile(name: string, text: string) {
  return { name, arrayBuffer: async () => new TextEncoder().encode(text).buffer };
}

describe('study notes parser', () => {
  it('extracts ATX headings, excludes code and resolves Unicode and numeric slug collisions', () => {
    const input = [
      '# 复习',
      '## **重点** ##',
      '### 重点 2',
      '## 重点',
      '#### 不进目录',
      '````sh',
      '# 伪标题',
      '```',
      '# 仍在代码块',
      '````',
      '~~~',
      '## 波浪线代码块',
      '~~~',
      '    # 缩进代码',
      '### [比较](https://example.test) 和 `map`',
    ].join('\n');
    expect(extractStudyNoteOutline(input)).toEqual([
      { title: '复习', slug: '复习', level: 1 },
      { title: '重点', slug: '重点', level: 2 },
      { title: '重点 2', slug: '重点-2', level: 3 },
      { title: '重点', slug: '重点-3', level: 2 },
      { title: '比较 和 map', slug: '比较-和-map', level: 3 },
    ]);
  });

  it('normalizes Markdown line endings and BOM while preserving hard breaks and code indentation', async () => {
    const result = await parseStudyNoteFile(textFile('复习.MD', '\uFEFF\r\n# 算法\r\n\r\n一行  \r\n下一行\r\n\r\n    # 代码\r\n'));
    expect(result).toEqual({
      title: '算法',
      markdown: '# 算法\n\n一行  \n下一行\n\n    # 代码\n',
      outline: [{ title: '算法', slug: '算法', level: 1 }],
    });
  });

  it('uses the TXT filename when text has no H1 and preserves its paragraphs', async () => {
    await expect(parseStudyNoteFile(textFile('数据结构.txt', '数组和链表。\r\n\r\n## 对比\r\n顺序与随机访问。'))).resolves.toEqual({
      title: '数据结构',
      markdown: '数组和链表。\n\n## 对比\n顺序与随机访问。\n',
      outline: [{ title: '对比', slug: '对比', level: 2 }],
    });
  });

  it('reports unsupported formats, empty text, and invalid Word files', async () => {
    await expect(parseStudyNoteFile(textFile('notes.doc', 'legacy binary'))).rejects.toThrow(/格式/);
    await expect(parseStudyNoteFile(textFile('notes.txt', '\uFEFF\r\n \t'))).rejects.toThrow(/没有可导入/);
    await expect(parseStudyNoteFile(textFile('notes.docx', 'broken'))).rejects.toThrow(/Word.*解析失败/);
  });

  it('converts real DOCX headings, bold text and table cells without an AI request', async () => {
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>');
    zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/styles.xml', `<w:styles xmlns:w="${ns}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>`);
    zip.file('word/document.xml', `<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>数据结构</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>对比</w:t></w:r></w:p>
      <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>复杂度</w:t></w:r></w:p>
      <w:tbl>
        <w:tr><w:tc><w:p><w:r><w:t>结构</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>查找</w:t></w:r></w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p><w:r><w:t>树</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>O(log n)</w:t></w:r></w:p></w:tc></w:tr>
      </w:tbl>
    </w:body></w:document>`);
    const note = await parseStudyNoteFile({
      name: '复习.docx',
      arrayBuffer: () => zip.generateAsync({ type: 'arraybuffer' }),
    });
    expect(note.title).toBe('数据结构');
    expect(note.outline.map(({ level }) => level)).toEqual([1, 2]);
    expect(note.markdown).toContain('**复杂度**');
    expect(note.markdown).toContain('| 结构 | 查找 |\n| --- | --- |\n| 树 | O(log n) |');
  });

  it('adds a title when needed, preserves the full body, and produces a safe name', () => {
    expect(exportStudyNoteAsMarkdown({
      title: '../复习: 第?一*章|',
      markdown: '## 对比\n\n正文  \n下一行',
    })).toEqual({
      filename: '复习- 第-一-章.md',
      content: '# ../复习: 第?一\\*章|\n\n## 对比\n\n正文  \n下一行\n',
    });
    expect(exportStudyNoteAsMarkdown({ title: 'CON', markdown: '# CON\n\n内容' })).toEqual({
      filename: '_CON.md',
      content: '# CON\n\n内容\n',
    });
    expect(exportStudyNoteAsMarkdown({ title: '...', markdown: '' }).filename).toBe('study-notes.md');
    expect(exportStudyNoteAsMarkdown({ title: '😀'.repeat(100), markdown: '正文' }).filename).toMatch(/^(?:😀)+\.md$/u);
  });
});
