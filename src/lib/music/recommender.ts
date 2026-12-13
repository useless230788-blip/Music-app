import type { Song } from "@/lib/music/types";
import { detectSongGenre, fetchGenreAutoPlaylist } from "@/lib/music/genre-detector";

/**
 * Elite Music recommendation engine.
 *
 * Hybrid approach, built on top of the APIs the app already has
 * (/api/recommendations/:id and /api/search):
 *
 *  1. CONTENT / TASTE PROFILE  - persistent, time-decayed affinity for artists,
 *     genres, languages and eras, learned from plays, completions, skips,
 *     replays and likes.
 *  2. ITEM-SIMILARITY          - the existing "similar songs" endpoint for the
 *     current song and for songs the listener keeps coming back to, plus
 *     same-artist / same-genre / same-language / same-era similarity.
 *  3. SESSION CONTEXT          - what was heard (and skipped) in the last few
 *     tracks steers the very next picks.
 *  4. DYNAMIC SCORING          - every candidate gets a blended score.
 *  5. DIVERSITY                - greedy re-ranking that stops one artist or
 *     album from taking over.
 *  6. EXPLORATION              - an adaptive share of every batch is
 *     deliberately unfamiliar; the exploration rate adapts to how often the
 *     listener actually enjoys those picks.
 *
 * Everything is stored in localStorage (`elitemusic_taste_v1`) and improves
 * with every listen. No existing logic or API is modified.
 */

// ---------------------------------------------------------------- types ----

type Source = "reco" | "artist" | "genre" | "language" | "explore" | "fallback";

interface Candidate {
  song: Song;
  sources: Source[];
}

interface SongStat {
  plays: number;
  completes: number;
  skips: number;
  replays: number;
  liked: boolean;
  lastPlayed: number;
}

interface TasteProfile {
  v: 1;
  artists: Record<string, number>;
  artistNames: Record<string, string>;
  genres: Record<string, number>;
  genreInfo: Record<string, { name: string; keywords: string }>;
  languages: Record<string, number>;
  eras: Record<string, number>;
  songs: Record<string, SongStat>;
  exploreIds: Record<string, number>;
  explore: { tried: number; hits: number };
  events: number;
  seeded: boolean;
  updatedAt: number;
}

interface SessionEntry {
  id: string;
  artists: string[];
  genre: string;
  lang: string;
  /** null while playing, otherwise fraction of the track that was heard */
  ratio: number | null;
  at: number;
}

export interface FeedSection {
  id: string;
  title: string;
  subtitle: string;
  kind: "picks" | "artist" | "language" | "genre" | "discover" | "repeat";
  songs: Song[];
}

// ------------------------------------------------------------ constants ----

// LEGACY / UNUSED module: nothing imports it (the live engine is embeat-recommender.ts).
// Its keys were renamed so that, if it is ever imported by mistake, it can no
// longer read or overwrite the live taste profile stored under "elitemusic_taste_v1".
const STORAGE_KEY = "elitemusic_taste_legacy_unused_v1";
const SESSION_KEY = "elitemusic_session_legacy_unused_v1";
const HALF_LIFE_DAYS = 45;
const MAX_SONG_STATS = 600;
const SESSION_GAP_MS = 30 * 60 * 1000;
const SESSION_MAX = 12;

const SIGNAL = {
  playStart: 0.15,
  complete: 1.0,
  partial: 0.25,
  replay: 1.5,
  like: 3.0,
  unlike: -2.5,
  skipEarly: -1.2,
  skipMid: -0.4,
  seedLike: 2.5,
  seedHistory: 0.5,
} as const;

// Used to pick *unfamiliar* territory for exploration.
const EXPLORE_QUERIES: { key: string; q: string }[] = [
  { key: "punjabi", q: "punjabi top hits latest" },
  { key: "hiphop", q: "desi hip hop rap hits" },
  { key: "sufi", q: "sufi soul peaceful hits" },
  { key: "lofi", q: "lofi chill hindi acoustic" },
  { key: "edm", q: "dance edm party hits remix" },
  { key: "south", q: "tamil telugu top trending songs" },
  { key: "global_pop", q: "english global billboard pop hits" },
  { key: "retro", q: "90s 2000s evergreen classic hindi songs" },
  { key: "bollywood_romance", q: "bollywood romantic melodious hits" },
  { key: "indie", q: "indie independent new music" },
  { key: "newrel", q: "new releases this week" },
];

const LANGUAGE_PRIORITY = ["hindi", "english", "punjabi", "tamil", "telugu"];

// -------------------------------------------------------------- storage ----

const isBrowser = typeof window !== "undefined";

function emptyProfile(): TasteProfile {
  return {
    v: 1,
    artists: {},
    artistNames: {},
    genres: {},
    genreInfo: {},
    languages: {},
    eras: {},
    songs: {},
    exploreIds: {},
    explore: { tried: 0, hits: 0 },
    events: 0,
    seeded: false,
    updatedAt: Date.now(),
  };
}

let profile: TasteProfile | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let listenersInstalled = false;

function decayMap(map: Record<string, number>, factor: number) {
  for (const k of Object.keys(map)) {
    map[k] *= factor;
    if (Math.abs(map[k]) < 0.05) delete map[k];
  }
}

function getProfile(): TasteProfile {
  if (profile) return profile;
  let p = emptyProfile();
  if (isBrowser) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TasteProfile;
        if (parsed && parsed.v === 1) {
          p = { ...emptyProfile(), ...parsed };
          // Time decay: taste drifts, recent listening matters more.
          const days = Math.max(0, (Date.now() - (p.updatedAt || Date.now())) / 86_400_000);
          if (days > 0.01) {
            const factor = Math.pow(0.5, days / HALF_LIFE_DAYS);
            decayMap(p.artists, factor);
            decayMap(p.genres, factor);
            decayMap(p.languages, factor);
            decayMap(p.eras, factor);
          }
        }
      }
    } catch {
      /* corrupted storage - start fresh */
    }
    if (!listenersInstalled) {
      listenersInstalled = true;
      const flush = () => saveNow();
      window.addEventListener("pagehide", flush);
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) flush();
      });
    }
  }
  profile = p;
  return p;
}

function saveNow() {
  if (!isBrowser || !profile) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    profile.updatedAt = Date.now();
    // keep the per-song table bounded
    const ids = Object.keys(profile.songs);
    if (ids.length > MAX_SONG_STATS) {
      ids
        .sort((a, b) => profile!.songs[a].lastPlayed - profile!.songs[b].lastPlayed)
        .slice(0, ids.length - MAX_SONG_STATS)
        .forEach((id) => {
          delete profile!.songs[id];
          delete profile!.exploreIds[id];
        });
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    /* quota / private mode - ignore */
  }
}

function scheduleSave() {
  if (!isBrowser) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 500);
}

// ------------------------------------------------------------- features ----

function normKey(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

function splitArtists(song: Song): { keys: string[]; names: string[] } {
  let raw = song.primary_artists || song.singers || song.music_directors || "";
  if (!raw && song.subtitle) raw = song.subtitle.split(" - ")[0];
  const names = raw
    .split(/,|&|\band\b|\bfeat\.?\b|\bft\.?\b/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 1)
    .slice(0, 4);
  return { keys: names.map(normKey), names };
}

function songYear(song: Song): number {
  const y = Number(song.year) || Number((song.release_date || "").slice(0, 4));
  return y > 1900 && y < 2100 ? y : 0;
}

function eraKey(song: Song): string {
  const y = songYear(song);
  return y ? String(Math.floor(y / 10) * 10) : "";
}

interface Features {
  artists: string[];
  names: string[];
  genre: string;
  genreName: string;
  genreKeywords: string;
  lang: string;
  era: string;
  year: number;
}

function featuresOf(song: Song): Features {
  const a = splitArtists(song);
  const g = detectSongGenre(song);
  return {
    artists: a.keys,
    names: a.names,
    genre: g.genreKey,
    genreName: g.name,
    genreKeywords: g.keywords,
    lang: normKey(song.language || ""),
    era: eraKey(song),
    year: songYear(song),
  };
}

function statOf(p: TasteProfile, id: string): SongStat {
  let s = p.songs[id];
  if (!s) {
    s = { plays: 0, completes: 0, skips: 0, replays: 0, liked: false, lastPlayed: 0 };
    p.songs[id] = s;
  }
  return s;
}

const clampW = (n: number) => Math.max(-30, Math.min(60, n));

function applySignal(p: TasteProfile, song: Song, weight: number) {
  const f = featuresOf(song);
  f.artists.forEach((k, i) => {
    p.artists[k] = clampW((p.artists[k] || 0) + weight * (i === 0 ? 1 : 0.6));
    p.artistNames[k] = f.names[i];
  });
  if (f.genre) {
    p.genres[f.genre] = clampW((p.genres[f.genre] || 0) + weight);
    if (f.genre !== "smart_mix" && f.genre !== "trending") {
      p.genreInfo[f.genre] = { name: f.genreName, keywords: f.genreKeywords };
    }
  }
  if (f.lang) p.languages[f.lang] = clampW((p.languages[f.lang] || 0) + weight * 0.8);
  if (f.era) p.eras[f.era] = clampW((p.eras[f.era] || 0) + weight * 0.4);
}

// -------------------------------------------------------------- session ----

let session: SessionEntry[] | null = null;

function getSession(): SessionEntry[] {
  if (session) return session;
  session = [];
  if (isBrowser) {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) session = JSON.parse(raw) as SessionEntry[];
    } catch {
      session = [];
    }
  }
  return session;
}

function persistSession() {
  if (!isBrowser || !session) return;
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* ignore */
  }
}

function pushSession(song: Song) {
  const s = getSession();
  const now = Date.now();
  if (s.length && now - s[0].at > SESSION_GAP_MS) s.length = 0; // new listening session
  const f = featuresOf(song);
  s.unshift({ id: song.id, artists: f.artists, genre: f.genre, lang: f.lang, ratio: null, at: now });
  if (s.length > SESSION_MAX) s.length = SESSION_MAX;
  persistSession();
}

function setSessionRatio(id: string, ratio: number) {
  const s = getSession();
  const e = s.find((x) => x.id === id);
  if (e) {
    e.ratio = ratio;
    persistSession();
  }
}

// --------------------------------------------------------------- events ----

/** Called when a track starts playing. */
export function recordPlayStart(song: Song): void {
  if (!song?.id) return;
  const p = getProfile();
  const st = statOf(p, song.id);
  st.plays += 1;
  st.lastPlayed = Date.now();
  applySignal(p, song, SIGNAL.playStart);
  p.events += 1;
  if (p.exploreIds[song.id]) p.explore.tried += 1;
  pushSession(song);
  scheduleSave();
}

/** Called when a track plays to its natural end. */
export function recordComplete(song: Song): void {
  if (!song?.id) return;
  const p = getProfile();
  const st = statOf(p, song.id);
  st.completes += 1;
  applySignal(p, song, SIGNAL.complete);
  if (p.exploreIds[song.id]) p.explore.hits += 1;
  setSessionRatio(song.id, 1);
  scheduleSave();
}

/**
 * Called when the listener leaves a track early.
 * `kind`: "next" = pressed next, "switch" = picked something else,
 * "back" = went to previous track (neutral, not a negative signal).
 */
export function recordSkip(
  song: Song,
  listenedSec: number,
  durationSec: number,
  kind: "next" | "switch" | "back" = "next",
): void {
  if (!song?.id) return;
  const p = getProfile();
  const dur = durationSec > 0 ? durationSec : Number(song.duration) || 0;
  const ratio = dur > 0 ? Math.min(1, listenedSec / dur) : 0;
  setSessionRatio(song.id, ratio);

  if (kind === "back") {
    scheduleSave();
    return;
  }
  if (ratio >= 0.85) {
    recordComplete(song);
    return;
  }
  const st = statOf(p, song.id);
  const scale = kind === "next" ? 1 : 0.6;
  if (ratio >= 0.6) {
    applySignal(p, song, SIGNAL.partial);
  } else if (listenedSec < 15 || ratio < 0.25) {
    st.skips += 1;
    applySignal(p, song, SIGNAL.skipEarly * scale);
  } else {
    applySignal(p, song, SIGNAL.skipMid * scale);
  }
  scheduleSave();
}

/** Called when a track is deliberately played again (repeat-one, tapped twice). */
export function recordReplay(song: Song): void {
  if (!song?.id) return;
  const p = getProfile();
  statOf(p, song.id).replays += 1;
  applySignal(p, song, SIGNAL.replay);
  scheduleSave();
}

/** Called when a song is liked / unliked. */
export function recordLike(song: Song, liked: boolean): void {
  if (!song?.id) return;
  const p = getProfile();
  statOf(p, song.id).liked = liked;
  applySignal(p, song, liked ? SIGNAL.like : SIGNAL.unlike);
  if (liked && p.exploreIds[song.id]) p.explore.hits += 1;
  p.events += 1;
  scheduleSave();
}

/** One-time: bootstrap the profile from likes/history that already exist. */
export function seedFromLibrary(liked: Song[], history: Song[]): void {
  const p = getProfile();
  if (p.seeded) return;
  if (!liked.length && !history.length) return;
  liked.forEach((s) => {
    if (!s?.id) return;
    statOf(p, s.id).liked = true;
    applySignal(p, s, SIGNAL.seedLike);
  });
  history.forEach((s) => {
    if (!s?.id) return;
    const st = statOf(p, s.id);
    st.plays = Math.max(st.plays, 1);
    applySignal(p, s, SIGNAL.seedHistory);
  });
  p.events += liked.length + history.length;
  p.seeded = true;
  saveNow();
}

export function hasTasteData(): boolean {
  const p = getProfile();
  return p.events >= 3;
}

// -------------------------------------------------------------- scoring ----

const aff = (map: Record<string, number>, key: string, scale: number) =>
  key ? Math.tanh((map[key] || 0) / scale) : 0;

function artistAffinity(p: TasteProfile, f: Features): number {
  let best = 0;
  let worst = 0;
  for (const k of f.artists) {
    const v = aff(p.artists, k, 6);
    if (v > best) best = v;
    if (v < worst) worst = v;
  }
  return best > 0 ? best : worst;
}

function explorationRate(p: TasteProfile): number {
  // Start curious, settle as taste is learned, and lean on how often the
  // listener actually enjoys exploratory picks.
  const base = Math.max(0.12, 0.3 - p.events / 600);
  const hitRate = (p.explore.hits + 1) / (p.explore.tried + 4);
  return Math.max(0.1, Math.min(0.35, base + (hitRate - 0.25) * 0.3));
}

function sessionScore(f: Features): number {
  const s = getSession();
  let total = 0;
  s.forEach((e, i) => {
    const decay = Math.pow(0.8, i);
    const signal = e.ratio === null ? 0.3 : e.ratio >= 0.6 ? 1 : e.ratio < 0.25 ? -1 : 0.2;
    let match = 0;
    if (f.artists.some((a) => e.artists.includes(a))) match += 0.5;
    if (f.genre && f.genre === e.genre) match += 0.3;
    if (f.lang && f.lang === e.lang) match += 0.2;
    total += signal * decay * match;
  });
  return Math.max(-1.2, Math.min(1.2, total));
}

interface ScoreCtx {
  seed: Song | null;
  seedF: Features | null;
  now: number;
}

function scoreCandidate(p: TasteProfile, c: Candidate, ctx: ScoreCtx): number {
  const song = c.song;
  const f = featuresOf(song);
  const st = p.songs[song.id];

  // taste affinity
  let score = 1.3 * artistAffinity(p, f);
  score += 0.8 * aff(p.genres, f.genre, 10);
  score += 0.6 * aff(p.languages, f.lang, 10);
  score += 0.25 * aff(p.eras, f.era, 8);

  // similarity to what is playing right now
  if (ctx.seedF) {
    const s = ctx.seedF;
    if (f.artists.some((a) => s.artists.includes(a))) score += 0.6;
    if (f.genre && f.genre === s.genre) score += 0.3;
    if (f.lang && f.lang === s.lang) score += 0.2;
    if (f.year && s.year) score += 0.15 * Math.max(0, 1 - Math.abs(f.year - s.year) / 20);
  }

  // current listening session
  score += 0.9 * sessionScore(f);

  // per-song history
  if (st) {
    if (st.liked) score += 0.5;
    score -= 0.7 * Math.min(st.skips, 3);
    score += 0.15 * Math.min(st.completes, 4);
    score += 0.2 * Math.min(st.replays, 3);
    const age = ctx.now - st.lastPlayed;
    if (st.lastPlayed) {
      if (age < 2 * 3_600_000) score -= 1.5;
      else if (age < 24 * 3_600_000) score -= 0.6;
    }
    if (st.skips >= 3 && st.completes === 0) score -= 1.5;
  } else {
    score += 0.25; // never heard it
  }

  // popularity (soft prior)
  const pc = Number(song.play_count) || 0;
  score += Math.min(0.4, Math.log10(pc + 1) / 18);

  // where it came from
  if (c.sources.includes("reco")) score += 0.5;
  if (c.sources.includes("artist")) score += 0.3;
  if (c.sources.includes("genre")) score += 0.2;
  if (c.sources.includes("language")) score += 0.15;
  if (c.sources.length > 1) score += 0.1 * (c.sources.length - 1);

  // a touch of noise so feeds do not look identical on every refresh
  score += Math.random() * 0.12;
  return score;
}

// ------------------------------------------------------------ selection ----

interface Scored {
  c: Candidate;
  f: Features;
  score: number;
}

function diversePick(pool: Scored[], target: number, lastArtists: string[]): Scored[] {
  const out: Scored[] = [];
  const remaining = [...pool];
  const artistCount = new Map<string, number>();
  const albumCount = new Map<string, number>();
  const cap = Math.max(2, Math.ceil(target * 0.3));
  let prev1 = lastArtists;
  let prev2: string[] = [];

  while (out.length < target && remaining.length) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const r = remaining[i];
      let pen = 0;
      // Strong (near-hard) rules: no back-to-back artist, and no artist may
      // take more than `cap` slots. They only give way if nothing else is left.
      if (r.f.artists.some((a) => prev1.includes(a))) pen += 50;
      if (r.f.artists.some((a) => prev2.includes(a))) pen += 0.5;
      for (const a of r.f.artists) {
        const n = artistCount.get(a) || 0;
        if (n >= cap) pen += 100 * (n - cap + 1);
      }
      const alb = r.c.song.album_id || r.c.song.album;
      if (alb && (albumCount.get(alb) || 0) >= 2) pen += 0.3;
      const val = r.score - pen;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    out.push(picked);
    picked.f.artists.forEach((a) => artistCount.set(a, (artistCount.get(a) || 0) + 1));
    const alb = picked.c.song.album_id || picked.c.song.album;
    if (alb) albumCount.set(alb, (albumCount.get(alb) || 0) + 1);
    prev2 = prev1;
    prev1 = picked.f.artists;
  }
  return out;
}

function isUnfamiliar(p: TasteProfile, s: Scored): boolean {
  if (p.songs[s.c.song.id]?.plays) return false;
  if (s.c.sources.includes("explore")) return true;
  return artistAffinity(p, s.f) <= 0.05 && aff(p.genres, s.f.genre, 10) <= 0.2;
}

function selectSongs(
  cands: Candidate[],
  seed: Song | null,
  excludeIds: Set<string>,
  n: number,
  opts: { exploreOnly?: boolean; noExplore?: boolean } = {},
): Song[] {
  const p = getProfile();
  const ctx: ScoreCtx = { seed, seedF: seed ? featuresOf(seed) : null, now: Date.now() };

  let scored: Scored[] = cands
    .filter((c) => c.song?.id && !excludeIds.has(c.song.id) && c.song.id !== seed?.id)
    .map((c) => ({ c, f: featuresOf(c.song), score: scoreCandidate(p, c, ctx) }));

  // drop clearly disliked artists unless that leaves nothing
  const filtered = scored.filter((s) => artistAffinity(p, s.f) > -0.6);
  if (filtered.length >= Math.min(n, 4)) scored = filtered;

  const seedArtists = ctx.seedF?.artists ?? [];

  if (opts.exploreOnly) {
    const pool = scored
      .filter((s) => isUnfamiliar(p, s))
      .map((s) => ({ ...s, score: s.score - 0.8 * artistAffinity(p, s.f) }))
      .sort((a, b) => b.score - a.score);
    const picked = diversePick(pool, n, []);
    picked.forEach((s) => markExplore(p, s.c.song.id));
    scheduleSave();
    return picked.map((s) => s.c.song);
  }

  let exploreCount = 0;
  if (!opts.noExplore && n >= 4) exploreCount = Math.max(1, Math.round(n * explorationRate(p)));

  // exploration picks: unfamiliar, but still decent quality
  const explorePool = scored
    .filter((s) => isUnfamiliar(p, s))
    .map((s) => ({
      ...s,
      score:
        0.4 * Math.min(0.4, Math.log10((Number(s.c.song.play_count) || 0) + 1) / 18) * 5 +
        0.4 * sessionScore(s.f) +
        Math.random() * 0.8,
    }))
    .sort((a, b) => b.score - a.score);
  const explorePicks = diversePick(explorePool, exploreCount, seedArtists);
  const exploreIdsSet = new Set(explorePicks.map((s) => s.c.song.id));

  const mainPool = scored
    .filter((s) => !exploreIdsSet.has(s.c.song.id))
    .sort((a, b) => b.score - a.score);
  const mainPicks = diversePick(mainPool, n - explorePicks.length, seedArtists);

  // interleave exploration picks evenly through the batch
  const result: Scored[] = [...mainPicks];
  if (explorePicks.length) {
    const gap = Math.max(2, Math.floor(n / (explorePicks.length + 1)));
    explorePicks.forEach((e, i) => {
      const pos = Math.min(result.length, 1 + gap * (i + 1) - 1);
      result.splice(pos, 0, e);
      markExplore(p, e.c.song.id);
    });
    scheduleSave();
  }
  return separateAdjacent(result.slice(0, n), seedArtists).map((s) => s.c.song);
}

/** Final pass: make sure the same artist never plays back-to-back. */
function separateAdjacent(list: Scored[], seedArtists: string[]): Scored[] {
  const out = [...list];
  const clashes = () => {
    let n = 0;
    for (let i = 0; i < out.length; i++) {
      const prev = i === 0 ? seedArtists : out[i - 1].f.artists;
      if (out[i].f.artists.some((x) => prev.includes(x))) n++;
    }
    return n;
  };
  let current = clashes();
  // tiny lists (<= ~12), so trying every swap is cheap
  for (let pass = 0; pass < 20 && current > 0; pass++) {
    let improved = false;
    for (let i = 0; i < out.length && !improved; i++) {
      for (let j = i + 1; j < out.length && !improved; j++) {
        [out[i], out[j]] = [out[j], out[i]];
        const c = clashes();
        if (c < current) {
          current = c;
          improved = true;
        } else {
          [out[i], out[j]] = [out[j], out[i]];
        }
      }
    }
    if (!improved) break;
  }
  return out;
}

function markExplore(p: TasteProfile, id: string) {
  p.exploreIds[id] = 1;
}

// ------------------------------------------------------------ candidates ----

const fetchCache = new Map<string, { at: number; songs: Song[] }>();
const CACHE_TTL = 5 * 60 * 1000;

async function cachedJson(url: string, timeoutMs = 7000): Promise<Song[]> {
  const hit = fetchCache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.songs;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const list = data?.results || data?.songs || [];
    const songs: Song[] = Array.isArray(list)
      ? list.filter(
          (x: Song) => x && x.id && x.title && (!x.type || x.type === "song"),
        )
      : [];
    fetchCache.set(url, { at: Date.now(), songs });
    return songs;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const recoUrl = (id: string) => `/api/recommendations/${encodeURIComponent(id)}`;
const searchUrl = (q: string, limit = 20) =>
  `/api/search?type=songs&limit=${limit}&q=${encodeURIComponent(q)}`;

function topKeys(map: Record<string, number>, n: number, min = 0.5): string[] {
  return Object.entries(map)
    .filter(([, v]) => v >= min)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
}

function addCandidates(into: Map<string, Candidate>, songs: Song[], source: Source) {
  for (const song of songs) {
    const ex = into.get(song.id);
    if (ex) {
      if (!ex.sources.includes(source)) ex.sources.push(source);
    } else {
      into.set(song.id, { song, sources: [source] });
    }
  }
}

function pickRandom<T>(arr: T[], n: number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

async function gatherCandidates(seed: Song | null, excludeIds: string[]): Promise<Candidate[]> {
  const p = getProfile();
  const pool = new Map<string, Candidate>();
  const tasks: Promise<void>[] = [];
  const run = (url: string, source: Source) =>
    tasks.push(cachedJson(url).then((songs) => addCandidates(pool, songs, source)));

  const isAltId = (id: string) => String(id).startsWith("alt_");

  // 1. item-similarity: similar songs to the current track ...
  if (seed && !seed.altId && !isAltId(seed.id)) run(recoUrl(seed.id), "reco");

  // ... and to a song the listener keeps coming back to
  const favSongs = Object.entries(p.songs)
    .filter(([id, s]) => !isAltId(id) && (s.liked || s.replays > 0 || s.completes >= 2))
    .map(([id]) => id)
    .filter((id) => id !== seed?.id);
  pickRandom(favSongs, 1).forEach((id) => run(recoUrl(id), "reco"));

  // 2. favourite artists
  topKeys(p.artists, 6)
    .slice(0, 6)
    .filter((k) => p.artistNames[k])
    .sort(() => Math.random() - 0.5)
    .slice(0, 2)
    .forEach((k) => run(searchUrl(`${p.artistNames[k]} songs`), "artist"));

  // the artist currently playing is always relevant
  if (seed) {
    const sf = featuresOf(seed);
    if (sf.names[0]) run(searchUrl(`${sf.names[0]} songs`), "artist");
  }

  // 3. favourite genres
  topKeys(p.genres, 3, 1)
    .filter((g) => p.genreInfo[g])
    .slice(0, 2)
    .forEach((g) => run(searchUrl(p.genreInfo[g].keywords, 25), "genre"));

  // 4. favourite language
  const topLang = topKeys(p.languages, 1, 1)[0];
  if (topLang) run(searchUrl(`${topLang} new songs`), "language");

  // 5. exploration: a couple of genres the listener has not spent time in
  const unexplored = EXPLORE_QUERIES.filter((e) => (p.genres[e.key] || 0) < 2);
  pickRandom(unexplored.length ? unexplored : EXPLORE_QUERIES, 2).forEach((e) =>
    run(searchUrl(e.q), "explore"),
  );
  // a language adjacent to the ones they already like
  const knownLangs = new Set(Object.keys(p.languages).filter((l) => (p.languages[l] || 0) > 1));
  const newLang = pickRandom(
    LANGUAGE_PRIORITY.filter((l) => !knownLangs.has(l)),
    1,
  )[0];
  if (newLang) run(searchUrl(`${newLang} top songs`), "explore");

  await Promise.allSettled(tasks);

  // 6. thin results (cold start / offline-ish): reuse the existing genre mix
  if (seed && pool.size < 20) {
    try {
      const fallback = await fetchGenreAutoPlaylist(seed, excludeIds);
      addCandidates(pool, fallback, "fallback");
    } catch {
      /* ignore */
    }
  }

  return [...pool.values()];
}

// ---------------------------------------------------------------- public ----

/**
 * Personalised autoplay: the next `n` songs to play after `seed`.
 * Returns [] when nothing useful could be found (caller falls back to the
 * app's existing autoplay logic).
 */
export async function getAutoplaySongs(
  seed: Song | null,
  excludeIds: string[] = [],
  n = 10,
): Promise<Song[]> {
  try {
    const cands = await gatherCandidates(seed, excludeIds);
    return selectSongs(cands, seed, new Set(excludeIds), n);
  } catch (err) {
    console.warn("Smart autoplay failed:", err);
    return [];
  }
}

/** Re-rank an existing list of songs (e.g. the genre mix) by personal taste. */
export function rankSongsForUser(songs: Song[], seed: Song | null): Song[] {
  if (!songs.length) return songs;
  try {
    const cands: Candidate[] = songs.map((song) => ({ song, sources: ["genre"] }));
    const ranked = selectSongs(cands, seed, new Set(), songs.length, { noExplore: true });
    // keep anything the selector dropped (e.g. seed id) at the end
    const ids = new Set(ranked.map((s) => s.id));
    return [...ranked, ...songs.filter((s) => !ids.has(s.id))];
  } catch {
    return songs;
  }
}

function titleCase(s: string) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Personalised home-feed sections. Returns [] for brand-new listeners. */
export async function buildHomeFeed(liked: Song[], history: Song[]): Promise<FeedSection[]> {
  seedFromLibrary(liked, history);
  const p = getProfile();
  if (p.events < 3 && !liked.length && !history.length) return [];

  const seed = history[0] || liked[0] || null;
  const cands = await gatherCandidates(seed, []);
  if (cands.length < 6) return [];

  const sections: FeedSection[] = [];
  const used = new Set<string>();
  const take = (songs: Song[]) => songs.forEach((s) => used.add(s.id));
  const MIN = 4;

  // Made for You: the full hybrid blend (with exploration)
  const picks = selectSongs(cands, null, used, 12);
  if (picks.length >= MIN) {
    take(picks);
    sections.push({
      id: "made-for-you",
      kind: "picks",
      title: "Made for You",
      subtitle: "Picked from what you play, like and replay",
      songs: picks,
    });
  }

  // Because you listen to <artist>
  const topArtist = topKeys(p.artists, 1, 1)[0];
  if (topArtist && p.artistNames[topArtist]) {
    const pool = cands.filter((c) => featuresOf(c.song).artists.includes(topArtist));
    const songs = selectSongs(pool, null, used, 8, { noExplore: true });
    if (songs.length >= MIN) {
      take(songs);
      sections.push({
        id: "because-artist",
        kind: "artist",
        title: `More from ${p.artistNames[topArtist]}`,
        subtitle: "Because you keep coming back",
        songs,
      });
    }
  }

  // Top genre mix
  const topGenre = topKeys(p.genres, 1, 1.5)[0];
  if (topGenre && p.genreInfo[topGenre]) {
    const pool = cands.filter((c) => featuresOf(c.song).genre === topGenre);
    const songs = selectSongs(pool, null, used, 8, { noExplore: true });
    if (songs.length >= MIN) {
      take(songs);
      sections.push({
        id: "genre-mix",
        kind: "genre",
        title: `Your ${p.genreInfo[topGenre].name.replace(/ Radio$/, "")} Mix`,
        subtitle: "Tuned to your favourite sound",
        songs,
      });
    }
  }

  // Top language mix
  const topLang = topKeys(p.languages, 1, 1.5)[0];
  if (topLang) {
    const pool = cands.filter((c) => featuresOf(c.song).lang === topLang);
    const songs = selectSongs(pool, null, used, 8, { noExplore: true });
    if (songs.length >= MIN) {
      take(songs);
      sections.push({
        id: "language-mix",
        kind: "language",
        title: `${titleCase(topLang)} for You`,
        subtitle: `Fresh ${titleCase(topLang)} tracks you may like`,
        songs,
      });
    }
  }

  // On repeat: your most replayed songs (from songs the app already stores)
  const library = new Map<string, Song>();
  [...history, ...liked].forEach((s) => s?.id && library.set(s.id, s));
  const repeat = [...library.values()]
    .map((s) => {
      const st = p.songs[s.id];
      const val = st ? st.plays + st.completes + st.replays * 2 + (st.liked ? 1 : 0) - st.skips : 0;
      return { s, val, st };
    })
    .filter((x) => x.st && (x.st.replays > 0 || x.st.plays >= 2 || x.st.completes >= 2))
    .sort((a, b) => b.val - a.val)
    .slice(0, 8)
    .map((x) => x.s);
  if (repeat.length >= 3) {
    sections.push({
      id: "on-repeat",
      kind: "repeat",
      title: "On Repeat",
      subtitle: "The songs you can't get enough of",
      songs: repeat,
    });
  }

  // Discover: deliberately unfamiliar
  const discover = selectSongs(cands, null, used, 8, { exploreOnly: true });
  if (discover.length >= MIN) {
    sections.push({
      id: "discover",
      kind: "discover",
      title: "Discover Something New",
      subtitle: "Outside your usual — the more you listen, the better this gets",
      songs: discover,
    });
  }

  return sections;
}
