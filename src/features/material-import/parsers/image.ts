import { MaterialImportError, type MaterialFile, type MaterialImage } from '../types';

async function decodeImage(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
  }
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    return {
      source: image, width: image.naturalWidth, height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export async function compressMaterialImage(file: MaterialFile, signal?: AbortSignal): Promise<MaterialImage> {
  const blob = new Blob([await file.arrayBuffer()]);
  signal?.throwIfAborted();
  const decoded = await decodeImage(blob);
  try {
    signal?.throwIfAborted();
    const ratio = Math.min(1, 1600 / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * ratio));
    const height = Math.max(1, Math.round(decoded.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new MaterialImportError('CANVAS_UNAVAILABLE', '当前浏览器无法压缩图片。');
    context.fillStyle = 'white';
    context.fillRect(0, 0, width, height);
    context.drawImage(decoded.source, 0, 0, width, height);
    return { fileName: file.name, width, height, dataUrl: canvas.toDataURL('image/jpeg', 0.82) };
  } finally {
    decoded.release();
  }
}
