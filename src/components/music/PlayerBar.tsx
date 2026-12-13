import React, { useState, useRef } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  Heart,
  ListMusic,
  FileText,
  Loader2,
  Maximize2,
  Download,
} from "lucide-react";
import { usePlayer } from "@/context/player-context";
import { QualitySetting } from "@/lib/music/types";
import { downloadSongFile } from "@/lib/music/download";
import { Marquee } from "./Marquee";

interface PlayerBarProps {
  onOpenAlbum?: (albumId: string) => void;
  onOpenArtist?: (artistName: string) => void;
}

export const PlayerBar: React.FC<PlayerBarProps> = () => {
  const {
    currentSong,
    isPlaying,
    currentTime,
    duration,
    buffered,
    volume,
    isMuted,
    repeatMode,
    isShuffled,
    quality,
    showLyrics,
    isLoadingSong,
    queue,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    setRepeatMode,
    toggleShuffle,
    setQuality,
    toggleLike,
    isLiked,
    setShowLyrics,
    setPopupTab,
    setShowPopupPlayer,
  } = usePlayer();

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const progressBarRef = useRef<HTMLDivElement | null>(null);

  if (!currentSong) return null;

  const liked = isLiked(currentSong.id);

  const formatTime = (secs: number) => {
    if (!secs || isNaN(secs) || secs < 0) return "0:00";
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  const handleProgressClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressBarRef.current || !duration) return;
    const rect = progressBarRef.current.getBoundingClientRect();
    const pos = (e.clientX - rect.left) / rect.width;
    const clampedPos = Math.max(0, Math.min(1, pos));
    seek(clampedPos * duration);
  };

  const handleSeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setScrubTime(val);
    seek(val);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setVolume(val);
  };

  const cycleRepeatMode = () => {
    if (repeatMode === "off") setRepeatMode("all");
    else if (repeatMode === "all") setRepeatMode("one");
    else setRepeatMode("off");
  };

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadSongFile(currentSong);
    } catch (err) {
      console.error("Download failed:", err);
    } finally {
      setDownloading(false);
    }
  };

  const effectiveTime = isScrubbing ? scrubTime : currentTime;
  const progressPercent = duration > 0 ? (effectiveTime / duration) * 100 : 0;
  const bufferedPercent = duration > 0 ? (buffered / duration) * 100 : 0;

  return (
    <div
      id="bottom-player-bar"
      className="fixed left-0 right-0 z-40 bg-surface/95 backdrop-blur-2xl border-t border-border"
    >
      <div
        ref={progressBarRef}
        className="relative group h-1.5 w-full bg-fg/10 cursor-pointer overflow-hidden hover:h-2"
        onClick={handleProgressClick}
      >
        <div
          className="absolute left-0 top-0 bottom-0 bg-fg/20 pointer-events-none"
          style={{ width: `${bufferedPercent}%` }}
        />
        <div
          className="absolute left-0 top-0 bottom-0 bg-accent pointer-events-none"
          style={{ width: `${progressPercent}%` }}
        />
        <input
          type="range"
          min={0}
          max={duration || 100}
          value={effectiveTime}
          onChange={handleSeekChange}
          onMouseDown={() => setIsScrubbing(true)}
          onMouseUp={() => setIsScrubbing(false)}
          onTouchStart={() => setIsScrubbing(true)}
          onTouchEnd={() => setIsScrubbing(false)}
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
        />
      </div>

      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1 max-w-[280px] sm:max-w-xs">
          <button
            id="playerbar-artwork-trigger"
            onClick={() => setShowPopupPlayer(true)}
            className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 bg-bg border border-border"
            title="Open player"
          >
            <img
              src={currentSong.image}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </button>

          <div className="flex flex-col min-w-0 flex-1">
            <button
              id="playerbar-title-trigger"
              onClick={() => setShowPopupPlayer(true)}
              className="text-sm font-semibold text-fg truncate text-left hover:text-accent"
            >
              <Marquee>{currentSong.title}</Marquee>
            </button>
            <span className="text-xs text-muted truncate">
              <Marquee>{currentSong.singers || currentSong.primary_artists || currentSong.subtitle}</Marquee>
            </span>
          </div>

          <button
            id="player-like-btn"
            onClick={() => toggleLike(currentSong)}
            aria-label={liked ? "Unlike song" : "Like song"}
            className={`p-2 rounded-full min-h-10 min-w-10 ${liked ? "text-danger" : "text-muted hover:text-fg"}`}
          >
            <Heart className={`w-4 h-4 ${liked ? "fill-current" : ""}`} />
          </button>

          {!currentSong.altId && (
            <button
              id="player-download-btn"
              onClick={handleDownload}
              aria-label="Download MP3"
              title="Download MP3"
              className="p-2 rounded-full text-muted hover:text-accent min-h-10 min-w-10"
            >
              {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            </button>
          )}
        </div>

        <div className="flex flex-col items-center gap-0.5 flex-1 max-w-lg">
          <div className="flex items-center gap-1 sm:gap-3">
            <button
              id="player-shuffle-btn"
              onClick={toggleShuffle}
              aria-label="Toggle shuffle"
              className={`p-2 rounded-full min-h-10 min-w-10 ${isShuffled ? "text-accent" : "text-muted hover:text-fg"}`}
            >
              <Shuffle className="w-4 h-4" />
            </button>
            <button
              id="player-prev-btn"
              onClick={prevTrack}
              aria-label="Previous track"
              className="p-2 rounded-full text-fg hover:bg-fg/5 min-h-10 min-w-10"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>
            <button
              id="player-play-pause-btn"
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause" : "Play"}
              disabled={isLoadingSong}
              className="w-10 h-10 rounded-full bg-accent text-accent-fg flex items-center justify-center"
            >
              {isLoadingSong ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current ml-0.5" />
              )}
            </button>
            <button
              id="player-next-btn"
              onClick={nextTrack}
              aria-label="Next track"
              className="p-2 rounded-full text-fg hover:bg-fg/5 min-h-10 min-w-10"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>
            <button
              id="player-repeat-btn"
              onClick={cycleRepeatMode}
              aria-label="Cycle repeat mode"
              className={`p-2 rounded-full min-h-10 min-w-10 ${
                repeatMode !== "off" ? "text-accent" : "text-muted hover:text-fg"
              }`}
            >
              {repeatMode === "one" ? <Repeat1 className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
            </button>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono text-muted tabular">
            <span>{formatTime(currentTime)}</span>
            <span>/</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          <button
            id="player-expand-popup-btn"
            onClick={() => setShowPopupPlayer(true)}
            aria-label="Open popup player"
            className="p-2 rounded-xl text-muted hover:text-accent min-h-10"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
          <button
            id="player-lyrics-btn"
            onClick={() => setShowLyrics(!showLyrics)}
            aria-label="Toggle lyrics"
            className={`p-2 rounded-xl min-h-10 ${showLyrics ? "text-accent" : "text-muted hover:text-fg"}`}
          >
            <FileText className="w-4 h-4" />
          </button>
          <button
            id="player-queue-btn"
            onClick={() => {
              setPopupTab("upnext");
              setShowPopupPlayer(true);
            }}
            aria-label="Up next"
            title="Up next"
            className="relative p-2 rounded-xl min-h-10 text-muted hover:text-fg"
          >
            <ListMusic className="w-4 h-4" />
            {queue.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 px-1 rounded-full bg-bg text-[9px] text-accent tabular">
                {queue.length}
              </span>
            )}
          </button>
          <div className="relative">
            <button
              id="player-quality-btn"
              onClick={() => setShowQualityMenu(!showQualityMenu)}
              className="px-2 py-1 rounded-lg bg-bg border border-border text-[11px] font-mono font-semibold text-accent"
            >
              {quality}
            </button>
            {showQualityMenu && (
              <div className="absolute right-0 bottom-10 z-50 w-44 p-2 bg-surface border border-border rounded-xl shadow-2xl space-y-1">
                {(["320kbps", "160kbps", "96kbps"] as QualitySetting[]).map((q) => (
                  <button
                    key={q}
                    onClick={() => {
                      setQuality(q);
                      setShowQualityMenu(false);
                    }}
                    className={`w-full px-2.5 py-2 rounded-lg text-xs text-left ${
                      quality === q ? "bg-accent/15 text-accent" : "text-muted hover:bg-fg/5"
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 w-28">
            <button
              id="player-mute-btn"
              onClick={toggleMute}
              aria-label={isMuted ? "Unmute" : "Mute"}
              className="text-muted hover:text-fg"
            >
              {isMuted || volume === 0 ? <VolumeX className="w-4 h-4 text-danger" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              id="player-volume-slider"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={isMuted ? 0 : volume}
              onChange={handleVolumeChange}
              aria-label="Volume slider"
              className="w-full h-1 bg-fg/10 rounded-lg appearance-none cursor-pointer accent-accent"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
