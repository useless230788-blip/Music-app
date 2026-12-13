/**
 * Artwork-driven theming for the popup player.
 *
 * `paletteFromPixels` is a pure function (easy to test); `extractPalette` wraps
 * it with image loading, CORS handling and a cache. Any failure resolves to
 * `null`, and callers fall back to DEFAULT_PALETTE.
 */

export type RGB = [number, number, number];

export interface ArtworkPalette {
  primary: string;
  secondary: string;
  background: string;
  ambient: string;
  highlight: string;
  surface: string;
  text: string;
  primaryRgb: RGB;
  secondaryRgb: RGB;
  highlightRgb: RGB;
  ambientRgb: RGB;
  /** 0 (dark artwork) .. 1 (bright artwork) */
  brightness: number;
  warm: boolean;
  isDefault: boolean;
}

// ---------- colour helpers --------------------------------------------------

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  const d = max - min;
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): RGB {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

const toHex = ([r, g, b]: RGB) =>
  '#' + [r, g, b].map((v) => clamp(v, 0, 255).toString(16).padStart(2, '0')).join('');

const hsl = (h: number, s: number, l: number): { rgb: RGB; hex: string } => {
  const rgb = hslToRgb(h, s, l);
  return { rgb, hex: toHex(rgb) };
};

const hueDistance = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

// ---------- default (ELITE MUSIC blue) -------------------------------------

export const DEFAULT_PALETTE: ArtworkPalette = {
  primary: '#8dbbff',
  secondary: '#7f8cff',
  background: '#050608',
  ambient: '#0f1c3a',
  highlight: '#dce9ff',
  surface: '#0b0d12',
  text: '#f3f6fc',
  primaryRgb: [141, 187, 255],
  secondaryRgb: [127, 140, 255],
  highlightRgb: [220, 233, 255],
  ambientRgb: [15, 28, 58],
  brightness: 0.3,
  warm: false,
  isDefault: true,
};

// ---------- palette generation ---------------------------------------------

const BUCKETS = 18; // 20 degrees each

interface Bucket {
  w: number;
  x: number;
  y: number;
  s: number;
  l: number;
}

/** Build a palette from RGBA pixel data (e.g. from a small canvas). */
export function paletteFromPixels(data: ArrayLike<number>): ArtworkPalette | null {
  const buckets: Bucket[] = Array.from({ length: BUCKETS }, () => ({ w: 0, x: 0, y: 0, s: 0, l: 0 }));
  let count = 0;
  let sumL = 0;
  let sumS = 0;

  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 125) continue;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    count++;
    sumL += l;
    sumS += s;
    if (l < 0.1 || l > 0.94 || s < 0.08) continue;
    // Favour saturated mid-tones; near-black / near-white / grey pixels barely count.
    const w = (0.05 + s * s) * (1 - Math.abs(l - 0.5) * 1.3);
    if (w <= 0) continue;
    const idx = Math.floor((h / 360) * BUCKETS) % BUCKETS;
    const b = buckets[idx];
    const rad = (h * Math.PI) / 180;
    b.w += w;
    b.x += Math.cos(rad) * w;
    b.y += Math.sin(rad) * w;
    b.s += s * w;
    b.l += l * w;
  }

  if (count < 16) return null;

  const avgL = sumL / count;
  const avgS = sumS / count;
  const warmHue = (h: number) => h < 70 || h >= 330;

  let best = -1;
  let bestW = 0;
  buckets.forEach((b, i) => {
    if (b.w > bestW) {
      bestW = b.w;
      best = i;
    }
  });

  // Monochrome / near-grey artwork -> silver & graphite.
  if (best < 0 || avgS < 0.1 || bestW < count * 0.012) {
    const h = 215;
    const primary = hsl(h, 0.1, 0.8);
    const secondary = hsl(h, 0.08, 0.6);
    const highlight = hsl(h, 0.12, 0.92);
    const ambient = hsl(h, 0.08, 0.15);
    return {
      primary: primary.hex,
      secondary: secondary.hex,
      background: hsl(h, 0.06, 0.03).hex,
      ambient: ambient.hex,
      highlight: highlight.hex,
      surface: hsl(h, 0.05, 0.075).hex,
      text: '#f4f5f7',
      primaryRgb: primary.rgb,
      secondaryRgb: secondary.rgb,
      highlightRgb: highlight.rgb,
      ambientRgb: ambient.rgb,
      brightness: avgL,
      warm: false,
      isDefault: false,
    };
  }

  const hueOf = (b: Bucket) => ((Math.atan2(b.y, b.x) * 180) / Math.PI + 360) % 360;
  const dom = buckets[best];
  const h1 = hueOf(dom);
  const domS = dom.s / dom.w;
  const domL = dom.l / dom.w;

  // Secondary: the strongest bucket that is clearly a different hue.
  let h2 = -1;
  let s2 = 0.45;
  let secW = 0;
  buckets.forEach((b, i) => {
    if (i === best || b.w < bestW * 0.2) return;
    if (hueDistance(hueOf(b), h1) < 45) return;
    if (b.w > secW) {
      secW = b.w;
      h2 = hueOf(b);
      s2 = b.s / b.w;
    }
  });
  const warm = warmHue(h1);
  if (h2 < 0) h2 = h1 + (warm ? -26 : 34); // analogous companion

  // Tame saturation / lightness: premium, never neon, always readable on dark.
  const pS = clamp(domS * 0.85, 0.32, warm ? 0.66 : 0.7);
  const pL = clamp(avgL < 0.25 ? 0.66 : domL + 0.12, 0.6, 0.73);
  const primary = hsl(h1, pS, pL);
  const secondary = hsl(h2, clamp(s2 * 0.8, 0.3, 0.6), 0.64);
  const highlight = hsl(h1, clamp(pS, 0.4, 0.75), 0.88);
  const ambientL = avgL > 0.6 ? 0.13 : 0.17;
  const ambient = hsl(h1, clamp(pS * 0.85, 0.3, 0.55), ambientL);

  return {
    primary: primary.hex,
    secondary: secondary.hex,
    background: hsl(h1, 0.35, 0.03).hex,
    ambient: ambient.hex,
    highlight: highlight.hex,
    surface: hsl(h1, 0.22, 0.075).hex,
    text: hsl(h1, 0.22, 0.96).hex,
    primaryRgb: primary.rgb,
    secondaryRgb: secondary.rgb,
    highlightRgb: highlight.rgb,
    ambientRgb: ambient.rgb,
    brightness: avgL,
    warm,
    isDefault: false,
  };
}

// ---------- loading + cache -------------------------------------------------

const cache = new Map<string, ArtworkPalette | null>();
const inflight = new Map<string, Promise<ArtworkPalette | null>>();
const CACHE_LIMIT = 200;

export function getCachedPalette(url: string): ArtworkPalette | null | undefined {
  return cache.get(url);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    const timer = setTimeout(() => reject(new Error('artwork timeout')), 8000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('artwork failed'));
    };
    img.src = url;
  });
}

/**
 * Resolve the palette for an artwork URL. Resolves `null` when the image can't
 * be read (CORS, 404, timeout) so the UI keeps / falls back to the default theme.
 */
export function extractPalette(url: string): Promise<ArtworkPalette | null> {
  if (!url) return Promise.resolve(null);
  if (cache.has(url)) return Promise.resolve(cache.get(url) ?? null);
  const pending = inflight.get(url);
  if (pending) return pending;

  const job = (async () => {
    try {
      const img = await loadImage(url);
      const SIZE = 40;
      const canvas = document.createElement('canvas');
      canvas.width = SIZE;
      canvas.height = SIZE;
      const g = canvas.getContext('2d', { willReadFrequently: true });
      if (!g) return null;
      g.drawImage(img, 0, 0, SIZE, SIZE);
      const { data } = g.getImageData(0, 0, SIZE, SIZE); // throws if canvas is tainted
      return paletteFromPixels(data);
    } catch {
      return null;
    }
  })().then((p) => {
    if (cache.size >= CACHE_LIMIT) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
    cache.set(url, p);
    inflight.delete(url);
    return p;
  });

  inflight.set(url, job);
  return job;
}

/** CSS custom properties for a palette (consumed by popup-player.css). */
export function paletteToCssVars(p: ArtworkPalette): Record<string, string> {
  return {
    '--theme-primary': p.primary,
    '--theme-secondary': p.secondary,
    '--theme-background': p.background,
    '--theme-ambient': p.ambient,
    '--theme-highlight': p.highlight,
    '--theme-surface': p.surface,
    '--theme-text': p.text,
  };
}
