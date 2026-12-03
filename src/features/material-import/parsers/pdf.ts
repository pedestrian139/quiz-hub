import type { MaterialFile, MaterialTextSegment, MaterialWarning } from '../types';

export async function parsePdf(file: MaterialFile, signal?: AbortSignal): Promise<{
  textSegments: MaterialTextSegment[];
  warnings: MaterialWarning[];
}> {
  const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }, { PdfAssetFactory }, data] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    import('./pdfAssets'),
    file.arrayBuffer(),
  ]);
  signal?.throwIfAborted();
  GlobalWorkerOptions.workerSrc = workerUrl;
  const loading = getDocument({
    data, stopAtErrors: true, useSystemFonts: true, useWorkerFetch: false, BinaryDataFactory: PdfAssetFactory,
  });
  let destruction: Promise<void> | undefined;
  const destroy = () => destruction ??= loading.destroy();
  const onAbort = () => { void destroy().catch(() => undefined); };
  signal?.addEventListener('abort', onAbort, { once: true });
  const textSegments: MaterialTextSegment[] = [];
  try {
    const pdf = await loading.promise;
    let count = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      const text = items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('').trim();
      count += Array.from(text.replace(/\s/g, '')).length;
      if (text) textSegments.push({ anchor: `第 ${number} 页`, text });
      page.cleanup();
    }
    return {
      textSegments,
      warnings: pdf.numPages >= 1 && count / pdf.numPages < 20 ? ['scanned_pdf_detected'] : [],
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await destroy();
  }
}
