import type { MaterialChunk, MaterialChunkPlan, ParsedMaterial } from '../types';

const MAX_CHARS = 4000;
const MAX_IMAGES = 3;

function splitPosition(text: string, available: number): number {
  if (text.length <= available) return text.length;
  const candidate = text.slice(0, available);
  const minimum = Math.floor(available * 0.65);
  const newline = candidate.lastIndexOf('\n');
  if (newline >= minimum) return newline + 1;
  const sentence = [...candidate.matchAll(/[。！？.!?；;]\s*/g)].at(-1);
  if (sentence && sentence.index >= minimum) return sentence.index + sentence[0].length;
  const tail = text.charCodeAt(available - 1);
  return tail >= 0xd800 && tail <= 0xdbff ? available - 1 : available;
}

export function chunkMaterials(materials: readonly ParsedMaterial[]): MaterialChunkPlan {
  const chunks: MaterialChunk[] = [];
  let current: MaterialChunk = { text: '', sources: [], images: [] };
  let totalChars = 0;
  let totalImages = 0;
  const flush = () => {
    if (current.sources.length || current.images.length) chunks.push(current);
    current = { text: '', sources: [], images: [] };
  };

  for (const { fileName, textSegments, images } of materials) {
    for (const { text, anchor } of textSegments) {
      const label = `[${fileName.slice(0, 120)}${anchor ? ` · ${anchor.slice(0, 120)}` : ''}]\n`;
      let remaining = text;
      totalChars += text.length;
      while (remaining) {
        const fitsFreshChunk = remaining.length + label.length <= MAX_CHARS;
        if (current.text && (fitsFreshChunk || remaining === text) &&
            current.text.length + 2 + label.length + remaining.length > MAX_CHARS) flush();
        const prefix = (current.text ? '\n\n' : '') + label;
        const end = splitPosition(remaining, MAX_CHARS - current.text.length - prefix.length);
        const part = remaining.slice(0, end);
        current.text += prefix + part;
        current.sources.push({ fileName, anchor, text: part });
        remaining = remaining.slice(end);
        if (remaining) flush();
      }
    }
    for (const image of images) {
      if (current.images.length === MAX_IMAGES) flush();
      current.images.push(image);
      totalImages++;
    }
  }
  flush();
  return { chunks, totalChunks: chunks.length, totalChars, totalImages };
}
