import React, { useEffect, useState } from "react";
import {
  X,
  Link as LinkIcon,
  Loader2,
  Youtube,
  Music2,
  Play,
  ListMusic,
} from "lucide-react";
import { usePlayer } from "@/context/player-context";
import { Song } from "@/lib/music/types";

/**
 * Global "Import from YouTube" modal. Renders BOTH the playlist-import and
 * the single-song-import flows in one place, accessible from any page via
 * the Navbar's "Import" button (see app-shell.tsx + Navbar.tsx).
 *
 * Why a single modal with a tab toggle instead of two separate modals:
 *   - One entry point in the Navbar keeps the UI uncluttered.
 *   - Users pasting a link don't always know whether it's a playlist or a
 *     single video until they paste it; the tab toggle lets them switch
 *     instantly without re-opening a different modal.
 *   - If they paste the wrong type, we detect it and tell them which tab
 *     to use instead.
 */
type ImportMode = "song" | "playlist";

interface ImportModalProps {
  open: boolean;
  initialMode?: ImportMode;
  onClose: () => void;
  /** Called when a playlist was successfully imported so the host can
   * navigate to the Library / Custom Playlists tab. */
  onPlaylistImported?: () => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  initialMode = "song",
  onClose,
  onPlaylistImported,
}) => {
  const { importPlaylistFromUrl, importSongFromUrl, playSong } = usePlayer();

  const [mode, setMode] = useState<ImportMode>(initialMode);

  // Playlist form state
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [playlistTitle, setPlaylistTitle] = useState("");
  const [playlistBusy, setPlaylistBusy] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);

  // Song form state
  const [songUrl, setSongUrl] = useState("");
  const [songBusy, setSongBusy] = useState(false);
  const [songError, setSongError] = useState<string | null>(null);
  const [lastPlayedSong, setLastPlayedSong] = useState<Song | null>(null);

  // Reset everything when the modal opens/closes.
  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setPlaylistError(null);
      setSongError(null);
      setLastPlayedSong(null);
    }
  }, [open, initialMode]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !playlistBusy && !songBusy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, playlistBusy, songBusy, onClose]);

  if (!open) return null;

  const handleImportPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (playlistBusy) return;
    setPlaylistError(null);
    setPlaylistBusy(true);
    try {
      await importPlaylistFromUrl(playlistUrl, playlistTitle);
      setPlaylistUrl("");
      setPlaylistTitle("");
      onClose();
      onPlaylistImported?.();
    } catch (err) {
      setPlaylistError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setPlaylistBusy(false);
    }
  };

  const handleImportSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (songBusy) return;
    setSongError(null);
    setSongBusy(true);
    setLastPlayedSong(null);
    try {
      const song = await importSongFromUrl(songUrl);
      setLastPlayedSong(song);
      // Start playing immediately — that's the whole point of importing a
      // single song vs a playlist. Don't close the modal so the user can
      // see the "now playing" confirmation and import another if they want.
      playSong(song);
    } catch (err) {
      setSongError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setSongBusy(false);
    }
  };

  return (
    <div
      id="import-modal-overlay"
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in"
      onClick={() => !playlistBusy && !songBusy && onClose()}
    >
      <div
        className="w-full max-w-lg bg-surface border border-white/10 rounded-3xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with tab toggle */}
        <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2">
            <Youtube className="w-5 h-5 text-red-500" />
            <h3 className="text-base font-bold text-white">Import from YouTube</h3>
          </div>
          <button
            type="button"
            onClick={() => !playlistBusy && !songBusy && onClose()}
            disabled={playlistBusy || songBusy}
            className="p-1 rounded-xl text-gray-400 hover:text-white hover:bg-white/5 disabled:opacity-40"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab switcher */}
        <div className="flex gap-1 px-5 pt-4">
          <button
            type="button"
            onClick={() => setMode("song")}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold transition-colors ${
              mode === "song"
                ? "bg-accent text-black"
                : "bg-white/5 text-gray-300 hover:bg-white/10"
            }`}
          >
            <Music2 className="w-3.5 h-3.5" /> Single song
          </button>
          <button
            type="button"
            onClick={() => setMode("playlist")}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold transition-colors ${
              mode === "playlist"
                ? "bg-accent text-black"
                : "bg-white/5 text-gray-300 hover:bg-white/10"
            }`}
          >
            <ListMusic className="w-3.5 h-3.5" /> Whole playlist
          </button>
        </div>

        {/* Body — song tab */}
        {mode === "song" && (
          <form onSubmit={handleImportSong} className="p-5 space-y-4">
            <p className="text-xs text-gray-400 leading-relaxed">
              Paste a link to a single <span className="text-white font-medium">YouTube</span> or{" "}
              <span className="text-white font-medium">YT Music</span> video and it will start
              playing immediately. Works with{" "}
              <code className="text-accent">/watch?v=…</code>,{" "}
              <code className="text-accent">youtu.be/…</code>,{" "}
              <code className="text-accent">/shorts/…</code> and bare video ids.
            </p>

            <div className="space-y-2">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                <LinkIcon className="w-3 h-3" /> Video URL
              </label>
              <input
                type="url"
                value={songUrl}
                onChange={(e) => setSongUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=dQw4w9WgXcQ"
                required
                autoFocus
                disabled={songBusy}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white placeholder:text-gray-500 outline-none focus:border-accent disabled:opacity-50"
              />
              <p className="text-[10px] text-gray-500">
                Tip: in YouTube, tap “Share” → “Copy link” on any video.
              </p>
            </div>

            {songError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300">
                {songError}
              </div>
            )}

            {lastPlayedSong && !songError && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-300 flex items-center gap-2">
                <Play className="w-3.5 h-3.5 fill-current" />
                <span className="truncate">
                  Now playing: <strong>{lastPlayedSong.title}</strong>
                  {lastPlayedSong.primary_artists || lastPlayedSong.subtitle
                    ? ` — ${lastPlayedSong.primary_artists || lastPlayedSong.subtitle}`
                    : ""}
                </span>
              </div>
            )}

            <div className="flex gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={songBusy}
                className="px-4 py-2 rounded-xl bg-white/5 text-xs font-semibold text-gray-300 hover:bg-white/10 disabled:opacity-40"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={songBusy || !songUrl.trim()}
                className="px-4 py-2 rounded-xl bg-accent text-xs font-bold text-black hover:bg-accent/90 disabled:opacity-50 flex items-center gap-1.5"
              >
                {songBusy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" /> Play now
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* Body — playlist tab */}
        {mode === "playlist" && (
          <form onSubmit={handleImportPlaylist} className="p-5 space-y-4">
            <p className="text-xs text-gray-400 leading-relaxed">
              Paste a link to a <span className="text-white font-medium">YouTube</span> or{" "}
              <span className="text-white font-medium">YT Music</span> playlist. Public and unlisted
              (personal) playlists work, plus YouTube's auto-generated radio mixes (
              <code className="text-accent">RD…</code>) — anything reachable from a browser without
              signing in.
            </p>

            <div className="space-y-2">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                <LinkIcon className="w-3 h-3" /> Playlist URL
              </label>
              <input
                type="url"
                value={playlistUrl}
                onChange={(e) => setPlaylistUrl(e.target.value)}
                placeholder="https://www.youtube.com/playlist?list=PLxxxx or …&list=RDxxxx"
                required
                autoFocus
                disabled={playlistBusy}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white placeholder:text-gray-500 outline-none focus:border-accent disabled:opacity-50"
              />
              <p className="text-[10px] text-gray-500">
                Tip: in YouTube, tap “Share” → “Copy link” on any playlist. Radio mixes (
                <code>RD…</code>) are supported too.
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                Custom playlist name <span className="text-gray-600">(optional)</span>
              </label>
              <input
                type="text"
                value={playlistTitle}
                onChange={(e) => setPlaylistTitle(e.target.value)}
                placeholder="Leave blank to use the original playlist title"
                disabled={playlistBusy}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-gray-500 outline-none focus:border-accent disabled:opacity-50"
              />
            </div>

            {playlistError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300">
                {playlistError}
              </div>
            )}

            <div className="flex gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={playlistBusy}
                className="px-4 py-2 rounded-xl bg-white/5 text-xs font-semibold text-gray-300 hover:bg-white/10 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={playlistBusy || !playlistUrl.trim()}
                className="px-4 py-2 rounded-xl bg-accent text-xs font-bold text-black hover:bg-accent/90 disabled:opacity-50 flex items-center gap-1.5"
              >
                {playlistBusy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Importing…
                  </>
                ) : (
                  <>
                    <Youtube className="w-3.5 h-3.5" /> Import Playlist
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
