import CryptoJS from "crypto-js";

const JIOSAAVN_API_BASE = "https://www.jiosaavn.com/api.php";
const DES_KEY = CryptoJS.enc.Utf8.parse("38346591");

export const SEARCH_PAGE_SIZE = 40;

export const ALL_CATALOG_LANGUAGES =
  "english,hindi,punjabi,tamil,telugu,malayalam,kannada,bengali,marathi,gujarati,bhojpuri,haryanvi,rajasthani,odia,assamese,urdu,portuguese,spanish";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9,pt-BR;q=0.8,hi;q=0.7",
  Referer: "https://www.jiosaavn.com/",
  Origin: "https://www.jiosaavn.com",
  Cookie: `L=${encodeURIComponent(ALL_CATALOG_LANGUAGES)}; CT=IN; DL=english`,
};

export function decryptMediaUrl(encryptedUrl: string): string | null {
  if (!encryptedUrl) return null;
  try {
    const cipherParams = CryptoJS.lib.CipherParams.create({
      ciphertext: CryptoJS.enc.Base64.parse(encryptedUrl.trim()),
    });
    const decrypted = CryptoJS.DES.decrypt(cipherParams, DES_KEY, {
      mode: CryptoJS.mode.ECB,
      padding: CryptoJS.pad.Pkcs7,
    });
    const url = decrypted.toString(CryptoJS.enc.Utf8);
    if (!url) return null;
    return url.replace(/^http:\/\//, "https://");
  } catch (err) {
    console.error("DES decryption error:", err);
    return null;
  }
}

export function getQualityStreamUrls(mediaUrl: string | null, previewUrl?: string) {
  if (!mediaUrl && !previewUrl) return [];

  const base = mediaUrl || previewUrl || "";
  const cleanBase = base.replace(/^http:\/\//, "https://");

  // Build the per-bitrate variants. If the URL matches the standard
  // JioSaavn `_<bitrate>(_p)?.<ext>` pattern, swap the bitrate segment;
  // otherwise (non-standard URL) every entry just falls back to the
  // original — the player still gets a list of candidates to try.
  const withQuality = (bitrate: number, tag: string) => {
    const replaced = cleanBase.replace(/_(\d+)(_p)?\.(mp4|m4a|mp3)$/, `_${tag}.$3`);
    return replaced.startsWith("https://")
      ? replaced
      : `https://${replaced.replace(/^https?:\/\//, "")}`;
  };

  const qualities = [
    { quality: "320kbps", bitrate: 320, url: withQuality(320, "320") },
    { quality: "160kbps", bitrate: 160, url: withQuality(160, "160") },
    { quality: "96kbps", bitrate: 96, url: withQuality(96, "96") },
    { quality: "48kbps", bitrate: 48, url: withQuality(48, "48") },
    { quality: "12kbps", bitrate: 12, url: withQuality(12, "12") },
    // Original URL (decrypted media_url or preview_url) as a FINAL fallback.
    // Critical: if none of the bitrate-substituted URLs exist on the CDN
    // (which happens for preview-only / promo / regional tracks), the player
    // can still fall back to the unmodified URL instead of 404-ing.
    { quality: "original", bitrate: 0, url: cleanBase },
  ];

  // De-duplicate while preserving order — when the regex doesn't match,
  // every substituted URL equals the original, so we'd otherwise hand the
  // player 6 identical broken URLs and waste time trying each.
  const seen = new Set<string>();
  const deduped = qualities.filter((q) => {
    if (seen.has(q.url)) return false;
    seen.add(q.url);
    return true;
  });

  return deduped.map((q) => ({
    quality: q.quality,
    bitrate: q.bitrate,
    url: q.url,
  }));
}

export function formatImageUrl(url?: string): string {
  if (!url) return "";
  return url
    .replace(/^http:\/\//, "https://")
    .replace(/-(150x150|50x50|250x250)\.(jpg|png|jpeg)/, "-500x500.$2")
    .replace(/(150x150|50x50|250x250)/, "500x500");
}

export function cleanText(text?: string): string {
  if (!text) return "";
  return String(text)
    .replace(/"/g, '"')
    .replace(/&/g, "&")
    .replace(/&#039;/g, "'")
    .replace(/</g, "<")
    .replace(/>/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

// JioSaavn payloads are loosely typed; keep the original shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function formatSong(song: any) {
  if (!song) return null;

  const more = song.more_info || {};
  const encMedia = song.encrypted_media_url || more.encrypted_media_url;
  const decryptedUrl = encMedia
    ? decryptMediaUrl(encMedia)
    : song.media_url || more.media_url || null;
  const previewUrl = song.media_preview_url || more.media_preview_url;

  const streamUrls = getQualityStreamUrls(decryptedUrl, previewUrl);
  const primaryStreamUrl =
    streamUrls.find((q) => q.quality === "320kbps")?.url ||
    streamUrls.find((q) => q.quality === "160kbps")?.url ||
    decryptedUrl ||
    previewUrl ||
    "";

  const id = String(song.id || song.song_id || song.pid || more.song_id || "").trim();
  const title = cleanText(song.song || song.title || song.name || more.song || "");
  if (!id && !title) return null;

  return {
    id: id || title,
    title: title || "Unknown track",
    subtitle: cleanText(song.subtitle || song.header_desc || song.description || ""),
    header_desc: cleanText(song.header_desc || ""),
    type: "song" as const,
    image: formatImageUrl(song.image || more.image),
    album: cleanText(song.album || more.album || ""),
    album_id: String(song.albumid || more.album_id || song.album_id || ""),
    album_url: song.album_url || more.album_url || "",
    duration: Number(song.duration || more.duration || 0),
    year: song.year || more.year || "",
    language: song.language || more.language || "",
    label: song.label || more.label || "",
    singers: cleanText(song.singers || more.singers || more.primary_artists || song.primary_artists || ""),
    starring: cleanText(song.starring || more.starring || ""),
    primary_artists: cleanText(
      song.primary_artists || more.primary_artists || more.singers || song.singers || "",
    ),
    featured_artists: cleanText(song.featured_artists || more.featured_artists || ""),
    music_directors: cleanText(song.music || more.music || ""),
    has_lyrics: Boolean(
      song.has_lyrics === "true" ||
        song.has_lyrics === true ||
        more.has_lyrics === "true" ||
        more.has_lyrics === true,
    ),
    lyrics_id: song.lyrics_id || more.lyrics_id || song.id,
    lyrics_snippet: cleanText(song.lyrics_snippet || more.lyrics_snippet || ""),
    copyright_text: cleanText(song.copyright_text || more.copyright_text || ""),
    media_url: primaryStreamUrl,
    stream_qualities: streamUrls,
    play_count: Number(song.play_count || more.play_count || 0),
    explicit: song.explicit_content === "1" || song.explicit_content === 1,
    perma_url: song.perma_url || more.perma_url || "",
    release_date: more.release_date || "",
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function formatAlbum(album: any) {
  if (!album) return null;
  const more = album.more_info || {};
  const songList = Array.isArray(album.list)
    ? album.list
    : Array.isArray(album.songs)
      ? album.songs
      : [];

  const id = album.id || album.albumid;
  const title = cleanText(album.title || album.name);
  if (!id && !title) return null;

  return {
    id,
    title,
    subtitle: cleanText(album.subtitle || album.header_desc || ""),
    header_desc: cleanText(album.header_desc || ""),
    type: "album" as const,
    image: formatImageUrl(album.image),
    language: album.language || more.language || "",
    year: album.year || more.year || "",
    play_count: Number(album.play_count || more.play_count || 0),
    explicit: album.explicit_content === "1" || album.explicit_content === 1,
    primary_artists: cleanText(album.primary_artists || more.primary_artists || album.artist || ""),
    song_count: Number(album.song_count || more.song_count || songList.length || 0),
    perma_url: album.perma_url || more.perma_url || "",
    songs: songList.map(formatSong).filter(Boolean),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function formatPlaylist(playlist: any) {
  if (!playlist) return null;
  const more = playlist.more_info || {};
  const songList = Array.isArray(playlist.list)
    ? playlist.list
    : Array.isArray(playlist.songs)
      ? playlist.songs
      : [];

  const id = playlist.id || playlist.listid;
  const title = cleanText(playlist.title || playlist.listname || playlist.name);
  if (!id && !title) return null;

  return {
    id,
    title,
    subtitle: cleanText(playlist.subtitle || playlist.header_desc || ""),
    header_desc: cleanText(playlist.header_desc || ""),
    type: "playlist" as const,
    image: formatImageUrl(playlist.image),
    language: playlist.language || more.language || "",
    play_count: Number(playlist.play_count || more.play_count || 0),
    explicit: playlist.explicit_content === "1" || playlist.explicit_content === 1,
    fan_count: playlist.fan_count || more.fan_count || 0,
    follower_count: playlist.follower_count || more.follower_count || 0,
    song_count: Number(playlist.song_count || more.song_count || playlist.count || songList.length || 0),
    firstname: cleanText(playlist.firstname || more.firstname || ""),
    perma_url: playlist.perma_url || more.perma_url || "",
    songs: songList.map(formatSong).filter(Boolean),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function formatArtist(artist: any) {
  if (!artist) return null;
  const id = artist.id || artist.artistid;
  const name = cleanText(artist.name || artist.title);
  if (!id && !name) return null;
  return {
    id,
    name,
    subtitle: cleanText(artist.subtitle || artist.role || ""),
    image: formatImageUrl(artist.image),
    role: artist.role || "",
    perma_url: artist.perma_url || "",
    type: "artist" as const,
    follower_count: artist.follower_count || 0,
  };
}

function parseSaavnJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const clean = text.replace(/^[^{[]*/, "").replace(/[^}\]]*$/, "");
    return JSON.parse(clean);
  }
}

export function extractList(data: unknown): unknown[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (typeof data !== "object") return [];
  const obj = data as Record<string, unknown>;
  if (Array.isArray(obj.results)) return obj.results;
  if (Array.isArray(obj.data)) return obj.data;
  if (Array.isArray(obj.list)) return obj.list;
  if (Array.isArray(obj.songs)) return obj.songs;
  if (obj.songs && typeof obj.songs === "object") {
    const songs = obj.songs as Record<string, unknown>;
    if (Array.isArray(songs.data)) return songs.data;
    if (Array.isArray(songs.results)) return songs.results;
  }
  return [];
}

export function extractTotal(data: unknown, fallback = 0): number {
  if (!data || typeof data !== "object") return fallback;
  const obj = data as Record<string, unknown>;
  const t = Number(obj.total ?? obj.list_count ?? fallback);
  return Number.isFinite(t) ? t : fallback;
}

export function expandSearchQueries(query: string): string[] {
  const q = query.trim();
  if (!q) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (value: string) => {
    const t = value.replace(/\s+/g, " ").trim();
    if (!t) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(t);
  };

  add(q);

  const corrected = q
    .replace(/\bponks\b/gi, "phonk")
    .replace(/\bponk\b/gi, "phonk")
    .replace(/\bfunkk\b/gi, "funk")
    .replace(/\bbrazillian\b/gi, "brazilian")
    .replace(/\bbrazil\s+(phonk|funk)\b/gi, "brazilian $1");
  add(corrected);

  const lower = corrected.toLowerCase();
  if (/\bphonk\b/.test(lower) && !/\bbrazilian\b/.test(lower)) {
    add(`brazilian ${corrected}`);
  }
  if (/\bfunk\b/.test(lower) && /\bbrazil/.test(q.toLowerCase())) {
    add("brazilian funk");
    add("brazilian phonk");
  }
  return out;
}

export function dedupeById<T extends { id?: string | number | null }>(
  items: Array<T | null | undefined>,
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!item) continue;
    const key = String(item.id ?? "").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export async function fetchSaavn(
  params: Record<string, string>,
  options?: { languages?: string },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const url = new URL(JIOSAAVN_API_BASE);
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("api_version", "4");
  url.searchParams.set("ctx", "web6dot0");
  url.searchParams.set("includeMetaTags", "0");

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, value);
    }
  }

  const headers: Record<string, string> = { ...BROWSER_HEADERS };
  const langs = options?.languages || ALL_CATALOG_LANGUAGES;
  headers.Cookie = `L=${encodeURIComponent(langs)}; CT=IN; DL=english`;

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    try {
      const response = await fetch(url.toString(), {
        headers,
        signal: ctrl.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`JioSaavn ${response.status}`);
      }
      return parseSaavnJson(text);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error("Failed to reach JioSaavn");
}

export { BROWSER_HEADERS };
