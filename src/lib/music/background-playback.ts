import type { Song } from "@/lib/music/types";

/**
 * Background playback helpers.
 *
 * Keeps music going when the phone screen turns off or the browser is
 * minimised, and lets the OS lock screen / notification shade / headset
 * buttons control playback. Nothing in here changes how audio is loaded or
 * streamed - it only wires the existing player into the platform media APIs.
 *
 *  - Media Session API  -> lock-screen / notification controls + artwork
 *  - navigator.audioSession (iOS 17+) -> mark the page as "playback" audio
 *  - resume guards      -> if the browser pauses the <audio> element while the
 *                          page is being hidden (screen lock / app switch),
 *                          resume it, but never fight a user-initiated pause
 *  - Wake Lock          -> keeps the device awake while music is playing on
 *                          browsers that expose navigator.wakeLock
 */

export interface MediaControls {
  play: () => void;
  pause: () => void;
  next: () => void;
  prev: () => void;
  seekTo: (time: number) => void;
  seekBy: (delta: number) => void;
  stop: () => void;
}

function hasMediaSession(): boolean {
  return typeof navigator !== "undefined" && "mediaSession" in navigator;
}

function hiResArtwork(url: string): string {
  // YouTube Music / Google thumbnails carry their size as "=w226-h226...".
  if (/googleusercontent\.com|ggpht\.com/.test(url)) {
    return url.replace(/=w\d+-h\d+[^?]*$/, "=w512-h512-l90-rj").replace(/=s\d+[^?]*$/, "=s512");
  }
  // JioSaavn-style image URLs carry their size (e.g. 150x150) in the path.
  return url.replace(/(\d{2,4})x(\d{2,4})/, "500x500");
}

/** iOS 17+: declare this page as playback audio so it keeps going in background. */
export function enableAudioSession(): void {
  try {
    const session = (navigator as unknown as { audioSession?: { type: string; deactivationStrategy?: string } }).audioSession;
    if (session) {
      session.type = "playback";
      // Don't let transient ducking / pause events from other apps kill our
      // session — tell the OS we want to stay alive.
      if ("deactivationStrategy" in session) {
        try {
          session.deactivationStrategy = "manual";
        } catch {
          /* not supported on this Safari build */
        }
      }
    }
  } catch {
    /* unsupported - ignore */
  }
}

/**
 * Register lock-screen / notification / headset action handlers (once).
 * Beyond the basic play/pause/next/prev set, this also wires up
 * `seekbackward`/`seekforward` and `seekto` so the scrubber on the
 * lock-screen / Android notification shade actually seeks the track.
 */
const SESSION_ACTIONS: MediaSessionAction[] = [
  "play",
  "pause",
  "previoustrack",
  "nexttrack",
  "seekbackward",
  "seekforward",
  "seekto",
  "stop",
];

/**
 * (Re)register every action handler. `setActionHandler` *replaces* the previous
 * handler for an action, so this is idempotent: calling it again never creates
 * duplicates. It is called once on mount and again whenever the playback
 * source changes, so Elite Music always owns prev/next in the notification.
 */
export function registerMediaSessionHandlers(getControls: () => MediaControls): void {
  if (!hasMediaSession()) return;
  const ms = navigator.mediaSession;

  const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      /* action not supported on this browser */
    }
  };

  set("play", () => getControls().play());
  set("pause", () => getControls().pause());
  set("previoustrack", () => getControls().prev());
  set("nexttrack", () => getControls().next());
  set("seekbackward", (d) => getControls().seekBy(-(d.seekOffset ?? 10)));
  set("seekforward", (d) => getControls().seekBy(d.seekOffset ?? 10));
  set("seekto", (d) => {
    if (typeof d.seekTime === "number") getControls().seekTo(d.seekTime);
  });
  set("stop", () => getControls().stop());
}

export function setupMediaSession(getControls: () => MediaControls): () => void {
  if (!hasMediaSession()) return () => {};
  registerMediaSessionHandlers(getControls);
  return () => {
    SESSION_ACTIONS.forEach((a) => {
      try {
        navigator.mediaSession.setActionHandler(a, null);
      } catch {
        /* ignore */
      }
    });
  };
}

// ---------------------------------------------------------------------------
// Session anchor
//
// YouTube-sourced songs play inside a cross-origin <iframe>. On Android Chrome
// the notification is driven by whichever frame owns the *playing media*; with
// only the iframe playing, YouTube's own media session wins and the
// notification shows just its play/pause/seek actions - Elite Music's
// next/previous handlers (registered on this page) are ignored.
//
// To keep Elite Music's own session in charge we keep a single, tiny, looping,
// effectively silent clip playing in THIS document while a YouTube track plays.
// It is a hidden element with no listeners and no UI, only used for ownership
// of the Media Session; it never carries music. It is stopped as soon as the
// <audio> element (JioSaavn) is in use again or playback stops.
// ---------------------------------------------------------------------------

let anchorEl: HTMLAudioElement | null = null;

/** ~12s, 8 kHz, 8-bit mono WAV holding a 1-LSB, 20 Hz wave (inaudible). */
function buildAnchorWavUrl(): string {
  const rate = 8000;
  const seconds = 12; // > 5s so the browser treats it as persistent media, not a one-shot sound
  const n = rate * seconds;
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const w = (o: number, str: string) => {
    for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i));
  };
  w(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  w(36, "data");
  v.setUint32(40, n, true);
  const period = rate / 20; // 20 Hz
  for (let i = 0; i < n; i++) v.setUint8(44 + i, i % period < period / 2 ? 129 : 127);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

export function startSessionAnchor(): void {
  if (typeof Audio === "undefined") return;
  try {
    if (!anchorEl) {
      anchorEl = new Audio();
      anchorEl.loop = true;
      anchorEl.preload = "auto";
      anchorEl.src = buildAnchorWavUrl();
      (anchorEl as unknown as { disableRemotePlayback?: boolean }).disableRemotePlayback = true;
    }
    if (anchorEl.paused) anchorEl.play().catch(() => {});
  } catch {
    /* autoplay blocked / unsupported - notification falls back to the iframe's own controls */
  }
}

export function stopSessionAnchor(): void {
  try {
    if (anchorEl && !anchorEl.paused) anchorEl.pause();
  } catch {
    /* ignore */
  }
}

/** Title / artist / album / artwork shown on the lock screen. */
export function setMediaMetadata(song: Song | null): void {
  if (!hasMediaSession()) return;
  try {
    if (!song) {
      navigator.mediaSession.metadata = null;
      return;
    }
    const art = song.image ? hiResArtwork(song.image) : "";
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title || "Unknown",
      artist: song.primary_artists || song.singers || song.subtitle || "",
      album: song.album || "Elite Music",
      artwork: art
        ? [
            { src: art, sizes: "96x96", type: "image/jpeg" },
            { src: art, sizes: "128x128", type: "image/jpeg" },
            { src: art, sizes: "192x192", type: "image/jpeg" },
            { src: art, sizes: "256x256", type: "image/jpeg" },
            { src: art, sizes: "384x384", type: "image/jpeg" },
            { src: art, sizes: "512x512", type: "image/jpeg" },
          ]
        : [],
    });
  } catch {
    /* ignore */
  }
}

export function setMediaPlaybackState(playing: boolean): void {
  if (!hasMediaSession()) return;
  try {
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  } catch {
    /* ignore */
  }
}

export function setMediaPosition(position: number, duration: number): void {
  if (!hasMediaSession()) return;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.max(0, Math.min(position, duration)),
      playbackRate: 1,
    });
  } catch {
    /* ignore */
  }
}

/**
 * Some mobile browsers pause an <audio> element the instant the page goes
 * hidden (screen off / app switch). If the user did NOT ask to pause, resume.
 *
 * This guard keeps trying to resume for a much longer window than just the
 * "hide moment": mobile browsers (especially iOS Safari, Chrome on Android)
 * can fire `pause` events many seconds later as the OS reclaims audio focus,
 * when notifications arrive, when a phone call ends, etc. As long as the
 * listener still wants audio (see `isWanted`) we aggressively re-trigger
 * `resume()`. To avoid fighting a genuine user pause or an infinite loop
 * we cap attempts and rate-limit them.
 *
 * `resume` is the player's own resume function — it must work even when the
 * page is hidden (so it must NOT short-circuit on `document.hidden` for the
 * secondary/iframe engine — see resumePlayback in player-context.tsx).
 */
export function installBackgroundGuards(
  audio: HTMLAudioElement,
  opts: { isWanted: () => boolean; resume: () => void },
): () => void {
  if (typeof document === "undefined") return () => {};

  let hiddenAt = 0;
  let lastUserPauseAt = 0;
  let lastResumeAt = 0;
  let resumeAttempts = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  /** Mark when the listener actually asked to pause so we don't fight them. */
  const markUserPause = () => {
    lastUserPauseAt = Date.now();
  };

  const withinHideWindow = () => {
    if (!document.hidden) return false;
    // Stay in "guard" mode for up to 60s after hide. Most mobile browsers
    // that throttle / pause background tabs do so within this window.
    return Date.now() - hiddenAt < 60_000;
  };

  const tryResume = () => {
    if (!opts.isWanted()) return;
    // If the user just paused within the last 1.5s, honour it.
    if (Date.now() - lastUserPauseAt < 1500) return;
    if (!audio.paused || audio.ended || !audio.src) return;
    const now = Date.now();
    // Rate-limit: at least 250ms between attempts.
    if (now - lastResumeAt < 250) return;
    lastResumeAt = now;
    // Hard cap so we can't loop forever if audio refuses to play.
    resumeAttempts += 1;
    if (resumeAttempts > 30) return;
    opts.resume();
  };

  const schedule = (ms: number) => {
    const id = setTimeout(() => {
      timers.delete(id);
      if (withinHideWindow()) tryResume();
    }, ms);
    timers.add(id);
  };

  const onVisibility = () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      // Reset attempt counter on a fresh hide so we get a full retry budget.
      resumeAttempts = 0;
      // Stagger the resume retries: short, medium, long, plus a long tail
      // for browsers that pause audio seconds after the page hides.
      [100, 400, 1000, 2500, 5000, 10000, 20000, 35000, 55000].forEach(schedule);
    } else {
      // Page visible again — if audio was paused while hidden but the user
      // still wants it, give it one more nudge to recover gracefully.
      hiddenAt = 0;
      schedule(80);
    }
  };

  const onPause = () => {
    // Only treat as a "background pause" we should fight if the page is
    // currently hidden. While visible, a pause is the user's intent.
    if (document.hidden) {
      if (withinHideWindow()) schedule(120);
    }
  };

  const onPlay = () => {
    // Audio successfully (re)started — reset the attempt counter.
    resumeAttempts = 0;
  };

  // If the page is hidden via the Page Visibility API on a phone screen-off
  // event, the `freeze`/`resume` lifecycle events fire on some browsers.
  // Listen for them too as a backup to visibilitychange.
  const onFreeze = () => {
    hiddenAt = Date.now();
    resumeAttempts = 0;
  };
  const onResume = () => {
    schedule(80);
  };

  document.addEventListener("visibilitychange", onVisibility);
  document.addEventListener("freeze", onFreeze);
  document.addEventListener("resume", onResume);
  audio.addEventListener("pause", onPause);
  audio.addEventListener("play", onPlay);

  // Expose a way for the player to tell us "the user actually pressed pause"
  // so we don't keep trying to resume for the next 1.5s.
  (audio as unknown as { __elitemusic_markUserPause?: () => void }).__elitemusic_markUserPause = markUserPause;

  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("freeze", onFreeze);
    document.removeEventListener("resume", onResume);
    audio.removeEventListener("pause", onPause);
    audio.removeEventListener("play", onPlay);
    timers.forEach(clearTimeout);
    timers.clear();
    delete (audio as unknown as { __elitemusic_markUserPause?: () => void }).__elitemusic_markUserPause;
  };
}

// ---------------------------------------------------------------------------
// Wake Lock — keeps the device CPU / audio subsystem awake while music is
// playing. Re-acquired automatically when the tab becomes visible again.
// Best-effort: silently no-ops on browsers without navigator.wakeLock.
// ---------------------------------------------------------------------------

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: string, listener: () => void) => void;
}

interface WakeLockNavigatorLike {
  wakeLock?: {
    request: (type: "screen") => Promise<WakeLockSentinelLike>;
  };
}

let activeWakeLock: WakeLockSentinelLike | null = null;
let wakeLockWanted = false;

async function acquireWakeLock(): Promise<void> {
  if (typeof navigator === "undefined") return;
  const nav = navigator as unknown as WakeLockNavigatorLike;
  if (!nav.wakeLock?.request) return;
  if (activeWakeLock && !activeWakeLock.released) return;
  try {
    activeWakeLock = await nav.wakeLock.request("screen");
    activeWakeLock.addEventListener("release", () => {
      // The OS released it (e.g. screen was turned off). Re-acquire as long
      // as the player still wants it.
      if (wakeLockWanted && !document.hidden) acquireWakeLock();
    });
  } catch {
    /* user denied or unsupported — ignore */
  }
}

export function requestWakeLock(): void {
  wakeLockWanted = true;
  acquireWakeLock();
}

export function releaseWakeLock(): void {
  wakeLockWanted = false;
  if (activeWakeLock && !activeWakeLock.released) {
    activeWakeLock.release().catch(() => {});
  }
  activeWakeLock = null;
}

/** Re-acquire the wake lock whenever the tab becomes visible again. */
export function installWakeLockVisibilityHandler(): () => void {
  if (typeof document === "undefined") return () => {};
  const onVisible = () => {
    if (!document.hidden && wakeLockWanted) acquireWakeLock();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => document.removeEventListener("visibilitychange", onVisible);
}
