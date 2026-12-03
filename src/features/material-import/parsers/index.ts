import { lexer, type Tokens } from 'marked';
import { parseStudyNoteFile } from '../../../core/studyNotesParser';
import { decodeTextBuffer } from '../../../utils/importers/tabularParser';
import { MaterialImportError, type MaterialFile, type MaterialFileType, type MaterialTextSegment, type ParsedMaterial } from '../types';
import { compressMaterialImage } from './image';
import { parsePdf } from './pdf';
import { parsePresentation } from './presentation';

function fileType(name: string): MaterialFileType {
  const extension = /\.([^.]+)$/.exec(name.toLowerCase())?.[1];
  switch (extension) {
    case 'pptx': case 'docx': case 'pdf': case 'md': case 'txt': return extension;
    case 'markdown': return 'md';
    case 'jpg': case 'jpeg': case 'png': case 'webp': return 'image';
    default: throw new MaterialImportError('UNSUPPORTED_FILE', `不支持资料格式：${name}`);
  }
}

function markdownSegments(text: string): MaterialTextSegment[] {
  const segments: MaterialTextSegment[] = [];
  let anchor: string | undefined;
  let content = '';
  const flush = () => {
    if (content.trim()) segments.push({ ...(anchor ? { anchor } : {}), text: content.trim() });
    content = '';
  };
  for (const token of lexer(text)) {
    if (token.type === 'heading') {
      flush();
      anchor = (token as Tokens.Heading).text;
    }
    content += token.raw;
  }
  flush();
  return segments;
}

export async function parseMaterial(file: MaterialFile, signal?: AbortSignal): Promise<ParsedMaterial> {
  signal?.throwIfAborted();
  const type = fileType(file.name);
  const result: ParsedMaterial = {
    fileName: file.name, fileType: type, textSegments: [], images: [], warnings: [],
    estimatedChars: 0, requiresVision: type === 'image',
  };
  try {
    switch (type) {
      case 'pptx': result.textSegments = await parsePresentation(file, signal); break;
      case 'pdf': Object.assign(result, await parsePdf(file, signal)); break;
      case 'image': result.images = [await compressMaterialImage(file, signal)]; break;
      case 'docx': result.textSegments = markdownSegments((await parseStudyNoteFile(file)).markdown); break;
      case 'md':
      case 'txt': {
        const text = decodeTextBuffer(await file.arrayBuffer()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
        result.textSegments = type === 'md' ? markdownSegments(text) : text ? [{ text }] : [];
        break;
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof MaterialImportError) throw error;
    throw new MaterialImportError('MATERIAL_PARSE_FAILED', `无法解析 ${file.name}，请检查文件是否有效。`, { cause: error });
  }
  signal?.throwIfAborted();
  result.estimatedChars = result.textSegments.reduce((total, segment) => total + segment.text.length, 0);
  if (!result.estimatedChars && !result.images.length && !result.warnings.length) result.warnings.push('empty_material');
  return result;
}

export async function parseMaterials(files: readonly MaterialFile[], signal?: AbortSignal): Promise<ParsedMaterial[]> {
  const materials: ParsedMaterial[] = [];
  for (const file of files) materials.push(await parseMaterial(file, signal));
  return materials;
}
