import { describe, expect, it } from 'vitest';
import { appendMaterialQuestions } from '../../src/components/QuizImport/materialReviewStorage';
import { matchMaterialChapters } from '../../src/features/material-import/components/materialChapters';
import type { BankRecord } from '../../src/utils/quizImportTypes';
import type { ChapterMeta, Question } from '../../src/types/quiz';
import { computeV1BankCounts } from '../../src/utils/bankCatalog';

function question(id: string, chapter: number): Question {
  return {
    id, chapter, type: 'tf', stem: id, answer: true, explain: '',
    source: { origin: 'comprehensive_bank', file: '', ref: '' },
  };
}

const original = question('original', 7);
const bank: BankRecord = {
  id: 'prior-bank', name: '光学', builtin: false, createdAt: 1, updatedAt: 2,
  data: {
    chapters: [{ id: 7, short: '传播', title: '光的传播' }],
    questions: [original],
    meta: { title: '光学', version: '2.0.0', generatedAt: '2026-12-03', counts: computeV1BankCounts([original]) },
  },
};

describe('material review persistence', () => {
  it('maps shared headings to the existing chapter and assigns a new ID for another chapter', () => {
    const importedChapters = [
      { id: 1, title: '光的传播', short: '光的传播' },
      { id: 2, title: '折射', short: '折射' },
    ];
    const incoming = [question('material-1', 1), question('material-2', 2)];
    const merged = appendMaterialQuestions(bank, importedChapters, incoming);
    expect(merged.data.questions).toEqual([original, { ...incoming[0], chapter: 7 }, { ...incoming[1], chapter: 8 }]);
    expect(merged.data.meta.counts.total).toBe(3);
    expect(bank.data.questions).toEqual([original]);
    expect(appendMaterialQuestions(merged, importedChapters, incoming)).toBe(merged);
  });

  it('offers chapter practice only for a unique matching heading with questions', () => {
    const chapters: ChapterMeta[] = [
      ...bank.data.chapters,
      { id: 8, short: '传播', title: '传播应用' },
      { id: 9, short: '折射', title: '折射' },
    ];
    expect(matchMaterialChapters(['传播', '光的传播', '折射', '光的传播'], chapters,
      [original, question('应用', 8)])).toEqual([{ id: 7, label: '光的传播' }]);
  });
});
