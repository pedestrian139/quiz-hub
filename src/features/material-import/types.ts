import type { PracticeScope } from '../../core/practiceScope';
import type { StudyNoteDocument } from '../../core/studyNotesParser';
import type { BankData } from '../../types/quiz';

export type MaterialFileType = 'pptx' | 'docx' | 'pdf' | 'image' | 'md' | 'txt';
export type MaterialWarning = 'scanned_pdf_detected' | 'empty_material';
export type MaterialFile = Pick<File, 'name' | 'arrayBuffer'>;

export interface MaterialTextSegment {
  text: string;
  anchor?: string;
}

export interface MaterialImage {
  fileName: string;
  dataUrl: string;
  width: number;
  height: number;
}

export interface ParsedMaterial {
  fileName: string;
  fileType: MaterialFileType;
  textSegments: MaterialTextSegment[];
  images: MaterialImage[];
  warnings: MaterialWarning[];
  estimatedChars: number;
  requiresVision: boolean;
}

export interface MaterialChunk {
  text: string;
  sources: Array<MaterialTextSegment & { fileName: string }>;
  images: MaterialImage[];
}

export interface MaterialChunkPlan {
  chunks: MaterialChunk[];
  totalChunks: number;
  totalChars: number;
  totalImages: number;
}

export type QuizMaterialMode = 'extract' | 'generate';
export type MaterialOutput = 'quiz' | 'notes';
export interface MaterialTaskOptions {
  scope: PracticeScope;
  title: string;
  outputs: readonly MaterialOutput[];
  quizMode: QuizMaterialMode;
}

export interface MaterialImportResult {
  bank?: BankData;
  studyNote?: Pick<StudyNoteDocument, 'title' | 'markdown' | 'outline' | 'sourceType'>;
}

export type MaterialTaskStatus =
  | 'idle' | 'parsing' | 'ready' | 'running' | 'paused_error' | 'aborted' | 'interrupted' | 'completed';

export type MaterialInterruptedReason = 'reload' | 'network' | 'authentication' | 'quota' | 'scope_changed';

export interface MaterialTaskError {
  code: string;
  message: string;
}

export class MaterialImportError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'MaterialImportError';
    this.code = code;
  }
}
