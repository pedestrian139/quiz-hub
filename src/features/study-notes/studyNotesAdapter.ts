import { lexer, type Token, type Tokens } from 'marked';
import { practiceStorageKey, type PracticeScope } from '../../core/practiceScope';
import { decodeTextBuffer } from '../../utils/importers/tabularParser';
import { BUILTIN_GUIDE_BANK_ID } from '../../utils/quizImportTypes';
import { guideStudyNote } from './guideStudyNote';

export interface StudyNotesBank {
  id: string;
  name: string;
  scope: PracticeScope;
}

export interface StudyNoteDraft {
  title: string;
  markdown: string;
  sourceType: 'manual_import' | 'ai_synthesized' | 'legacy_builtin';
}

export interface StudyNoteDocument extends StudyNoteDraft {
  bankId: string;
  updatedAt: number;
}

export interface StudyNotesAdapter {
  aiMode: 'local-preview' | 'remote';
  load(bank: StudyNotesBank): StudyNoteDocument | null;
  save(bank: StudyNotesBank, draft: StudyNoteDraft): StudyNoteDocument;
  readFile(file: File): Promise<StudyNoteDraft>;
  synthesize(bank: StudyNotesBank, text: string, signal?: AbortSignal): Promise<StudyNoteDraft>;
}

interface StudyNoteHeading {
  label: string;
  title: string;
  slug: string;
  level: 1 | 2 | 3;
}

interface StudyNoteSection {
  heading?: StudyNoteHeading;
  body: string;
}

function plainText(tokens: Token[]): string {
  return tokens.map((token) => {
    if ('tokens' in token && token.tokens) return plainText(token.tokens);
    return token.type === 'html' ? '' : 'text' in token ? token.text : token.raw;
  }).join('');
}

function isHeading(token: Token): token is Tokens.Heading & { depth: StudyNoteHeading['level'] } {
  return token.type === 'heading' && Array.isArray(token.tokens) && [1, 2, 3].includes(token.depth);
}

export function parseStudyNoteSections(markdown: string): StudyNoteSection[] {
  const sections: StudyNoteSection[] = [{ body: '' }];
  const slugs = new Set<string>();
  const definitions: string[] = [];
  for (const token of lexer(markdown)) {
    if (token.type === 'def') {
      definitions.push(token.raw);
    } else if (isHeading(token)) {
      const title = plainText(token.tokens).trim() || token.text;
      const base = title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-|-$/g, '') || 'section';
      let slug = base;
      for (let suffix = 2; slugs.has(slug); suffix += 1) slug = `${base}-${suffix}`;
      slugs.add(slug);
      sections.push({ heading: { title, label: token.text, slug, level: token.depth }, body: '' });
    } else {
      sections.at(-1)!.body += token.raw;
    }
  }
  const withContent = sections.filter(({ heading, body }) => heading || body.trim());
  return definitions.length
    ? withContent.map((section) => ({ ...section, body: `${section.body}\n\n${definitions.join('\n')}` }))
    : withContent;
}

function titleLine(title: string): string {
  return title.replace(/[\\`*_\[\]<>#&]/g, '\\$&');
}

export function createStudyNoteDraft(
  source: string,
  fallbackTitle: string,
  sourceType: StudyNoteDraft['sourceType'] = 'manual_import',
): StudyNoteDraft {
  const markdown = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd();
  const sections = parseStudyNoteSections(markdown);
  const title = sections.find(({ heading }) => heading?.level === 1)?.heading?.title
    || fallbackTitle.replace(/\s+/g, ' ').trim()
    || '知识点手册';
  return { title, markdown: markdown.trim() ? `${markdown}\n` : '', sourceType };
}

export function downloadStudyNote(doc: Pick<StudyNoteDocument, 'title' | 'markdown'>) {
  const title = doc.title.replace(/\s+/g, ' ').trim() || '知识点手册';
  const heading = parseStudyNoteSections(doc.markdown)[0]?.heading;
  const hasHeading = heading?.level === 1 && heading.title === title;
  const body = doc.markdown.trimEnd();
  let filename = title.replace(/\.md$/i, '').replace(/[<>:"/\\|?*\p{Cc}]+/gu, '-').replace(/^[.\s-]+|[.\s-]+$/g, '');
  filename = Array.from(filename).slice(0, 60).join('').replace(/[.\s]+$/, '');
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(filename)) filename = `_${filename}`;
  return {
    filename: `${filename || 'study-notes'}.md`,
    content: hasHeading ? `${body}\n` : `# ${titleLine(title)}\n${body ? `\n${body}\n` : ''}`,
  };
}

// Matches the core notes record so the integration can read drafts saved by the workbench.
function storageKey(bank: StudyNotesBank): string {
  return practiceStorageKey(`quizhub:study-notes:v1:${encodeURIComponent(bank.id)}`, bank.scope);
}

async function readNoteFile(file: File): Promise<StudyNoteDraft> {
  const match = /\.(md|markdown|txt|docx)$/i.exec(file.name);
  if (!match) throw new Error('请选择 .md、.txt 或 .docx 文件。');
  const buffer = await file.arrayBuffer();
  let text: string;
  if (match[1].toLowerCase() === 'docx') {
    try {
      const { default: mammoth } = await import('mammoth/mammoth.browser.js');
      // Mammoth exposes its Markdown writer in the browser bundle.
      const word = mammoth as typeof mammoth & { convertToMarkdown(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }> };
      text = (await word.convertToMarkdown({ arrayBuffer: buffer })).value;
    } catch {
      throw new Error('无法读取 Word 文档，请检查文件是否损坏或已加密。');
    }
  } else {
    text = decodeTextBuffer(buffer);
  }
  if (!text.trim()) throw new Error('文件中没有可导入的内容。');
  return createStudyNoteDraft(text, file.name.slice(0, match.index));
}

export const localStudyNotesAdapter: StudyNotesAdapter = {
  aiMode: 'local-preview',
  load(bank) {
    try {
      const raw = localStorage.getItem(storageKey(bank));
      if (raw !== null) {
        const doc: Partial<StudyNoteDocument> | null = JSON.parse(raw);
        if (
          doc?.bankId === bank.id && typeof doc.title === 'string' && typeof doc.markdown === 'string'
          && typeof doc.updatedAt === 'number' && Number.isFinite(doc.updatedAt)
          && (doc.sourceType === 'manual_import' || doc.sourceType === 'ai_synthesized' || doc.sourceType === 'legacy_builtin')
        ) {
          const { bankId, title, markdown, updatedAt, sourceType } = doc;
          return { bankId, title, markdown, updatedAt, sourceType };
        }
        return null;
      }
    } catch {
      // The bundled guide remains available when browser storage is disabled.
    }
    return bank.id === BUILTIN_GUIDE_BANK_ID
      ? { ...guideStudyNote, bankId: bank.id, sourceType: 'legacy_builtin' }
      : null;
  },
  save(bank, draft) {
    if (!draft.markdown.trim()) throw new Error('请填写知识点手册正文。');
    const doc = { ...draft, bankId: bank.id, updatedAt: Date.now() };
    try {
      localStorage.setItem(storageKey(bank), JSON.stringify(doc));
    } catch {
      throw new Error('无法保存手册，请检查浏览器的本地存储空间后重试。');
    }
    return doc;
  },
  readFile: readNoteFile,
  async synthesize(bank, text, signal) {
    signal?.throwIfAborted();
    const material = text.trim();
    if (!material) throw new Error('请先粘贴或上传复习资料。');
    const title = `${bank.name} · 复习手册`;
    const hasOutline = parseStudyNoteSections(material).some(({ heading }) => heading && heading.level > 1);
    const chapter = hasOutline ? '' : '## 核心考点\n\n';
    return {
      title,
      markdown: `# ${titleLine(title)}\n\n${chapter}${material}\n`,
      sourceType: 'manual_import',
    };
  },
};
