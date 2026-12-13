import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  connectAnalyser,
  getAnalyserSampleRate,
  resumeAnalyserContext,
  supportsLiveAnalysis,
} from '@/lib/music/audio-analyser';
import type { ArtworkPalette, RGB } from '@/lib/music/artwork-theme';

/**
 * One requestAnimationFrame loop drives:
 *  - the radial frequency bars around the artwork (canvas, optional - only
 *    mounted on the Now Playing tab),
 *  - a light particle layer (canvas),
 *  - three CSS variables (--ep-bass / --ep-mid / --ep-treble) on the ambient
 *    background layer, so lighting follows the real music.
 *
 * The loop only runs while there is something to animate (music playing, bars
 * settling, or colours cross-fading) and is cancelled when the tab is hidden.
 * Bar heights come from AnalyserNode.getByteFrequencyData(); when no real
 * signal is available the bars show a dim, slow "idle" shimmer that is not
 * derived from any audio.
 */

/** 'live' = real FFT of the audio. 'simulated' = tempo-driven motion for sources the browser won't let us analyse (iframe tracks, Safari). */
export type VizMode = 'live' | 'simulated';

interface Options {
  active: boolean; // popup is open
  isPlaying: boolean;
  songKey: string;
  palette: ArtworkPalette;
  getAudio: () => HTMLAudioElement | null;
  barsCanvas: RefObject<HTMLCanvasElement | null>;
  bgCanvas: RefObject<HTMLCanvasElement | null>;
  ambientEl: RefObject<HTMLElement | null>;
  /** Bumps when the bars canvas mounts/unmounts (tab switch) so we redraw. */
  layoutKey: string;
}

const MAX_BARS = 96;
const PARTICLES = 34;

interface Particle {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function isLowPower() {
  if (typeof navigator === 'undefined') return false;
  const n = navigator as Navigator & { deviceMemory?: number };
  return (n.hardwareConcurrency ?? 8) <= 4 || (n.deviceMemory ?? 8) <= 4;
}

export function usePlayerVisualizer(opts: Options): VizMode {
  const { active, isPlaying, songKey, palette, getAudio, barsCanvas, bgCanvas, ambientEl, layoutKey } = opts;
  const [mode, setMode] = useState<VizMode>('simulated');

  // Everything the loop mutates lives in refs: no React re-renders per frame.
  const s = useRef({
    raf: 0,
    running: false,
    last: 0,
    frame: 0,
    analyser: null as AnalyserNode | null,
    freq: null as Uint8Array | null,
    values: new Float32Array(MAX_BARS),
    targets: new Float32Array(MAX_BARS),
    binRanges: [] as [number, number][],
    binKey: '',
    bass: 0,
    mid: 0,
    treble: 0,
    written: [-1, -1, -1],
    silentMs: 0,
    liveMs: 0,
    mode: 'simulated' as VizMode,
    seed: 0,
    gain: 0.5,
    cur: {
      p: [...palette.primaryRgb] as RGB,
      s: [...palette.secondaryRgb] as RGB,
      h: [...palette.highlightRgb] as RGB,
    },
    tgt: {
      p: palette.primaryRgb,
      s: palette.secondaryRgb,
      h: palette.highlightRgb,
    },
    particles: [] as Particle[],
    barsBox: { w: 0, h: 0, dpr: 1, el: null as HTMLCanvasElement | null },
    bgBox: { w: 0, h: 0, dpr: 1, el: null as HTMLCanvasElement | null },
    playing: isPlaying,
    reduced: false,
    low: false,
  });

  // ---- keep live inputs in the ref -----------------------------------------
  s.current.playing = isPlaying;
  if (s.current.seed === 0 || (s.current as { key?: string }).key !== songKey) {
    let h = 7;
    for (let i = 0; i < songKey.length; i++) h = (h * 31 + songKey.charCodeAt(i)) >>> 0;
    s.current.seed = h || 1;
    (s.current as { key?: string }).key = songKey;
  }
  s.current.tgt = { p: palette.primaryRgb, s: palette.secondaryRgb, h: palette.highlightRgb };

  const start = useRef<() => void>(() => {});
  const remeasure = useRef<() => void>(() => {});

  useEffect(() => {
    if (!active) return;
    const st = s.current;
    st.reduced = prefersReducedMotion();
    st.low = isLowPower();

    if (st.particles.length === 0) {
      const n = st.reduced ? 0 : st.low ? 12 : PARTICLES;
      st.particles = Array.from({ length: n }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 0.6 + Math.random() * 1.6,
        vy: 0.00002 + Math.random() * 0.00005,
        vx: (Math.random() - 0.5) * 0.00002,
        phase: Math.random() * Math.PI * 2,
      }));
    }

    // ---- sizing --------------------------------------------------------------
    const dprCap = st.low ? 1 : 2;
    const measure = (c: HTMLCanvasElement | null, box: typeof st.barsBox, cap: number) => {
      if (!c) return;
      const dpr = Math.min(window.devicePixelRatio || 1, cap);
      const w = Math.max(1, Math.round(c.clientWidth));
      const h = Math.max(1, Math.round(c.clientHeight));
      if (box.el !== c || box.w !== w || box.h !== h || box.dpr !== dpr) {
        box.el = c;
        box.w = w;
        box.h = h;
        box.dpr = dpr;
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
    };
    const resize = () => {
      measure(barsCanvas.current, st.barsBox, dprCap);
      measure(bgCanvas.current, st.bgBox, Math.min(dprCap, 1.5));
      requestFrame();
    };
    const ro = new ResizeObserver(resize);
    const observe = () => {
      if (barsCanvas.current) ro.observe(barsCanvas.current);
      if (bgCanvas.current) ro.observe(bgCanvas.current);
    };
    observe();
    remeasure.current = () => {
      observe();
      resize();
    };

    // ---- analyser wiring -------------------------------------------------------
    const audio = getAudio();
    const trySync = () => {
      const el = getAudio();
      if (!el || !supportsLiveAnalysis(el)) return;
      void resumeAnalyserContext();
      const a = connectAnalyser(el);
      if (a && a !== st.analyser) {
        st.analyser = a;
        st.freq = new Uint8Array(a.frequencyBinCount);
      } else if (a) {
        st.analyser = a;
      }
    };
    trySync();
    audio?.addEventListener('playing', trySync);
    audio?.addEventListener('loadedmetadata', trySync);
    const onGesture = () => {
      if (st.analyser && st.mode === 'live') return;
      trySync();
    };
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture);

    // ---- bar -> FFT-bin mapping (log scale 40 Hz .. 14 kHz) ----------------------
    const buildBins = (half: number) => {
      const key = `${half}:${getAnalyserSampleRate()}:${st.freq?.length ?? 0}`;
      if (key === st.binKey) return;
      st.binKey = key;
      const bins = st.freq?.length ?? 512;
      const nyquist = getAnalyserSampleRate() / 2;
      const binHz = nyquist / bins;
      const lo = 40;
      const hi = Math.min(14000, nyquist * 0.95);
      st.binRanges = [];
      for (let i = 0; i < half; i++) {
        const f0 = lo * Math.pow(hi / lo, i / half);
        const f1 = lo * Math.pow(hi / lo, (i + 1) / half);
        let b0 = Math.floor(f0 / binHz);
        let b1 = Math.max(b0 + 1, Math.ceil(f1 / binHz));
        b0 = Math.min(b0, bins - 1);
        b1 = Math.min(b1, bins);
        st.binRanges.push([b0, b1]);
      }
    };

    const barCountFor = (w: number) => (w < 340 ? 48 : w < 480 ? 64 : w < 720 ? 80 : 96);

    // ---- main loop ---------------------------------------------------------------
    const frame = (ts: number) => {
      st.raf = 0;
      if (document.hidden) {
        st.running = false;
        return;
      }
      const dt = Math.min(60, st.last ? ts - st.last : 16.7);
      st.last = ts;
      st.frame++;
      const k = dt / 16.7;

      const bars = barCountFor(st.barsBox.w || 480);
      const half = bars / 2;
      const playing = st.playing;

      // 1) targets
      let liveSignal = false;
      let analyserOk = false;
      if (playing && st.analyser && st.freq) {
        analyserOk = true;
        st.analyser.getByteFrequencyData(st.freq as Uint8Array<ArrayBuffer>);
        buildBins(half);
        let peak = 0;
        for (let i = 0; i < half; i++) {
          const [b0, b1] = st.binRanges[i];
          let sum = 0;
          for (let b = b0; b < b1; b++) sum += st.freq[b];
          const avg = sum / Math.max(1, b1 - b0) / 255;
          // Treble carries less energy: gently tilt so the whole spectrum is visible.
          const tilt = 0.82 + (i / half) * 0.55;
          const raw = Math.pow(avg * tilt, 1.2);
          st.targets[i] = raw;
          if (raw > peak) peak = raw;
        }
        liveSignal = peak > 0.008;
        // Auto-gain: quiet masters and loud masters both use the full bar range,
        // while the shape still follows the real spectrum frame by frame.
        st.gain = Math.max(peak, st.gain * Math.pow(0.9985, k)); // slow release
        const norm = 1 / Math.max(0.3, st.gain);
        for (let i = 0; i < half; i++) st.targets[i] = Math.min(1, st.targets[i] * norm * 0.95);
      }

      // Detect "connected but no data" (suspended context / CORS-silenced stream).
      if (playing && analyserOk) {
        if (liveSignal) {
          st.silentMs = 0;
          st.liveMs += dt;
        } else {
          st.silentMs += dt;
          st.liveMs = 0;
        }
      } else {
        st.silentMs = playing ? st.silentMs + dt : 0;
      }
      const live = playing && analyserOk && st.silentMs < 1500;
      const nextMode: VizMode = live ? 'live' : 'simulated';
      if (nextMode !== st.mode) {
        st.mode = nextMode;
        setMode(nextMode);
      }

      if (!live) {
        if (playing) {
          // Tempo-driven motion (NOT real audio data) for sources we cannot analyse.
          const seed = st.seed;
          const beat = 60000 / (84 + (seed % 57));
          const ph = (ts % beat) / beat;
          const kick = Math.pow(Math.max(0, 1 - ph * 2.4), 2);
          const ph2 = ((ts + beat / 2) % beat) / beat;
          const snare = Math.pow(Math.max(0, 1 - ph2 * 3.2), 2) * 0.7;
          const hp = (ts % (beat / 2)) / (beat / 2);
          const hat = Math.pow(Math.max(0, 1 - hp * 4), 2);
          const amp = st.reduced ? 0.4 : 1;
          for (let i = 0; i < half; i++) {
            const t = i / half;
            const bassW = Math.exp(-t * 5);
            const midW = Math.exp(-Math.pow((t - 0.4) / 0.22, 2));
            const trebW = Math.min(1, Math.max(0, (t - 0.45) / 0.3));
            const n = 0.5 + 0.5 * Math.sin(ts * 0.004 * (1 + (i % 7) * 0.13) + i * 1.7 + seed);
            const v = kick * bassW * 0.95 + snare * midW * (0.55 + 0.45 * n) + hat * trebW * 0.6 * n + 0.07 * n;
            st.targets[i] = Math.min(1, v) * amp;
          }
        } else {
          for (let i = 0; i < half; i++) st.targets[i] = 0;
        }
      }

      // 2) smoothing: fast attack, natural decay
      let maxV = 0;
      const attack = 1 - Math.pow(1 - 0.6, k);
      const decay = 1 - Math.pow(1 - 0.11, k);
      for (let i = 0; i < half; i++) {
        const t = st.targets[i];
        const v = st.values[i];
        const nv = v + (t - v) * (t > v ? attack : decay);
        st.values[i] = nv;
        if (nv > maxV) maxV = nv;
      }

      // 3) band energies -> ambient lighting vars
      const avgRange = (a: number, b: number) => {
        let sum = 0;
        const lo = Math.floor(half * a);
        const hi = Math.max(lo + 1, Math.floor(half * b));
        for (let i = lo; i < hi; i++) sum += st.values[i];
        return sum / (hi - lo);
      };
      const bassT = avgRange(0, 0.14);
      const midT = avgRange(0.14, 0.55);
      const trebT = avgRange(0.55, 1);
      const sm = 1 - Math.pow(1 - 0.35, k);
      st.bass = lerp(st.bass, bassT, sm);
      st.mid = lerp(st.mid, midT, sm);
      st.treble = lerp(st.treble, trebT, sm);

      const amb = ambientEl.current;
      if (amb && st.frame % 2 === 0) {
        const vals = [st.bass, st.mid, st.treble];
        const names = ['--ep-bass', '--ep-mid', '--ep-treble'];
        for (let i = 0; i < 3; i++) {
          const q = Math.round(vals[i] * 100) / 100;
          if (Math.abs(q - st.written[i]) >= 0.02 || (q === 0 && st.written[i] !== 0)) {
            st.written[i] = q;
            amb.style.setProperty(names[i], q.toFixed(2));
          }
        }
      }

      // 4) colour cross-fade (~600-1000 ms, matches the CSS theme transition)
      const ck = 1 - Math.exp(-dt / 260);
      let colorsMoving = false;
      (['p', 's', 'h'] as const).forEach((key) => {
        const c = st.cur[key];
        const t = st.tgt[key];
        for (let i = 0; i < 3; i++) {
          const d = t[i] - c[i];
          if (Math.abs(d) > 0.6) {
            c[i] += d * ck;
            colorsMoving = true;
          } else c[i] = t[i];
        }
      });

      // 5) draw
      drawBars(bars, live);
      if (st.frame % (st.low ? 3 : 2) === 0) drawParticles(ts);

      // 6) keep going only while needed
      const needsLoop = playing || maxV > 0.004 || colorsMoving || st.bass > 0.004;
      if (needsLoop) {
        st.raf = requestAnimationFrame(frame);
      } else {
        st.running = false;
        st.last = 0;
        if (amb) {
          ['--ep-bass', '--ep-mid', '--ep-treble'].forEach((n) => amb.style.setProperty(n, '0'));
          st.written = [0, 0, 0];
        }
      }
    };

    const rgba = (c: RGB, a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

    const drawBars = (bars: number, live: boolean) => {
      const canvas = barsCanvas.current;
      if (!canvas) return;
      const box = st.barsBox;
      if (!box.w) measure(canvas, box, dprCap);
      const g = canvas.getContext('2d');
      if (!g || !box.w) return;
      g.setTransform(box.dpr, 0, 0, box.dpr, 0, 0);
      g.clearRect(0, 0, box.w, box.h);

      // Radial, left/right-symmetric bars around the disc + artwork.
      // Bass sits at the bottom centre, treble wraps up to the top.
      const S = Math.min(box.w, box.h);
      const cx = box.w / 2;
      const cy = box.h / 2;
      const r0 = S * 0.405;
      const maxLen = S * 0.095;
      const minLen = Math.max(2, S * 0.01);
      const half = bars / 2;
      const stepArc = (Math.PI * 2 * r0) / bars;
      const lw = Math.max(1.6, Math.min(5, stepArc * 0.46));

      const halo = st.bass;
      const grad = g.createRadialGradient(cx, cy, S * 0.3, cx, cy, S * 0.5);
      grad.addColorStop(0, rgba(st.cur.p, 0.05 + halo * 0.3));
      grad.addColorStop(1, rgba(st.cur.p, 0));
      g.fillStyle = grad;
      g.fillRect(0, 0, box.w, box.h);

      g.lineCap = 'round';
      const p = st.cur.p;
      const sc = st.cur.s;
      const hi = st.cur.h;
      for (let k2 = 0; k2 < half; k2++) {
        const v = st.values[k2];
        const len = minLen + v * maxLen;
        const t = k2 / (half - 1 || 1);
        const mixHi = Math.min(1, v * 1.1);
        const col: RGB = [
          lerp(lerp(p[0], sc[0], t * 0.7), hi[0], mixHi * 0.7),
          lerp(lerp(p[1], sc[1], t * 0.7), hi[1], mixHi * 0.7),
          lerp(lerp(p[2], sc[2], t * 0.7), hi[2], mixHi * 0.7),
        ];
        const a = 0.4 + 0.6 * v;
        const th = Math.PI / 2 - ((k2 + 0.5) / half) * Math.PI;
        for (let side = 0; side < 2; side++) {
          const ang = side === 0 ? th : Math.PI - th;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const x0 = cx + ca * r0;
          const y0 = cy + sa * r0;
          const x1 = cx + ca * (r0 + len);
          const y1 = cy + sa * (r0 + len);
          if (v > 0.12) {
            g.strokeStyle = rgba(col, 0.1 * v);
            g.lineWidth = lw * 2.6;
            g.beginPath();
            g.moveTo(x0, y0);
            g.lineTo(x1, y1);
            g.stroke();
          }
          g.strokeStyle = rgba(col, a);
          g.lineWidth = lw;
          g.beginPath();
          g.moveTo(x0, y0);
          g.lineTo(x1, y1);
          g.stroke();
          if (v > 0.08) {
            g.strokeStyle = `rgba(255,255,255,${0.35 * v})`;
            g.lineWidth = Math.max(0.8, lw * 0.32);
            g.beginPath();
            g.moveTo(x0 + ca * len * 0.15, y0 + sa * len * 0.15);
            g.lineTo(x1 - ca * len * 0.1, y1 - sa * len * 0.1);
            g.stroke();
          }
        }
      }
    };

    const drawParticles = (ts: number) => {
      const canvas = bgCanvas.current;
      if (!canvas || st.particles.length === 0) return;
      const box = st.bgBox;
      if (!box.w) measure(canvas, box, Math.min(dprCap, 1.5));
      const g = canvas.getContext('2d');
      if (!g || !box.w) return;
      g.setTransform(box.dpr, 0, 0, box.dpr, 0, 0);
      g.clearRect(0, 0, box.w, box.h);
      const pc = st.cur.h;
      const pulse = 1 + st.bass * 0.5;
      for (const p of st.particles) {
        p.y -= p.vy * 16.7 * (1 + st.mid * 2);
        p.x += p.vx * 16.7;
        if (p.y < -0.02) {
          p.y = 1.02;
          p.x = Math.random();
        }
        if (p.x < -0.02) p.x = 1.02;
        if (p.x > 1.02) p.x = -0.02;
        const tw = 0.5 + 0.5 * Math.sin(ts * 0.0012 + p.phase);
        const a = (0.08 + 0.28 * tw) * (0.6 + st.treble * 1.4);
        g.fillStyle = rgba(pc, Math.min(0.6, a));
        g.beginPath();
        g.arc(p.x * box.w, p.y * box.h, p.r * pulse, 0, Math.PI * 2);
        g.fill();
      }
    };

    function requestFrame() {
      if (st.running || document.hidden) return;
      st.running = true;
      st.last = 0;
      st.raf = requestAnimationFrame(frame);
    }
    start.current = requestFrame;

    const onVisibility = () => {
      if (document.hidden) {
        if (st.raf) cancelAnimationFrame(st.raf);
        st.raf = 0;
        st.running = false;
      } else {
        trySync();
        requestFrame();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    resize();
    requestFrame();

    return () => {
      if (st.raf) cancelAnimationFrame(st.raf);
      st.raf = 0;
      st.running = false;
      start.current = () => {};
      remeasure.current = () => {};
      ro.disconnect();
      audio?.removeEventListener('playing', trySync);
      audio?.removeEventListener('loadedmetadata', trySync);
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // The loop is set up once per open/close; live inputs are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Wake the loop on state changes (play/pause, new song, palette, tab layout).
  useEffect(() => {
    if (!active) return;
    s.current.silentMs = 0;
    remeasure.current();
    start.current();
  }, [active, isPlaying, songKey, palette, layoutKey]);

  return mode;
}
