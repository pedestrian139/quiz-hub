import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { Marked } from 'marked';
import type { HighlightRange } from '../core/fuzzySearch';
import './RichContent.css';

export interface RichContentProps {
  content?: string | null;
  className?: string;
  inline?: boolean;
  highlights?: readonly HighlightRange[];
}

interface MathSegment {
  tex: string;
  displayMode: boolean;
  highlighted: boolean;
}

const SAFE_LINK_RE = /^(?:https?:|mailto:|\/|#)/i;

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (SAFE_LINK_RE.test(trimmed)) return trimmed;
  return null;
}

const richMarked = new Marked({
  gfm: true,
  breaks: true,
  async: false,
  renderer: {
    link(token) {
      const inner = this.parser.parseInline(token.tokens);
      const safeHref = sanitizeHref(token.href);
      if (!safeHref) {
        return inner;
      }
      const titleAttr = token.title ? ` title="${escapeHtmlAttr(token.title)}"` : '';
      return `<a href="${escapeHtmlAttr(safeHref)}"${titleAttr} target="_blank" rel="noopener noreferrer">${inner}</a>`;
    },
  },
});

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function findClosingDelimiter(text: string, startIndex: number, delimiter: string): number {
  let pos = startIndex;
  while (pos < text.length) {
    const idx = text.indexOf(delimiter, pos);
    if (idx === -1) return -1;
    if (!isEscaped(text, idx)) {
      return idx;
    }
    pos = idx + 1;
  }
  return -1;
}

function findClosingInlineDollar(text: string, startIndex: number): number {
  let pos = startIndex;
  while (pos < text.length) {
    const ch = text[pos]!;
    if (ch === '\n' || ch === '\r') {
      return -1;
    }
    if (ch === '$' && !isEscaped(text, pos)) {
      if (text[pos + 1] === '$') {
        return -1;
      }
      const prevChar = pos > startIndex ? text[pos - 1]! : '';
      const nextChar = pos + 1 < text.length ? text[pos + 1]! : '';
      if (prevChar && !/\s/.test(prevChar) && !/\d/.test(nextChar)) {
        return pos;
      }
      return -1;
    }
    pos += 1;
  }
  return -1;
}

const LIST_ITEM_START_RE = /^[ \t]{0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const INDENTED_CODE_LINE_RE = /^(?: {4}| {0,3}\t)/;
const BLANK_LINE_RE = /^[ \t]*$/;

function normalizeContentAndHighlights(
  content: string,
  highlights?: readonly HighlightRange[],
): { normalized: string; ranges: HighlightRange[] } {
  if (!highlights || highlights.length === 0) {
    return { normalized: content.replace(/\r\n?/g, '\n'), ranges: [] };
  }

  let normalized = content;
  let rawToNorm: Int32Array | null = null;
  if (content.includes('\r')) {
    rawToNorm = new Int32Array(content.length + 1);
    let out = '';
    for (let i = 0; i < content.length; ) {
      rawToNorm[i] = out.length;
      if (content[i] === '\r') {
        if (content[i + 1] === '\n') {
          rawToNorm[i + 1] = out.length;
          out += '\n';
          i += 2;
        } else {
          out += '\n';
          i += 1;
        }
      } else {
        out += content[i]!;
        i += 1;
      }
    }
    rawToNorm[content.length] = out.length;
    normalized = out;
  }

  const maxLen = normalized.length;
  if (maxLen === 0) {
    return { normalized, ranges: [] };
  }

  const clean: HighlightRange[] = [];
  for (const r of highlights) {
    const rawStart = Math.max(0, Math.min(content.length, r.start));
    const rawEnd = Math.max(0, Math.min(content.length, r.end));
    const start = rawToNorm ? rawToNorm[rawStart]! : rawStart;
    const end = rawToNorm ? rawToNorm[rawEnd]! : rawEnd;
    if (end > start && start < maxLen) {
      clean.push({ start, end: Math.min(maxLen, end) });
    }
  }
  if (clean.length === 0) {
    return { normalized, ranges: [] };
  }

  clean.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: HighlightRange[] = [{ ...clean[0]! }];
  for (let i = 1; i < clean.length; i += 1) {
    const next = clean[i]!;
    const tail = merged[merged.length - 1]!;
    if (next.start <= tail.end) {
      if (next.end > tail.end) {
        tail.end = next.end;
      }
    } else {
      merged.push({ ...next });
    }
  }
  return { normalized, ranges: merged };
}

function extractMathSegments(
  source: string,
  inline = false,
  ranges: readonly HighlightRange[] = [],
): { masked: string; segments: MathSegment[]; tokenPrefix: string; markStart: string; markEnd: string } {
  let nonce = Math.random().toString(36).slice(2, 10);
  while (source.includes(`QHMT${nonce}IDX`)) {
    nonce = `${nonce}${Math.random().toString(36).slice(2, 6)}`;
  }
  const tokenPrefix = `QHMT${nonce}IDX`;

  let markStart = '';
  let markEnd = '';
  if (ranges.length > 0) {
    let hlNonce = Math.random().toString(36).slice(2, 10);
    while (source.includes(`QHMS${hlNonce}S`) || source.includes(`QHME${hlNonce}E`)) {
      hlNonce = `${hlNonce}${Math.random().toString(36).slice(2, 6)}`;
    }
    markStart = `QHMS${hlNonce}S`;
    markEnd = `QHME${hlNonce}E`;
  }

  const segments: MathSegment[] = [];
  let out = '';
  let i = 0;
  let plainStart = 0;
  let rangeIdx = 0;
  let prevLineBlank = true;
  let inListContext = false;

  const emitTextRange = (from: number, to: number) => {
    if (to <= from) return;
    if (ranges.length === 0) {
      out += source.slice(from, to);
      return;
    }
    let cursor = from;
    while (rangeIdx < ranges.length && ranges[rangeIdx]!.end <= cursor) {
      rangeIdx += 1;
    }
    let idx = rangeIdx;
    while (idx < ranges.length && ranges[idx]!.start < to) {
      const r = ranges[idx]!;
      if (r.start > cursor) {
        out += source.slice(cursor, r.start);
      }
      const hlStart = Math.max(cursor, r.start);
      const hlEnd = Math.min(to, r.end);
      if (hlEnd > hlStart) {
        out += `${markStart}${source.slice(hlStart, hlEnd)}${markEnd}`;
      }
      cursor = Math.max(cursor, hlEnd);
      if (r.end <= to) {
        rangeIdx = idx + 1;
      }
      idx += 1;
    }
    if (cursor < to) {
      out += source.slice(cursor, to);
    }
  };

  const overlapsHighlight = (start: number, end: number): boolean => {
    if (ranges.length === 0 || end <= start) return false;
    while (rangeIdx < ranges.length && ranges[rangeIdx]!.end <= start) {
      rangeIdx += 1;
    }
    for (let idx = rangeIdx; idx < ranges.length && ranges[idx]!.start < end; idx += 1) {
      if (ranges[idx]!.end > start) {
        return true;
      }
    }
    return false;
  };

  const pushMath = (tex: string, displayMode: boolean, highlighted: boolean) => {
    const token = `${tokenPrefix}${segments.length}END`;
    segments.push({ tex, displayMode, highlighted });
    out += token;
  };

  while (i < source.length) {
    const atLineStart = i === 0 || source[i - 1] === '\n';

    if (atLineStart) {
      const lineEnd = source.indexOf('\n', i);
      const currentLine = source.slice(i, lineEnd === -1 ? source.length : lineEnd);
      const isBlankLine = BLANK_LINE_RE.test(currentLine);

      // Keep 4-space / tab-indented Markdown code blocks verbatim when not inside a list
      if (
        !inline &&
        prevLineBlank &&
        !inListContext &&
        !isBlankLine &&
        INDENTED_CODE_LINE_RE.test(currentLine)
      ) {
        let cursor = lineEnd === -1 ? source.length : lineEnd + 1;
        let endIdx = cursor;
        while (cursor < source.length) {
          const nextLineEnd = source.indexOf('\n', cursor);
          const nextCursor = nextLineEnd === -1 ? source.length : nextLineEnd + 1;
          const nextLine = source.slice(cursor, nextLineEnd === -1 ? source.length : nextLineEnd);
          if (BLANK_LINE_RE.test(nextLine)) {
            cursor = nextCursor;
            continue;
          }
          if (INDENTED_CODE_LINE_RE.test(nextLine)) {
            endIdx = nextCursor;
            cursor = nextCursor;
            continue;
          }
          break;
        }
        i = endIdx;
        prevLineBlank = endIdx < source.length && source[endIdx - 1] === '\n'
          ? false
          : prevLineBlank;
        continue;
      }

      // Keep fenced code blocks verbatim so $ inside code is untouched
      const fenceMatch = currentLine.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
      if (fenceMatch) {
        const fenceChar = fenceMatch[1]![0]!;
        const fenceLen = fenceMatch[1]!.length;
        if (lineEnd === -1) {
          i = source.length;
          break;
        }
        let cursor = lineEnd + 1;
        let endIdx = source.length;
        while (cursor < source.length) {
          const nextLineEnd = source.indexOf('\n', cursor);
          const nextCursor = nextLineEnd === -1 ? source.length : nextLineEnd + 1;
          const line = source.slice(cursor, nextLineEnd === -1 ? source.length : nextLineEnd);
          const closeMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
          if (closeMatch && closeMatch[1]![0] === fenceChar && closeMatch[1]!.length >= fenceLen) {
            endIdx = nextCursor;
            break;
          }
          cursor = nextCursor;
        }
        i = endIdx;
        prevLineBlank = false;
        inListContext = false;
        continue;
      }

      if (isBlankLine) {
        prevLineBlank = true;
      } else {
        if (LIST_ITEM_START_RE.test(currentLine)) {
          inListContext = true;
        } else if (!/^(?: {2,}|\t)/.test(currentLine)) {
          inListContext = false;
        }
        prevLineBlank = false;
      }
    }

    // Keep inline code spans verbatim
    if (source[i] === '`') {
      let tickCount = 1;
      while (source[i + tickCount] === '`') tickCount += 1;
      const closingMarker = '`'.repeat(tickCount);
      let searchPos = i + tickCount;
      let closeIdx = -1;
      while (searchPos < source.length) {
        const idx = source.indexOf(closingMarker, searchPos);
        if (idx === -1) break;
        const beforeOk = source[idx - 1] !== '`';
        const afterOk = source[idx + tickCount] !== '`';
        if (beforeOk && afterOk) {
          closeIdx = idx + tickCount;
          break;
        }
        searchPos = idx + 1;
      }
      if (closeIdx !== -1) {
        i = closeIdx;
        continue;
      }
      i += tickCount;
      continue;
    }

    // Display math: $$...$$
    if (source[i] === '$' && source[i + 1] === '$' && !isEscaped(source, i)) {
      const closeIdx = findClosingDelimiter(source, i + 2, '$$');
      if (closeIdx !== -1) {
        const tex = source.slice(i + 2, closeIdx).trim();
        if (tex.length > 0) {
          const mathEnd = closeIdx + 2;
          emitTextRange(plainStart, i);
          pushMath(tex, true, overlapsHighlight(i, mathEnd));
          i = mathEnd;
          plainStart = mathEnd;
          continue;
        }
      }
    }

    // Display math: \[...\]
    if (source[i] === '\\' && source[i + 1] === '[' && !isEscaped(source, i)) {
      const closeIdx = findClosingDelimiter(source, i + 2, '\\]');
      if (closeIdx !== -1) {
        const tex = source.slice(i + 2, closeIdx).trim();
        if (tex.length > 0) {
          const mathEnd = closeIdx + 2;
          emitTextRange(plainStart, i);
          pushMath(tex, true, overlapsHighlight(i, mathEnd));
          i = mathEnd;
          plainStart = mathEnd;
          continue;
        }
      }
    }

    // Inline math: \(...\)
    if (source[i] === '\\' && source[i + 1] === '(' && !isEscaped(source, i)) {
      const closeIdx = findClosingDelimiter(source, i + 2, '\\)');
      if (closeIdx !== -1) {
        const tex = source.slice(i + 2, closeIdx).trim();
        if (tex.length > 0) {
          const mathEnd = closeIdx + 2;
          emitTextRange(plainStart, i);
          pushMath(tex, false, overlapsHighlight(i, mathEnd));
          i = mathEnd;
          plainStart = mathEnd;
          continue;
        }
      }
    }

    // Inline math: $...$
    if (source[i] === '$' && source[i + 1] !== '$' && !isEscaped(source, i)) {
      const nextChar = i + 1 < source.length ? source[i + 1]! : '';
      if (nextChar && !/\s/.test(nextChar)) {
        const closeIdx = findClosingInlineDollar(source, i + 1);
        if (closeIdx !== -1) {
          const tex = source.slice(i + 1, closeIdx).trim();
          if (tex.length > 0) {
            const mathEnd = closeIdx + 1;
            emitTextRange(plainStart, i);
            pushMath(tex, false, overlapsHighlight(i, mathEnd));
            i = mathEnd;
            plainStart = mathEnd;
            continue;
          }
        }
      }
    }

    i += 1;
  }

  emitTextRange(plainStart, source.length);

  return { masked: out, segments, tokenPrefix, markStart, markEnd };
}

function applyMarkSentinelsToHtml(html: string, markStart: string, markEnd: string): string {
  const sentinelRe = new RegExp(`(${markStart}|${markEnd})`, 'g');
  const tagRe = /<[^>]+>/g;
  let depth = 0;

  const processText = (text: string): string => {
    if (!text) return '';
    const parts = text.split(sentinelRe);
    let res = '';
    for (const part of parts) {
      if (!part) continue;
      if (part === markStart) {
        depth += 1;
      } else if (part === markEnd) {
        depth = Math.max(0, depth - 1);
      } else if (depth > 0 && /\S/.test(part)) {
        res += `<mark>${part}</mark>`;
      } else {
        res += part;
      }
    }
    return res;
  };

  const stripSentinelsInTag = (tag: string): string => {
    const parts = tag.split(sentinelRe);
    let res = '';
    for (const part of parts) {
      if (!part) continue;
      if (part === markStart) {
        depth += 1;
      } else if (part === markEnd) {
        depth = Math.max(0, depth - 1);
      } else {
        res += part;
      }
    }
    return res;
  };

  let result = '';
  let lastIndex = 0;
  for (const match of html.matchAll(tagRe)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      result += processText(html.slice(lastIndex, idx));
    }
    result += stripSentinelsInTag(match[0]);
    lastIndex = idx + match[0].length;
  }
  if (lastIndex < html.length) {
    result += processText(html.slice(lastIndex));
  }
  return result;
}

function renderKatexSafe(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: false,
      output: 'htmlAndMathml',
    });
  } catch {
    const escaped = escapeHtmlText(tex);
    return displayMode ? `<code>$$${escaped}$$</code>` : `<code>$${escaped}$</code>`;
  }
}

export function renderRichContentHtml(
  content: string,
  inline = false,
  highlights?: readonly HighlightRange[],
): string {
  const { normalized, ranges } = normalizeContentAndHighlights(content, highlights);
  const { masked, segments, tokenPrefix, markStart, markEnd } = extractMathSegments(normalized, inline, ranges);

  let html: string;
  try {
    html = inline
      ? richMarked.parseInline(masked, { async: false })
      : richMarked.parse(masked, { async: false });
  } catch {
    html = escapeHtmlText(masked);
  }

  if (markStart && markEnd) {
    html = applyMarkSentinelsToHtml(html, markStart, markEnd);
  }

  if (segments.length > 0) {
    const renderedSegments = segments.map((seg) => {
      const rendered = renderKatexSafe(seg.tex, seg.displayMode);
      return seg.highlighted ? `<mark>${rendered}</mark>` : rendered;
    });
    const tokenRegex = new RegExp(`${tokenPrefix}(\\d+)END`, 'g');
    html = html.replace(tokenRegex, (_, idx: string) => renderedSegments[Number(idx)] ?? '');
  }

  return DOMPurify.sanitize(html, {
    ADD_ATTR: ['target', 'rel'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'style', 'form', 'foreignObject'],
    ALLOW_UNKNOWN_PROTOCOLS: false,
  });
}

export function RichContent({ content, className, inline = false, highlights }: RichContentProps) {
  const trimmed = typeof content === 'string' ? content.trim() : '';

  const sanitizedHtml = useMemo(() => {
    if (!trimmed) return '';
    return renderRichContentHtml(content ?? '', inline, highlights);
  }, [content, inline, trimmed, highlights]);

  if (!trimmed) {
    return null;
  }

  const classes = [
    'rich-content',
    inline ? 'rich-content--inline' : 'rich-content--block',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  if (inline) {
    return (
      <span
        className={classes}
        dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
      />
    );
  }

  return (
    <div
      className={classes}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
}
