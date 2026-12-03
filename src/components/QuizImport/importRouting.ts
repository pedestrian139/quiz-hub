import { detectStandardQuizJson } from '../../utils/importers';

export type ImportIntentRoute = 'structured' | 'ai_material';

export type ImportIntentReason =
  | 'structured_files'
  | 'ai_material_files'
  | 'mixed_files'
  | 'structured_json_text'
  | 'unstructured_text';

export interface FileLike {
  name: string;
  type?: string;
}

export interface ImportIntentInput {
  files?: readonly FileLike[];
  text?: string;
}

export interface ImportIntentDecision {
  route: ImportIntentRoute;
  reason: ImportIntentReason;
  matchedExtensions: string[];
}

export const STRUCTURED_IMPORT_EXTENSIONS = new Set([
  'xlsx',
  'xls',
  'csv',
  'tsv',
  'json',
]);

export const AI_MATERIAL_IMPORT_EXTENSIONS = new Set([
  'pptx',
  'pdf',
  'docx',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'md',
  'markdown',
  'txt',
]);

export const UNIFIED_IMPORT_ACCEPT =
  '.xlsx,.xls,.csv,.tsv,.json,.pptx,.pdf,.docx,.jpg,.jpeg,.png,.webp,.md,.markdown,.txt';

export function getFileExtension(fileName: string): string {
  const trimmed = fileName.trim().toLowerCase();
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === trimmed.length - 1) {
    return '';
  }
  return trimmed.slice(lastDot + 1);
}

function isStructuredFile(file: FileLike, ext: string): boolean {
  if (STRUCTURED_IMPORT_EXTENSIONS.has(ext)) {
    return true;
  }
  if (ext !== '') {
    return false;
  }
  const mime = (file.type ?? '').toLowerCase();
  return mime === 'application/json' || mime === 'text/csv';
}

export function classifyImportIntent(input: ImportIntentInput): ImportIntentDecision {
  const files = input.files ?? [];
  if (files.length > 0) {
    const matchedExtensions = files.map((file) => getFileExtension(file.name));
    let structuredCount = 0;

    for (let i = 0; i < files.length; i += 1) {
      if (isStructuredFile(files[i]!, matchedExtensions[i]!)) {
        structuredCount += 1;
      }
    }

    if (structuredCount === files.length) {
      return {
        route: 'structured',
        reason: 'structured_files',
        matchedExtensions,
      };
    }

    if (structuredCount > 0) {
      return {
        route: 'ai_material',
        reason: 'mixed_files',
        matchedExtensions,
      };
    }

    return {
      route: 'ai_material',
      reason: 'ai_material_files',
      matchedExtensions,
    };
  }

  const trimmedText = (input.text ?? '').trim();
  if (trimmedText && detectStandardQuizJson(trimmedText) !== null) {
    return {
      route: 'structured',
      reason: 'structured_json_text',
      matchedExtensions: [],
    };
  }

  return {
    route: 'ai_material',
    reason: 'unstructured_text',
    matchedExtensions: [],
  };
}
