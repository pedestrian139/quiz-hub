import { expect, it } from 'vitest';
import { buildNotesChunkPrompt, buildOutlinePrompt, buildQuizChunkPrompt, parseAiJsonResponse } from '../../src/features/material-import';

const chunk = {
  text: '光学复习', sources: [], images: [{ fileName: 'a.jpg', dataUrl: 'data:image/jpeg;base64,AA==', width: 1, height: 1 }],
};

it('shares chapter constraints across products and sends images as Vision parts', () => {
  const chapter = '第一章 光的传播';
  const outline = buildOutlinePrompt('复习', [chunk]);
  expect(outline[0].content).toContain('chapters');
  const extracted = buildQuizChunkPrompt('extract', chunk, [chapter]);
  const generated = buildQuizChunkPrompt('generate', chunk, [chapter]);
  const notes = buildNotesChunkPrompt(chunk, [chapter]);
  expect(extracted[0].content).not.toEqual(generated[0].content);
  for (const messages of [extracted, generated, notes]) {
    expect(messages[0].content).toContain(chapter);
    expect(messages[1].content).toContainEqual({ type: 'image_url', image_url: { url: chunk.images[0].dataUrl } });
  }
});

it('reads JSON in prose or fences without treating brackets in quoted strings as delimiters', () => {
  expect(parseAiJsonResponse('<think>{"ignore":true}</think>说明\n```json\n[{"name":"] }"}]\n```\n附注')).toEqual([{ name: '] }' }]);
  expect(parseAiJsonResponse('思路 [略] {"chapters":["甲"]} 补充 {其他}')).toEqual({ chapters: ['甲'] });
  expect(() => parseAiJsonResponse('这不是 JSON')).toThrow(expect.objectContaining({ code: 'INVALID_AI_JSON' }));
});
