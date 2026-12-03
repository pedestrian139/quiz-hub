import { useSyncExternalStore } from 'react';
import type { PracticeScope } from '../../../core/practiceScope';
import { materialImportStore } from '../engine/materialImportStore';
import type { MaterialImportResult } from '../types';

export function useMaterialImport(scope: PracticeScope) {
  const snapshot = useSyncExternalStore(materialImportStore.subscribe, materialImportStore.getSnapshot);
  return snapshot.scope === scope ? snapshot : null;
}

export function hasMaterialResult(result: MaterialImportResult): boolean {
  return Boolean(result.bank?.questions.length || result.studyNote);
}

export function materialResultSummary(result: MaterialImportResult): string {
  const parts: string[] = [];
  if (result.bank?.questions.length) parts.push(`${result.bank.questions.length} 题`);
  if (result.studyNote) {
    parts.push(`${result.studyNote.outline.filter(({ level }) => level === 2).length} 章手册`);
  }
  return parts.join(' + ');
}
