// Vite emits the data as local assets. PDF.js only fetches the maps and fonts it needs.
const assets = import.meta.glob<string>([
  '/node_modules/pdfjs-dist/cmaps/*.bcmap',
  '/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
  '/node_modules/pdfjs-dist/wasm/*.wasm',
], { eager: true, import: 'default', query: '?url&no-inline' });

const folders = {
  cMapUrl: 'cmaps',
  standardFontDataUrl: 'standard_fonts',
  wasmUrl: 'wasm',
} as const;

export class PdfAssetFactory {
  async fetch({ kind, filename }: { kind: keyof typeof folders; filename: string }): Promise<Uint8Array> {
    const url = assets[`/node_modules/pdfjs-dist/${folders[kind]}/${filename}`];
    if (!url) throw new Error(`PDF.js asset missing: ${filename}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`PDF.js asset could not be loaded: ${filename}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}
