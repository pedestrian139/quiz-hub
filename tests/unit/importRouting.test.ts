import { describe, expect, it } from 'vitest';
import { classifyImportIntent, getFileExtension } from '../../src/components/QuizImport/importRouting';

describe('importRouting.classifyImportIntent', () => {
  it('routes single and multiple structured spreadsheet/json files to structured local import', () => {
    expect(getFileExtension('期末题库.XLSX')).toBe('xlsx');
    expect(getFileExtension('noext')).toBe('');
    expect(getFileExtension('.hidden')).toBe('');

    for (const fileName of [
      'bank.xlsx',
      'bank.XLS',
      'bank.csv',
      'bank.tsv',
      'share.quizhub.json',
    ]) {
      const decision = classifyImportIntent({ files: [{ name: fileName }] });
      expect(decision.route).toBe('structured');
      expect(decision.reason).toBe('structured_files');
    }

    const multiStructured = classifyImportIntent({
      files: [{ name: 'part1.xlsx' }, { name: 'part2.csv' }, { name: 'part3.json' }],
    });
    expect(multiStructured).toEqual({
      route: 'structured',
      reason: 'structured_files',
      matchedExtensions: ['xlsx', 'csv', 'json'],
    });
  });

  it('routes extensionless files with json or csv MIME types to structured import', () => {
    expect(
      classifyImportIntent({ files: [{ name: 'exported-bank', type: 'application/json' }] }),
    ).toEqual({
      route: 'structured',
      reason: 'structured_files',
      matchedExtensions: [''],
    });

    expect(
      classifyImportIntent({ files: [{ name: 'exported-rows', type: 'text/csv' }] }),
    ).toEqual({
      route: 'structured',
      reason: 'structured_files',
      matchedExtensions: [''],
    });
  });

  it('routes single or multiple document, image, markdown, and txt files to ai_material', () => {
    for (const fileName of [
      'slides.pptx',
      'notes.pdf',
      'handout.docx',
      'photo.jpg',
      'scan.JPEG',
      'diagram.png',
      'board.webp',
      'summary.md',
      'guide.markdown',
      'raw.txt',
    ]) {
      const decision = classifyImportIntent({ files: [{ name: fileName }] });
      expect(decision.route).toBe('ai_material');
      expect(decision.reason).toBe('ai_material_files');
    }

    const multiMaterials = classifyImportIntent({
      files: [{ name: 'ch1.pptx' }, { name: 'ch2.pdf' }, { name: 'board.png' }],
    });
    expect(multiMaterials).toEqual({
      route: 'ai_material',
      reason: 'ai_material_files',
      matchedExtensions: ['pptx', 'pdf', 'png'],
    });
  });

  it('routes mixed structured and material files together to ai_material with mixed_files reason', () => {
    const mixedExcelPdf = classifyImportIntent({
      files: [{ name: 'questions.xlsx' }, { name: 'slides.pdf' }],
    });
    expect(mixedExcelPdf).toEqual({
      route: 'ai_material',
      reason: 'mixed_files',
      matchedExtensions: ['xlsx', 'pdf'],
    });

    const mixedJsonMd = classifyImportIntent({
      files: [{ name: 'pack.json' }, { name: 'lecture.md' }],
    });
    expect(mixedJsonMd).toEqual({
      route: 'ai_material',
      reason: 'mixed_files',
      matchedExtensions: ['json', 'md'],
    });
  });

  it('routes valid quiz JSON payloads in pasted text to structured and unstructured text to ai_material', () => {
    const arrayJson = JSON.stringify([
      {
        type: 'choice',
        stem: 'HTTP 默认端口是？',
        options: ['21', '80', '443'],
        answer: 'B',
      },
    ]);
    expect(classifyImportIntent({ text: arrayJson })).toEqual({
      route: 'structured',
      reason: 'structured_json_text',
      matchedExtensions: [],
    });

    const bankJson = JSON.stringify({
      title: '测试题库',
      questions: [
        {
          type: 'tf',
          stem: 'TCP 是面向连接的传输层协议。',
          answer: true,
        },
      ],
    });
    expect(classifyImportIntent({ text: bankJson })).toEqual({
      route: 'structured',
      reason: 'structured_json_text',
      matchedExtensions: [],
    });

    expect(
      classifyImportIntent({
        text: JSON.stringify({ hello: 'world', count: 42 }),
      }),
    ).toEqual({
      route: 'ai_material',
      reason: 'unstructured_text',
      matchedExtensions: [],
    });

    expect(
      classifyImportIntent({
        text: '今天复习线性代数特征值与正定矩阵的性质……',
      }),
    ).toEqual({
      route: 'ai_material',
      reason: 'unstructured_text',
      matchedExtensions: [],
    });

    expect(classifyImportIntent({ text: '   ' })).toEqual({
      route: 'ai_material',
      reason: 'unstructured_text',
      matchedExtensions: [],
    });
  });
});
