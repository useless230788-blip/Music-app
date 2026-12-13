import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, Copy, Check, Type, Sparkles, Loader2, Music2 } from 'lucide-react';
import { usePlayer } from '@/context/player-context';
import { Marquee } from './Marquee';
import {
  buildSyncedLyricLines,
  findActiveLyricLineIndex,
  getActiveWordCount,
  type LyricsApiResponse,
  type SyncedLyricLine,
} from '@/lib/music/lyrics-sync';

export const LyricsModal: React.FC = () => {
  const { currentSong, showLyrics, setShowLyrics, currentTime, duration, seek } = usePlayer();
  const [lyricsData, setLyricsData] = useState<LyricsApiResponse | null>(null);
  const [copyright, setCopyright] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [fontSize, setFontSize] = useState<'sm' | 'base' | 'lg' | 'xl'>('lg');
  const lineRefs = useRef<(HTMLParagraphElement | null)[]>([]);

  useEffect(() => {
    if (!showLyrics || !currentSong) return;

    let isMounted = true;
    setLoading(true);
    setLyricsData(null);

    // Pass title + artist + album + duration as query params so the server
    // can search LRCLIB (for synced LRC lyrics) and JioSaavn (as a fallback)
    // by metadata when the song's own lyrics_id has no lyrics.
    const lyricsId = currentSong.lyrics_id || currentSong.id;
    const params = new URLSearchParams();
    if (currentSong.title) params.set('title', currentSong.title);
    const artist = currentSong.primary_artists || currentSong.singers || currentSong.subtitle || '';
    if (artist) params.set('artist', artist);
    if (currentSong.album) params.set('album', currentSong.album);
    if (currentSong.duration && currentSong.duration > 0) {
      params.set('duration', String(currentSong.duration));
    }

    fetch(`/api/lyrics/${lyricsId}?${params.toString()}`)
      .then((res) => {
        if (!res.ok) throw new Error('Lyrics not available');
        return res.json();
      })
      .then((data) => {
        if (isMounted) {
          setLyricsData(data);
          setCopyright(data.copyright || "Lyrics powered by Elite Music");
        }
      })
      .catch((err) => {
        if (isMounted) {
          setLyricsData(null);
          console.warn('Lyrics load error:', err);
        }
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [showLyrics, currentSong]);

  const { lines: syncedLines, synced: lyricsSynced } = useMemo(
    () => buildSyncedLyricLines(lyricsData, duration),
    [lyricsData, duration],
  );
  const activeLineIndex = useMemo(
    () => findActiveLyricLineIndex(syncedLines, currentTime),
    [syncedLines, currentTime],
  );

  useEffect(() => {
    if (!showLyrics || activeLineIndex < 0) return;
    lineRefs.current[activeLineIndex]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeLineIndex, showLyrics]);

  if (!showLyrics || !currentSong) return null;

  const lyricsText = lyricsData?.lyrics || '';

  const handleCopy = () => {
    if (!lyricsText) return;
    navigator.clipboard.writeText(lyricsText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getFontSizeClass = () => {
    switch (fontSize) {
      case 'sm':
        return 'text-base leading-relaxed';
      case 'base':
        return 'text-lg leading-relaxed';
      case 'lg':
        return 'text-xl sm:text-2xl leading-loose';
      case 'xl':
        return 'text-2xl sm:text-3xl leading-loose font-medium';
    }
  };

  /**
   * Renders a single lyric line with smooth karaoke-style animation.
   *
   * - PAST lines: fade to 35% opacity, smaller scale (0.95)
   * - ACTIVE line: full opacity, scale 1.08, words light up one-by-one
   *   with a smooth color+weight transition as playback crosses each
   *   word's start time. The currently-singing word gets an extra pop
   *   (scale 1.15, text-shadow glow).
   * - FUTURE lines: 55% opacity, normal scale, dimmed color
   *
   * All transitions use the same easing curve for a cohesive feel.
   */
  const renderLine = (line: SyncedLyricLine, idx: number) => {
    const isActive = idx === activeLineIndex;
    const isPast = idx < activeLineIndex;
    const isFuture = idx > activeLineIndex;

    if (!isActive) {
      return (
        <p
          key={idx}
          ref={(el) => { lineRefs.current[idx] = el; }}
          onClick={() => duration > 0 && seek(Math.min(line.start, duration))}
          className="cursor-pointer transition-all duration-700 ease-out transform-gpu"
          style={{
            opacity: isPast ? 0.35 : isFuture ? 0.55 : 1,
            transform: isPast ? 'scale(0.96)' : 'scale(1)',
          }}
        >
          <span className={isPast ? 'text-gray-500' : 'text-gray-100 hover:text-accent transition-colors'}>
            {line.text}
          </span>
        </p>
      );
    }

    // Active line: render word-by-word with progressive highlight.
    const activeWordCount = getActiveWordCount(line, currentTime);

    return (
      <p
        key={idx}
        ref={(el) => { lineRefs.current[idx] = el; }}
        onClick={() => duration > 0 && seek(Math.min(line.start, duration))}
        className="cursor-pointer transform-gpu"
        style={{
          transform: 'scale(1.08)',
          transition: 'transform 500ms cubic-bezier(0.34, 1.56, 0.64, 1)',
          textShadow: '0 0 30px rgba(var(--color-accent-rgb, 239, 68, 68), 0.3)',
        }}
      >
        {line.words.map((word, wi) => {
          const isWordActive = wi < activeWordCount;
          // The most recently activated word gets an extra "pop".
          const isCurrentWord = wi === activeWordCount - 1;
          return (
            <span
              key={wi}
              className="inline transition-all ease-out"
              style={{
                color: isWordActive ? 'var(--color-accent)' : 'rgba(156, 163, 175, 0.6)',
                fontWeight: isWordActive ? 700 : 400,
                transform: isCurrentWord ? 'scale(1.12)' : 'scale(1)',
                display: 'inline-block',
                transitionProperty: 'color, font-weight, transform, opacity',
                transitionDuration: isCurrentWord ? '250ms' : '400ms',
                transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
                textShadow: isCurrentWord
                  ? '0 0 20px rgba(var(--color-accent-rgb, 239, 68, 68), 0.6)'
                  : 'none',
              }}
            >
              {word.text}
            </span>
          );
        })}
      </p>
    );
  };

  return (
    <div
      id="lyrics-overlay-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-bg/90 backdrop-blur-3xl animate-in fade-in duration-300"
    >
      {/* Background ambient glow from album art */}
      <div
        className="absolute inset-0 opacity-20 blur-3xl scale-125 pointer-events-none"
        style={{
          backgroundImage: `radial-gradient(circle at center, var(--color-accent) 0%, transparent 70%), url(${currentSong.image})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      />

      <div className="relative w-full max-w-3xl h-[85vh] flex flex-col bg-surface border border-white/10 rounded-3xl shadow-2xl overflow-hidden backdrop-blur-xl">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-6 border-b border-white/10 bg-surface shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src={currentSong.image}
              alt={currentSong.title}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-xl object-cover shadow-md border border-white/10"
            />
            <div className="truncate">
              <h3 className="text-base font-bold text-white truncate flex items-center gap-2">
                <Marquee className="min-w-0">{currentSong.title}</Marquee>
                <span className="text-[10px] uppercase font-bold text-accent bg-accent/10 px-2 py-0.5 rounded-full border border-accent/20">
                  Lyrics
                </span>
              </h3>
              <p className="text-xs text-gray-400 truncate">
                <Marquee>{currentSong.singers || currentSong.primary_artists || currentSong.subtitle}</Marquee>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Font size toggler */}
            <div className="flex items-center bg-white/5 p-1 rounded-xl border border-white/10">
              {(['sm', 'base', 'lg', 'xl'] as const).map((size) => (
                <button
                  key={size}
                  onClick={() => setFontSize(size)}
                  className={`px-2 py-1 rounded-lg text-xs font-mono transition-colors ${
                    fontSize === size
                      ? 'bg-accent text-black font-bold'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  {size.toUpperCase()}
                </button>
              ))}
            </div>

            {/* Copy button */}
            {lyricsText && (
              <button
                onClick={handleCopy}
                title="Copy Lyrics"
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white transition-colors"
              >
                {copied ? <Check className="w-4 h-4 text-accent" /> : <Copy className="w-4 h-4" />}
              </button>
            )}

            {/* Close button */}
            <button
              onClick={() => setShowLyrics(false)}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-400 hover:text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Lyrics Content Body */}
        <div className="flex-1 overflow-y-auto p-6 sm:p-10 text-center select-text custom-scrollbar">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-gray-400">
              <Loader2 className="w-8 h-8 animate-spin text-accent" />
              <p className="text-sm">Fetching lyrics...</p>
            </div>
          ) : syncedLines.length > 0 ? (
            <div className="max-w-xl mx-auto space-y-6">
              <div className={`${getFontSizeClass()} font-sans tracking-wide space-y-4`}>
                {syncedLines.map((line, idx) => renderLine(line, idx))}
              </div>

              <p className="text-[11px] text-gray-500">
                {lyricsSynced
                  ? 'Synced to playback — words highlight in time with the music'
                  : 'Approximate timing • click a line to jump'}
              </p>

              {copyright && (
                <div className="pt-4 border-t border-white/10 text-xs text-gray-500 font-mono">
                  {copyright}
                </div>
              )}
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-gray-400">
              <div className="w-14 h-14 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-gray-500">
                <Music2 className="w-7 h-7" />
              </div>
              <h4 className="text-base font-semibold text-gray-200">Lyrics not available</h4>
              <p className="text-xs text-gray-500 max-w-sm">
                We couldn't retrieve official lyrics for "{currentSong.title}".
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
