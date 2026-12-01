import { NOTES } from '../../data/catalog';
import type { NoteTable } from '../../types/quiz';

function tableMarkdown({ caption, headers, rows }: NoteTable): string {
  const row = (cells: string[]) =>
    `| ${cells.map((text) => text.replace(/\|/g, '\\|')).join(' | ')} |`;
  return [
    ...(caption ? [`**${caption}**`, ''] : []),
    row(headers),
    row(headers.map(() => '---')),
    ...rows.map(row),
  ].join('\n');
}

const bullets = (items: string[]) => items.map((item) => `- ${item}`).join('\n');

export const guideStudyNote = {
  title: NOTES.meta.title,
  updatedAt: Date.parse(NOTES.meta.generatedAt),
  markdown: [
    `# ${NOTES.meta.title}`,
    `## ${NOTES.overview.title}`,
    bullets(NOTES.overview.bullets),
    bullets(NOTES.overview.examTips.map((tip) => tip.replace(/\u2728\s*/g, ''))),
    ...NOTES.chapters.flatMap((chapter) => [
      `## ${chapter.title}`,
      `**${chapter.short}**`,
      chapter.overview,
      ...chapter.sections.flatMap((section) => [
        `### ${section.title}`,
        section.summary,
        bullets(section.keyPoints),
        ...(section.terms ?? []).map(({ term, definition }) => `**${term}** · ${definition}`),
        ...(section.tables ?? []).map(tableMarkdown),
        section.callout ? `> ${section.callout}` : '',
      ]),
    ]),
    ...NOTES.appendices.flatMap((appendix) => [
      `## ${appendix.title}`,
      ...(appendix.tables ?? []).map(tableMarkdown),
      ...(appendix.items ?? []).map(({ title, content }) => `**${title}**\n\n${content}`),
    ]),
  ].filter(Boolean).join('\n\n') + '\n',
};

export const guidePracticeChapters = new Map(NOTES.chapters.map(({ id, title }) => [title, id]));
