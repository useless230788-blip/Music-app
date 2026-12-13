/**
 * Real-time audio analysis for the popup player's visualizer.
 *
 * Design goals (UI-only, must never affect playback):
 *  - One shared AudioContext + AnalyserNode for the whole app.
 *  - The existing <audio> element is *observed*, not re-routed. We use
 *    `HTMLMediaElement.captureStream()` + `createMediaStreamSource()`, so the
 *    element keeps playing through the browser's normal output path. Unlike
 *    `createMediaElementSource()` this can never silence playback (suspended
 *    context, cross-origin source, background tab, iOS lock screen ...).
 *  - The analyser is NOT connected to `destination`, so there is no double audio.
 *  - If the browser can't do it (Safari has no captureStream) or the source
 *    can't be read (cross-origin without CORS), `connectAnalyser` returns null
 *    and the UI shows an honest, clearly-idle fallback instead of fake data.
 */

type CapturableAudio = HTMLAudioElement & {
  captureStream?: () => MediaStream;
};

type AudioContextCtor = typeof AudioContext;

let ctx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let connectedTrackId = '';
let connectedElement: HTMLAudioElement | null = null;

function getCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

/** True when this browser can analyse the live output of an <audio> element. */
export function supportsLiveAnalysis(audio: HTMLAudioElement | null): boolean {
  if (!audio || !getCtor()) return false;
  return typeof (audio as CapturableAudio).captureStream === 'function';
}

function ensureContext(): AudioContext | null {
  if (ctx && ctx.state !== 'closed') return ctx;
  const Ctor = getCtor();
  if (!Ctor) return null;
  try {
    ctx = new Ctor({ latencyHint: 'playback' });
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024; // 512 bins, plenty for <= 100 bars
    analyser.smoothingTimeConstant = 0.5;
    analyser.minDecibels = -88;
    analyser.maxDecibels = -18;
    return ctx;
  } catch {
    ctx = null;
    analyser = null;
    return null;
  }
}

/**
 * Attach (or re-sync) the analyser to the audio element's current output.
 * Safe to call repeatedly - e.g. on every `playing` event, because the captured
 * audio track can change when the element's `src` changes.
 */
export function connectAnalyser(audio: HTMLAudioElement | null): AnalyserNode | null {
  if (!audio || !supportsLiveAnalysis(audio)) return null;
  const context = ensureContext();
  if (!context || !analyser) return null;

  let stream: MediaStream;
  try {
    stream = (audio as CapturableAudio).captureStream!();
  } catch {
    return null;
  }
  const track = stream.getAudioTracks()[0];
  if (!track) return sourceNode ? analyser : null; // metadata not ready yet

  if (sourceNode && connectedTrackId === track.id && connectedElement === audio) {
    return analyser;
  }

  try {
    sourceNode?.disconnect();
  } catch {
    /* already disconnected */
  }
  try {
    sourceNode = context.createMediaStreamSource(new MediaStream([track]));
    sourceNode.connect(analyser);
    connectedTrackId = track.id;
    connectedElement = audio;
    return analyser;
  } catch {
    sourceNode = null;
    connectedTrackId = '';
    return null;
  }
}

/** Resume the analysis context (needs a user gesture on some browsers). */
export async function resumeAnalyserContext(): Promise<void> {
  if (!ctx || ctx.state === 'closed') return;
  if (ctx.state === 'running') return;
  try {
    await ctx.resume();
  } catch {
    /* blocked until a user gesture - caller retries on next gesture */
  }
}

export function getAnalyserSampleRate(): number {
  return ctx?.sampleRate || 44100;
}

export function isAnalyserRunning(): boolean {
  return !!ctx && ctx.state === 'running';
}
