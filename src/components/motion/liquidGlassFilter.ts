const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function ensureFilterContainer(): SVGSVGElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  const existing = document.querySelector<SVGSVGElement>('svg[data-liquid-glass-filters="true"]');
  if (existing) return existing;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('data-liquid-glass-filters', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none;overflow:hidden';
  document.body.appendChild(svg);
  return svg;
}

export interface LiquidFilterHandle {
  update: (width: number, height: number, radius: number, edge: number) => void;
  dispose: () => void;
}

/** Registers a single-pass 16px SDF displacement SVG filter locked strictly to 0%–100%. */
export function registerLiquidFilter(id: string): LiquidFilterHandle {
  const container = ensureFilterContainer();
  if (!container) {
    return { update: () => undefined, dispose: () => undefined };
  }

  let filter = container.querySelector<SVGFilterElement>(`#${CSS.escape(id)}`);
  if (filter) filter.remove();

  filter = document.createElementNS(SVG_NS, 'filter');
  filter.setAttribute('id', id);
  filter.setAttribute('filterUnits', 'objectBoundingBox');
  filter.setAttribute('primitiveUnits', 'userSpaceOnUse');
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  filter.setAttribute('x', '0%');
  filter.setAttribute('y', '0%');
  filter.setAttribute('width', '100%');
  filter.setAttribute('height', '100%');

  const feImage = document.createElementNS(SVG_NS, 'feImage');
  feImage.setAttribute('result', 'map');
  feImage.setAttribute('x', '0');
  feImage.setAttribute('y', '0');
  feImage.setAttribute('width', '100');
  feImage.setAttribute('height', '40');
  feImage.setAttribute('preserveAspectRatio', 'none');

  const feDisp = document.createElementNS(SVG_NS, 'feDisplacementMap');
  feDisp.setAttribute('in', 'SourceGraphic');
  feDisp.setAttribute('in2', 'map');
  feDisp.setAttribute('scale', '16');
  feDisp.setAttribute('xChannelSelector', 'R');
  feDisp.setAttribute('yChannelSelector', 'G');

  filter.append(feImage, feDisp);
  container.appendChild(filter);

  let lastKey = '';

  function update(rawWidth: number, rawHeight: number, radius: number, edge: number) {
    const w = Math.max(2, Math.round(rawWidth));
    const h = Math.max(2, Math.round(rawHeight));
    const r = Math.min(radius, w / 2, h / 2);
    const e = Math.max(1, Math.round(edge));
    const key = `${w}x${h}:${Math.round(r)}:${e}`;
    if (key === lastKey) return;
    lastKey = key;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return;

    const img = ctx.createImageData(w, h);
    const data = img.data;
    const hx = w / 2;
    const hy = h / 2;
    const sdf = (px: number, py: number) => {
      const qx = Math.abs(px - hx) - (hx - r);
      const qy = Math.abs(py - hy) - (hy - r);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    };

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const px = x + 0.5;
        const py = y + 0.5;
        const s = sdf(px, py);
        const t = clamp(1 + s / e, 0, 1);
        const p = t * t;
        let nx = sdf(px + 1, py) - sdf(px - 1, py);
        let ny = sdf(px, py + 1) - sdf(px, py - 1);
        const len = Math.hypot(nx, ny) || 1;
        nx /= len;
        ny /= len;
        const idx = (y * w + x) * 4;
        data[idx] = Math.round(128 - nx * p * 127);
        data[idx + 1] = Math.round(128 - ny * p * 127);
        data[idx + 2] = 128;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    const url = canvas.toDataURL();
    feImage.setAttribute('href', url);
    feImage.setAttributeNS(XLINK_NS, 'xlink:href', url);
    feImage.setAttribute('width', String(w));
    feImage.setAttribute('height', String(h));
  }

  function dispose() {
    filter?.remove();
    filter = null;
  }

  return { update, dispose };
}
