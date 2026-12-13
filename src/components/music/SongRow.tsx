import React, { useState } from "react";
import {
  Play,
  Pause,
  Heart,
  Plus,
  MoreHorizontal,
  Music2,
  Disc3,
  ListPlus,
  Download,
  Loader2,
} from "lucide-react";
import { Song } from "@/lib/music/types";
import { usePlayer } from "@/context/player-context";
import { Marquee } from "./Marquee";
import { downloadSongFile } from "@/lib/music/download";

interface SongRowProps {
  song: Song;
  index?: number;
  queueContext?: Song[];
  onArtistClick?: (artistName: string) => void;
  onAlbumClick?: (albumId: string) => void;
  onAddToPlaylist?: (song: Song) => void;
  showCover?: boolean;
}

export const SongRow: React.FC<SongRowProps> = ({
  song,
  index,
  queueContext,
  onArtistClick,
  onAlbumClick,
  onAddToPlaylist,
  showCover = true,
}) => {
  const { currentSong, isPlaying, playSong, togglePlay, toggleLike, isLiked, addToQueue } =
    usePlayer();
  const [showMenu, setShowMenu] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const isCurrent = currentSong?.id === song.id;
  const isPlayingThis = isCurrent && isPlaying;
  const liked = isLiked(song.id);

  const formatDuration = (seconds: number) => {
    if (!seconds || isNaN(seconds)) return "—";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  const handlePlayClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isCurrent) {
      togglePlay();
    } else {
      playSong(song, queueContext);
    }
  };

  const handleDownload = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadSongFile(song);
    } catch (err) {
      console.error("Download failed:", err);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className={`@container min-w-0 w-full ${showMenu ? "relative z-30" : ""}`}>
    <div
      id={`song-row-${song.id}`}
      className={`group relative flex items-center justify-between gap-1 @md:gap-3 px-2 @md:px-3 py-2 @md:py-2.5 rounded-xl transition-colors select-none cursor-pointer ${
        isCurrent
          ? "bg-accent/10 border border-accent/25 text-accent"
          : "hover:bg-fg/5 text-fg border border-transparent"
      }`}
      onClick={handlePlayClick}
    >
      <div className="flex items-center gap-2.5 @md:gap-3 min-w-0 flex-1">
        {/* Track number / equalizer: desktop only when a cover is shown, so phones give the title the space */}
        <div className={`w-7 text-center shrink-0 items-center justify-center ${showCover && !isPlayingThis ? "hidden @lg:flex" : "flex"}`}>
          {isPlayingThis ? (
            <div className="flex items-end justify-center gap-0.5 h-4 w-4">
              <span className="w-1 bg-accent rounded-full h-3 animate-[bounce_1s_infinite_100ms]" />
              <span className="w-1 bg-accent rounded-full h-4 animate-[bounce_1s_infinite_300ms]" />
              <span className="w-1 bg-accent rounded-full h-2 animate-[bounce_1s_infinite_200ms]" />
            </div>
          ) : (
            <>
              <button
                id={`play-btn-${song.id}`}
                onClick={handlePlayClick}
                aria-label={isCurrent && isPlaying ? "Pause song" : "Play song"}
                className="hidden group-hover:flex items-center justify-center w-7 h-7 rounded-full bg-accent text-accent-fg"
              >
                {isCurrent && isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>
              <span className="group-hover:hidden text-xs font-mono text-muted tabular">
                {index !== undefined ? index + 1 : <Music2 className="w-3.5 h-3.5" />}
              </span>
            </>
          )}
        </div>

        {showCover && (
          <div className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-surface border border-border">
            {song.image ? (
              <img
                src={song.image}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
                loading="lazy"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-muted">
                <Music2 className="w-5 h-5" />
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col min-w-0 flex-1">
          <span
            className={`text-sm font-semibold truncate ${isCurrent ? "text-accent" : "text-fg"}`}
          >
            <Marquee>{song.title}</Marquee>
          </span>
          <span
            className="text-xs text-muted truncate mt-0.5 hover:underline"
            onClick={(e) => {
              if (song.singers || song.primary_artists) {
                e.stopPropagation();
                onArtistClick?.(song.primary_artists || song.singers || "");
              }
            }}
          >
            <Marquee>{song.singers || song.primary_artists || song.subtitle || "Unknown artist"}</Marquee>
          </span>
        </div>
      </div>

      <div className="hidden @3xl:flex items-center w-1/4 max-w-xs shrink-0 text-xs text-muted truncate">
        {song.album && (
          <span
            className="truncate hover:underline flex items-center gap-1.5"
            onClick={(e) => {
              if (song.album_id) {
                e.stopPropagation();
                onAlbumClick?.(song.album_id);
              }
            }}
          >
            <Disc3 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate min-w-0"><Marquee>{song.album}</Marquee></span>
          </span>
        )}
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          id={`like-btn-${song.id}`}
          onClick={(e) => {
            e.stopPropagation();
            toggleLike(song);
          }}
          aria-label={liked ? "Unlike song" : "Like song"}
          className={`p-2 rounded-full min-h-10 min-w-10 flex items-center justify-center ${
            liked ? "text-danger" : "text-muted hover:text-fg"
          }`}
        >
          <Heart className={`w-4 h-4 ${liked ? "fill-current" : ""}`} />
        </button>

        {!song.altId && (
          <button
            id={`download-btn-${song.id}`}
            onClick={handleDownload}
            title="Download MP3"
            aria-label="Download MP3"
            className="hidden @xl:flex p-2 rounded-full text-muted hover:text-accent min-h-10 min-w-10 items-center justify-center"
          >
            {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          </button>
        )}

        <button
          id={`queue-btn-${song.id}`}
          onClick={(e) => {
            e.stopPropagation();
            addToQueue(song);
          }}
          title="Play next"
          className="hidden @xl:flex p-2 rounded-full text-muted hover:text-fg min-h-10 min-w-10 items-center justify-center"
        >
          <ListPlus className="w-4 h-4" />
        </button>

        <span className="hidden @md:inline text-xs font-mono text-muted w-10 text-right tabular">
          {formatDuration(song.duration)}
        </span>

        <div className="relative">
          <button
            id={`menu-btn-${song.id}`}
            onClick={(e) => {
              e.stopPropagation();
              setShowMenu(!showMenu);
            }}
            aria-label="More song options"
            className="p-2 rounded-full text-muted hover:text-fg min-h-10 min-w-10 flex items-center justify-center"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {showMenu && (
            <div
              className="absolute right-0 top-10 z-30 w-44 py-1.5 bg-surface border border-border rounded-xl shadow-2xl text-xs text-fg"
              onClick={(e) => e.stopPropagation()}
            >
              {!song.altId && (
                <button
                  className="w-full px-3 py-2.5 text-left hover:bg-fg/5 flex items-center gap-2"
                  onClick={handleDownload}
                >
                  <Download className="w-3.5 h-3.5 text-muted" />
                  Download MP3
                </button>
              )}
              <button
                className="w-full px-3 py-2.5 text-left hover:bg-fg/5 flex items-center gap-2"
                onClick={() => {
                  addToQueue(song);
                  setShowMenu(false);
                }}
              >
                <Plus className="w-3.5 h-3.5 text-muted" />
                Play next
              </button>
              {onAddToPlaylist && (
                <button
                  className="w-full px-3 py-2.5 text-left hover:bg-fg/5 flex items-center gap-2"
                  onClick={() => {
                    onAddToPlaylist(song);
                    setShowMenu(false);
                  }}
                >
                  <Plus className="w-3.5 h-3.5 text-muted" />
                  Add to playlist
                </button>
              )}
              {song.album_id && onAlbumClick && (
                <button
                  className="w-full px-3 py-2.5 text-left hover:bg-fg/5 flex items-center gap-2"
                  onClick={() => {
                    onAlbumClick(song.album_id);
                    setShowMenu(false);
                  }}
                >
                  <Disc3 className="w-3.5 h-3.5 text-muted" />
                  View album
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
    </div>
  );
};
