import { lexer, type Token, type Tokens } from 'marked';
import {
  extractStudyNoteOutline,
  normalizeStudyNoteMarkdown,
  type ParsedStudyNote,
  type StudyNoteDocument,
  type StudyNoteOutlineItem,
} from '../../core/studyNotesParser';
import type { StudyNoteBank, StudyNoteInput } from '../../utils/useStudyNotes';

export type {
  ParsedStudyNote,
  StudyNoteBank,
  StudyNoteDocument,
  StudyNoteInput,
  StudyNoteOutlineItem,
};

export interface StudyNoteHeading extends StudyNoteOutlineItem {
  label: string;
}

export interface StudyNoteSection {
  heading?: StudyNoteHeading;
  body: string;
}

export interface StudyNoteDraft extends StudyNoteInput {
  outline: StudyNoteOutlineItem[];
}

function inlineText(tokens: Token[]): string {
  return tokens
    .map((token) => {
      if ('tokens' in token && token.tokens) return inlineText(token.tokens);
      return token.type === 'html' ? '' : 'text' in token ? token.text : token.raw;
    })
    .join('')
    .trim();
}

function isAtxOutlineHeading(token: Token): token is Tokens.Heading & { depth: 1 | 2 | 3 } {
  return (
    token.type === 'heading' &&
    Array.isArray(token.tokens) &&
    /^ {0,3}#{1,3}[ \t]/.test(token.raw) &&
    (token.depth === 1 || token.depth === 2 || token.depth === 3) &&
    inlineText(token.tokens).length > 0
  );
}

/**
 * Splits Markdown into heading-anchored reader sections while delegating outline
 * filtering and slug deduplication exclusively to Step 5A's `extractStudyNoteOutline`.
 */
export function splitStudyNoteSections(markdown: string): StudyNoteSection[] {
  const normalized = normalizeStudyNoteMarkdown(markdown);
  if (!normalized) return [];

  const outline = extractStudyNoteOutline(normalized);
  const sections: StudyNoteSection[] = [{ body: '' }];
  const definitions: string[] = [];
  let outlineCursor = 0;

  for (const token of lexer(normalized)) {
    if (token.type === 'def') {
      definitions.push(token.raw);
    } else if (isAtxOutlineHeading(token)) {
      const meta = outline[outlineCursor++];
      const label = token.text.replace(/[ \t]+#+[ \t]*$/, '').trim() || meta?.title || '';
      if (meta) {
        sections.push({
          heading: {
            ...meta,
            label,
          },
          body: '',
        });
      }
    } else {
      sections[sections.length - 1]!.body += token.raw;
    }
  }

  const withContent = sections.filter(({ heading, body }) => heading || body.trim());
  if (!definitions.length) return withContent;
  const defsBlock = definitions.join('\n');
  return withContent.map((section) => ({
    ...section,
    body: `${section.body}\n\n${defsBlock}`,
  }));
}

export function buildManualStudyNoteDraft(rawText: string, fallbackTitle: string): StudyNoteDraft | null {
  const markdown = normalizeStudyNoteMarkdown(rawText);
  if (!markdown) return null;
  const outline = extractStudyNoteOutline(markdown);
  const title =
    outline.find(({ level }) => level === 1)?.title ||
    fallbackTitle.replace(/\s+/g, ' ').trim() ||
    '知识点手册';
  return {
    title,
    markdown,
    sourceType: 'manual_import',
    outline,
  };
}

export function mergeAppendedStudyNote(
  existing: Pick<StudyNoteDocument, 'title' | 'markdown'>,
  incoming: Pick<StudyNoteInput, 'markdown' | 'sourceType'>,
): StudyNoteInput {
  const combined = `${existing.markdown.trimEnd()}\n\n---\n\n${incoming.markdown}`;
  return {
    title: existing.title,
    markdown: normalizeStudyNoteMarkdown(combined),
    sourceType: incoming.sourceType,
  };
}
