import type { Song } from "./types";

/** Query param the app looks for on load to deep-link into a shared song. */
export const SONG_SHARE_PARAM = "song";

/**
 * Builds a shareable URL that opens directly on a specific song instead of
 * the bare app homepage. `app-shell.tsx` reads this param back out on
 * mount, resolves the song, and starts playing it.
 */
export function buildSongShareUrl(song: Pick<Song, "id">): string {
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set(SONG_SHARE_PARAM, song.id);
  return url.toString();
}
