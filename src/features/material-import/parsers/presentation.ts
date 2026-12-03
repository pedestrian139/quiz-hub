import { MaterialImportError, type MaterialFile, type MaterialTextSegment } from '../types';

function xmlElements(root: Document | Element, localName: string): Element[] {
  return Array.from(root.getElementsByTagNameNS('*', localName));
}

function paragraphs(root: Document | Element): string {
  return xmlElements(root, 'p')
    .map((paragraph) => xmlElements(paragraph, 't').map((part) => part.textContent ?? '').join('').trim())
    .filter(Boolean)
    .join('\n');
}

function speakerNotes(document: Document): string {
  const shapes = xmlElements(document, 'sp');
  if (!shapes.length) return paragraphs(document);
  return shapes
    .filter((shape) => !xmlElements(shape, 'ph').some((placeholder) =>
      ['sldNum', 'hdr', 'ftr', 'dt', 'sldImg'].includes(placeholder.getAttribute('type') ?? ''),
    ))
    .map(paragraphs)
    .filter(Boolean)
    .join('\n');
}

export async function parsePresentation(file: MaterialFile, signal?: AbortSignal): Promise<MaterialTextSegment[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const parser = new DOMParser();

  async function readXml(path: string): Promise<Document | null> {
    signal?.throwIfAborted();
    const entry = zip.file(path);
    if (!entry) return null;
    const document = parser.parseFromString(await entry.async('string'), 'application/xml');
    if (document.querySelector('parsererror')) {
      throw new MaterialImportError('INVALID_PRESENTATION', 'PPTX 包含无法读取的 XML。');
    }
    return document;
  }

  async function relationships(owner: string, kind: 'slide' | 'notesSlide') {
    const cutoff = owner.lastIndexOf('/') + 1;
    const path = `${owner.slice(0, cutoff)}_rels/${owner.slice(cutoff)}.rels`;
    const document = await readXml(path);
    const entries = new Map<string, string>();
    if (!document) return entries;
    for (const item of xmlElements(document, 'Relationship')) {
      const id = item.getAttribute('Id');
      const target = item.getAttribute('Target');
      if (!id || !target || item.getAttribute('TargetMode') === 'External' ||
          !item.getAttribute('Type')?.endsWith(`/${kind}`)) continue;
      const url = new URL(target, `https://pptx.invalid/${owner}`);
      if (url.origin === 'https://pptx.invalid') entries.set(id, decodeURIComponent(url.pathname.slice(1)));
    }
    return entries;
  }

  const slideIndex = /^ppt\/slides\/slide(\d+)\.xml$/;
  const presentation = await readXml('ppt/presentation.xml');
  const links = await relationships('ppt/presentation.xml', 'slide');
  const declaredOrder = presentation ? xmlElements(presentation, 'sldId').map((slide) => {
    const id = Array.from(slide.attributes).find((attr) => attr.localName === 'id' && attr.namespaceURI)?.value;
    return id ? links.get(id) : undefined;
  }) : [];
  const numericOrder = Object.keys(zip.files).filter((path) => slideIndex.test(path))
    .sort((left, right) => Number(slideIndex.exec(left)?.[1]) - Number(slideIndex.exec(right)?.[1]));
  const ordered = declaredOrder.length ? declaredOrder : numericOrder;
  if (!ordered.length || ordered.some((path) => !path || !zip.file(path))) {
    throw new MaterialImportError('INVALID_PRESENTATION', '找不到 PPTX 的幻灯片，请检查文件是否完整。');
  }

  const segments: MaterialTextSegment[] = [];
  for (const [index, path] of ordered.entries()) {
    if (!path) continue;
    const slide = await readXml(path);
    if (!slide) continue;
    const notesLinks = await relationships(path, 'notesSlide');
    const slideNumber = slideIndex.exec(path)?.[1];
    const notesPath = notesLinks.values().next().value ??
      (!declaredOrder.length && slideNumber ? `ppt/notesSlides/notesSlide${slideNumber}.xml` : undefined);
    const notes = notesPath ? await readXml(notesPath) : null;
    const text = [paragraphs(slide), notes ? speakerNotes(notes) : '']
      .map((part, partIndex) => part && partIndex === 1 ? `演讲者备注\n${part}` : part)
      .filter(Boolean).join('\n\n');
    if (text) segments.push({ anchor: `第 ${index + 1} 页`, text });
  }
  return segments;
}
