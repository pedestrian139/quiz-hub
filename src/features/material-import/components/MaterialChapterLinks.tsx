import { useMemo } from 'react';
import type { BankRecord } from '../../../utils/quizImportTypes';
import { useStudyNotes } from '../../../utils/useStudyNotes';
import { matchMaterialChapters } from './materialChapters';
import './MaterialImport.css';

export function MaterialChapterLinks({ bank, onPractice }: {
  bank: BankRecord;
  onPractice: (chapterId: number) => void;
}) {
  const { document } = useStudyNotes(bank);
  const matches = useMemo(() => document?.sourceType === 'ai_synthesized'
    ? matchMaterialChapters(document.outline.filter(({ level }) => level === 2).map(({ title }) => title),
      bank.data.chapters, bank.data.questions)
    : [], [bank.data, document]);
  if (!matches.length) return null;
  return (
    <nav className="material-chapter-links" aria-label="刷本章题">
      <strong>刷本章题</strong>
      <div>
        {matches.map(({ id, label }) => (
          <button key={label} type="button" className="material-button" onClick={() => onPractice(id)}
            aria-label={`刷本章题：${label}`}>{label}</button>
        ))}
      </div>
    </nav>
  );
}
