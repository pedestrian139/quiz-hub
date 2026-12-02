import type { Question, QuestionOrigin, QuestionType, UserStore } from '../types/quiz';

export function getOptionLabel(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    return '?';
  }
  if (index < 26) {
    return String.fromCharCode(65 + index);
  }
  return String(index + 1);
}

export function formatAnswerText(q: Question): string {
  switch (q.type) {
    case 'choice': {
      if (typeof q.answer === 'number' && Number.isInteger(q.answer) && q.answer >= 0) {
        const label = getOptionLabel(q.answer);
        const optionText = q.options?.[q.answer];
        return optionText !== undefined ? `${label}. ${optionText}` : label;
      }
      return String(q.answer ?? '');
    }
    case 'multi': {
      if (Array.isArray(q.answer)) {
        const uniqueSorted = Array.from(
          new Set(
            q.answer.filter(
              (idx): idx is number => typeof idx === 'number' && Number.isInteger(idx) && idx >= 0,
            ),
          ),
        ).sort((a, b) => a - b);
        return uniqueSorted.map((idx) => getOptionLabel(idx)).join('、');
      }
      return String(q.answer ?? '');
    }
    case 'tf': {
      if (q.answer === true) return '正确';
      if (q.answer === false) return '错误';
      return String(q.answer ?? '');
    }
    case 'short':
    case 'analysis':
      return typeof q.answer === 'string' ? q.answer : String(q.answer ?? '');
  }
}

export function getTypeLabel(type: QuestionType): string {
  switch (type) {
    case 'choice':
      return '单选';
    case 'multi':
      return '多选';
    case 'tf':
      return '判断';
    case 'short':
      return '简答';
    case 'analysis':
      return '分析';
  }
}

export function getOriginLabel(origin: QuestionOrigin): string {
  switch (origin) {
    case 'comprehensive_bank':
      return '标准题库';
    case 'video_popup':
      return 'AI 洗题 / 精选';
    case 'review_notes_synthesized':
      return '引导与提炼';
  }
}

export function getQuestionAiExplanation(q: Question, store?: UserStore): string {
  const candidates = [
    store?.aiExplanations?.[q.id]?.content,
    q.aiAnalysis,
    q.explanation,
    q.explain,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate;
    }
  }
  return '';
}

export function isObjectiveQuestion(type: QuestionType): boolean {
  return type === 'choice' || type === 'multi' || type === 'tf';
}

export function formatElapsed(elapsedMs: number): string {
  const safeMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export type AccuracyTone = 'empty' | 'excellent' | 'good' | 'fair' | 'low';

export function getAccuracyTone(accuracy: number | null, answeredCount: number): AccuracyTone {
  if (answeredCount <= 0 || accuracy === null || Number.isNaN(accuracy)) {
    return 'empty';
  }
  if (accuracy >= 85) return 'excellent';
  if (accuracy >= 70) return 'good';
  if (accuracy >= 60) return 'fair';
  return 'low';
}

const NOTE_PREFIX_RE = /^(?:补充说明|备注|说明|来源格式|来源渠道|来源|导入方式|导入来源|导入格式)\s*[:：]\s*/i;

const BOILERPLATE_NOTE_VALUES = new Set([
  'json 导入',
  'json导入',
  'json',
  'csv 导入',
  'csv导入',
  'tsv 导入',
  'tsv导入',
  'csv/tsv 导入',
  'csv/tsv导入',
  'excel 导入',
  'excel导入',
  'xlsx 导入',
  'xlsx导入',
  'xls 导入',
  'xls导入',
  'txt 导入',
  'txt导入',
  '文本导入',
  '粘贴导入',
  'word 导入',
  'word导入',
  'docx 导入',
  'docx导入',
  'markdown 导入',
  'markdown导入',
  'md 导入',
  'md导入',
  'ai 洗题',
  'ai洗题',
  'ai 智能洗题',
  'ai智能洗题',
  'ai 洗题导入',
  'ai洗题导入',
  'ai 洗题 (含 ai 推断答案)',
  'ai洗题(含ai推断答案)',
  'ai 推断答案',
  'ai推断答案',
  'ai 导入',
  'ai导入',
  '批量导入',
  '手动导入',
  '手动录入',
  '手工录入',
  '本地导入',
  '文件导入',
  '题库导入',
  '自定义导入',
  '内置题库',
  '默认题库',
  '示例题库',
  '无',
  '暂无',
  '暂无说明',
  '暂无补充',
  '暂无备注',
  '无补充说明',
  '略',
  '-',
  '—',
  '--',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
]);

const BOILERPLATE_NOTE_RE =
  /^(?:json|csv|tsv|csv\s*\/\s*tsv|excel|xlsx|xls|txt|文本|word|docx|markdown|md|ai\s*(?:智能)?洗题(?:\s*[（(]\s*含\s*ai\s*推断答案\s*[)）])?|批量|手动|手工|本地|文件|粘贴|自定义)\s*(?:导入|录入)?$/i;

export function sanitizeQuestionNote(note?: string | null): string | null {
  if (typeof note !== 'string') return null;
  const trimmed = note.trim();
  if (!trimmed) return null;

  let stripped = trimmed
    .normalize('NFKC')
    .replace(NOTE_PREFIX_RE, '')
    .trim()
    .replace(/^[。.,，;；:：\s-]+|[。.,，;；:：\s-]+$/g, '');

  const unwrapped = stripped.replace(/^\(([^)]+)\)$|^【([^】]+)】$/g, '$1$2').trim();
  if (unwrapped) {
    stripped = unwrapped;
  }

  const normalized = stripped.replace(/\s+/g, ' ').toLowerCase();
  if (!normalized || BOILERPLATE_NOTE_VALUES.has(normalized) || BOILERPLATE_NOTE_RE.test(normalized)) {
    return null;
  }

  return trimmed;
}
