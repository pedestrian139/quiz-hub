import { describe, expect, it } from 'vitest';
import { chunkMaterials, parseMaterials } from '../../src/features/material-import';

describe('material parsers', () => {
  it('normalizes mixed text and follows slide relationships in a PPTX', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const slide = (text: string) => `<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:t>${text}</a:t></a:p></p:sld>`;
    zip.file('ppt/slides/slide2.xml', slide('第二页'));
    zip.file('ppt/slides/slide10.xml', slide('第一页 &amp; 示范'));
    zip.file('ppt/presentation.xml', '<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId r:id="r10"/><p:sldId r:id="r2"/></p:sldIdLst></p:presentation>');
    zip.file('ppt/_rels/presentation.xml.rels', '<Relationships><Relationship Id="r10" Target="slides/slide10.xml" Type="x/slide"/><Relationship Id="r2" Target="slides/slide2.xml" Type="x/slide"/></Relationships>');
    zip.file('ppt/slides/_rels/slide10.xml.rels', '<Relationships><Relationship Id="notes" Target="../notesSlides/notesSlide7.xml" Type="x/notesSlide"/></Relationships>');
    zip.file('ppt/notesSlides/notesSlide7.xml', slide('讲者备注'));
    const files = [new File(['# 概论\r\n内容'], 'guide.md'), new File(['A\rB'], 'review.txt'),
      new File([await zip.generateAsync({ type: 'arraybuffer' })], 'lecture.pptx')];
    const materials = await parseMaterials(files);
    expect(materials[0].textSegments).toEqual([{ anchor: '概论', text: '# 概论\n内容' }]);
    expect(materials[1].textSegments[0].text).toBe('A\nB');
    expect(materials[2].textSegments).toEqual([
      { anchor: '第 1 页', text: '第一页 & 示范\n\n演讲者备注\n讲者备注' },
      { anchor: '第 2 页', text: '第二页' },
    ]);
    expect(chunkMaterials(materials).chunks[0].text).toContain('第 1 页');
  });

  it('bounds long Unicode text and splits images into batches of at most three', async () => {
    const [material] = await parseMaterials([new File(['😀'.repeat(5000)], 'review.txt')]);
    const images = Array.from({ length: 7 }, (_, index) => ({
      fileName: `page${index}.jpg`, dataUrl: 'data:image/jpeg;base64,AA==', width: 1, height: 1,
    }));
    const result = chunkMaterials([material, { ...material, textSegments: [], images }]);
    expect(result.totalImages).toBe(7);
    expect(result.totalChunks).toBe(result.chunks.length);
    expect(result.chunks.every(({ text, images }) => text.length <= 4000 && images.length <= 3)).toBe(true);
    expect(result.chunks.flatMap(({ sources }) => sources).map(({ text }) => text).join('')).toBe('😀'.repeat(5000));
  });


  it('reuses the Word parser and retains heading levels', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>复习资料</w:t></w:r></w:p><w:p><w:r><w:t>正文</w:t></w:r></w:p></w:body></w:document>');
    zip.file('word/styles.xml', '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>');
    const [parsed] = await parseMaterials([new File([await zip.generateAsync({ type: 'arraybuffer' })], 'review.docx')]);
    expect(parsed.textSegments).toEqual([{ anchor: '复习资料', text: '# 复习资料\n\n正文' }]);
    expect(parsed.requiresVision).toBe(false);
  });
});
