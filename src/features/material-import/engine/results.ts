import { lexer, type Tokens } from 'marked';
import { extractStudyNoteOutline } from '../../../core/studyNotesParser';
import type { ChapterMeta, Question } from '../../../types/quiz';
import { computeV1BankCounts } from '../../../utils/bankCatalog';
import type { MaterialChunk, MaterialImportResult, MaterialTaskOptions } from '../types';
import { MaterialImportError } from '../types';
import { MATERIAL_PROMPT_VERSION, parseAiJsonResponse, stripAiReasoning } from '../prompts';

interface MaterialQuestion extends Omit<Question, 'chapter'> {
  chapterName: string;
}

export interface NoteSection {
  chapter: string;
  body: string;
}

export interface MaterialChunkResult {
  quiz?: MaterialQuestion[];
  notes?: NoteSection[];
}

function invalid(message: string): never {
  throw new MaterialImportError('INVALID_AI_RESULT', message);
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return invalid('模型结果缺少必要字段。');
}

function chapterName(value: unknown, chapters?: readonly string[]): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100 || /[\r\n]/.test(value)) {
    return invalid('模型返回了无效的章节名。');
  }
  const chapter = value.trim();
  if (chapters && !chapters.includes(chapter)) return invalid(`模型返回的章节不在统一目录中：${chapter}`);
  return chapter;
}

export function readOutline(content: string): string[] {
  const { chapters } = record(parseAiJsonResponse(content, 'object'));
  if (!Array.isArray(chapters) || !chapters.length || chapters.length > 24) {
    return invalid('模型未返回有效的统一章节目录。');
  }
  return [...new Set(chapters.map((name) => chapterName(name)))];
}

function readQuestionAnswer(type: Question['type'], value: unknown, options: string[]): Question['answer'] {
  const validIndex = (index: unknown): index is number =>
    typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < options.length;
  if (type === 'choice' && options.length >= 2 && validIndex(value)) return value;
  if (type === 'multi' && Array.isArray(value) && value.every(validIndex)) {
    const sorted = [...new Set(value)].sort((left, right) => left - right);
    if (sorted.length >= 2) return sorted;
  }
  if (type === 'tf' && typeof value === 'boolean') return value;
  if (type === 'short' && typeof value === 'string' && value.trim()) return value.trim();
  return invalid('模型返回的答案与题型或选项不匹配。');
}

export function readQuiz(
  content: string,
  chunk: MaterialChunk,
  idPrefix: string,
  mode: MaterialTaskOptions['quizMode'],
  chapters?: readonly string[],
): MaterialQuestion[] {
  const raw = parseAiJsonResponse(content, 'array') as unknown[];
  const sourceNames = [...new Set([...chunk.sources, ...chunk.images].map(({ fileName }) => fileName))];
  const typeMap = { single: 'choice', multiple: 'multi', boolean: 'tf', short: 'short' } as const;
  return raw.map((entry, index) => {
    const item = record(entry);
    const { type: rawType, stem, analysis, options: rawOptions } = item;
    if (typeof rawType !== 'string' || !Object.hasOwn(typeMap, rawType) ||
        typeof stem !== 'string' || !stem.trim() || typeof analysis !== 'string') {
      return invalid('模型返回的题目缺少有效的题型、题干或解析。');
    }
    const type = typeMap[rawType as keyof typeof typeMap];
    const options: string[] = [];
    if (type === 'choice' || type === 'multi') {
      if (!Array.isArray(rawOptions) || rawOptions.some((option) => typeof option !== 'string' || !option.trim())) {
        return invalid('模型未返回有效的题目选项。');
      }
      options.push(...rawOptions.map((option: string) => option.trim()));
    }
    return {
      id: `${idPrefix}-${index + 1}`,
      type,
      chapterName: chapterName(item.chapter, chapters),
      stem: stem.trim(),
      ...(options.length ? { options } : {}),
      answer: readQuestionAnswer(type, item.answer, options),
      explain: analysis.trim(),
      source: {
        origin: mode === 'generate' ? 'review_notes_synthesized' : 'comprehensive_bank',
        file: sourceNames.join('、'),
        ref: chunk.sources.find(({ anchor }) => anchor)?.anchor ?? '',
      },
    };
  });
}

export function readNotes(content: string, chapters?: readonly string[]): NoteSection[] {
  const markdown = stripAiReasoning(content)
    .replace(/^(?:```(?:markdown|md)?|~~~(?:markdown|md)?)[ \t]*\r?\n([\s\S]*?)\r?\n(?:```|~~~)[ \t]*$/i, '$1');
  if (markdown.trim() === '<!-- empty -->') return [];
  const sections: NoteSection[] = [];
  for (const token of lexer(markdown)) {
    if (token.type === 'heading' && (token as Tokens.Heading).depth === 2) {
      const heading = (token as Tokens.Heading).text;
      sections.push({ chapter: chapterName(heading, chapters), body: '' });
      continue;
    }
    const current = sections.at(-1);
    if (current) current.body += token.raw;
    else if (token.type !== 'space') return invalid('手册内容必须组织在二级章节标题下。');
  }
  if (!sections.length || sections.every(({ body }) => !body.trim())) {
    return invalid('模型未返回可使用的知识点章节。');
  }
  return sections.filter(({ body }) => body.trim());
}

function escapeHeading(text: string): string {
  return text.replace(/[\\`*_[\]<>#&]/g, '\\$&');
}

export function buildResult(
  options: MaterialTaskOptions,
  segments: readonly MaterialChunkResult[],
  chapters: readonly string[] | undefined,
  createdAt: number,
): MaterialImportResult {
  const result: MaterialImportResult = {};
  const rawQuestions = segments.flatMap(({ quiz }) => quiz ?? []);
  const notes = segments.flatMap(({ notes }) => notes ?? []);
  const names = chapters ?? [...new Set([...rawQuestions.map(({ chapterName }) => chapterName), ...notes.map(({ chapter }) => chapter)])];
  if (options.outputs.includes('quiz')) {
    const bankChapters: ChapterMeta[] = names.map((title, index) => ({ id: index + 1, title, short: title }));
    const chapterIds = new Map(bankChapters.map(({ id, title }) => [title, id]));
    const questions = rawQuestions.map(({ chapterName, ...question }): Question => ({
      ...question, chapter: chapterIds.get(chapterName)!,
    }));
    if (questions.length) result.bank = {
      meta: {
        title: options.title, version: `material-${MATERIAL_PROMPT_VERSION}`,
        generatedAt: new Date(createdAt).toISOString(), counts: computeV1BankCounts(questions),
      },
      chapters: bankChapters,
      questions,
    };
  }
  if (notes.length) {
    const byChapter = new Map<string, Set<string>>();
    for (const { chapter, body } of notes) {
      const blocks = byChapter.get(chapter) ?? new Set();
      blocks.add(body.trim());
      byChapter.set(chapter, blocks);
    }
    const sections = names.flatMap((chapter) => {
      const blocks = byChapter.get(chapter);
      return blocks ? [`## ${escapeHeading(chapter)}\n\n${[...blocks].join('\n\n')}`] : [];
    });
    const markdown = `# ${escapeHeading(options.title)}\n\n${sections.join('\n\n')}\n`;
    result.studyNote = { title: options.title, markdown, outline: extractStudyNoteOutline(markdown), sourceType: 'ai_synthesized' };
  }
  return result;
}
