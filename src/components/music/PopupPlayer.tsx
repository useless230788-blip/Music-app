import React, { useState, useEffect, useRef, useMemo, type CSSProperties } from 'react';
import {
  ChevronDown,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Heart,
  Volume2,
  VolumeX,
  ListMusic,
  Mic2,
  Radio,
  RefreshCw,
  Sliders,
  Check,
  Music2,
  Share2,
  Plus,
  Download,
  Loader2,
  Airplay,
  Disc3,
} from 'lucide-react';
import { usePlayer } from '@/context/player-context';
import { QualitySetting, Song } from '@/lib/music/types';
import { downloadSongFile } from '@/lib/music/download';
import { buildSongShareUrl } from '@/lib/music/share';
import {
  DEFAULT_PALETTE,
  extractPalette,
  getCachedPalette,
  paletteToCssVars,
  type ArtworkPalette,
} from '@/lib/music/artwork-theme';
import { usePlayerVisualizer } from './usePlayerVisualizer';
import { Marquee } from './Marquee';
import { QueueList } from './QueueList';
import './popup-player.css';
import { buildSyncedLyricLines, findActiveLyricLineIndex, type LyricsApiResponse } from '@/lib/music/lyrics-sync';

interface PopupPlayerProps {
  onNavigateToArtist?: (artistId: string) => void;
  onNavigateToAlbum?: (albumId: string) => void;
}

export const PopupPlayer: React.FC<PopupPlayerProps> = ({
  onNavigateToArtist,
  onNavigateToAlbum,
}) => {
  const {
    currentSong,
    isPlaying,
    currentTime,
    duration,
    buffered,
    volume,
    isMuted,
    queue,
    queueIndex,
    repeatMode,
    isShuffled,
    quality,
    isLoadingSong,
    showPopupPlayer,
    popupTab,
    radioStatus,
    radioSeed,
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
    setShowPopupPlayer,
    setPopupTab,
    playFromQueue,
    refreshRadio,
    createUserPlaylist,
    addSongToUserPlaylist,
    userPlaylists,
    getAudioElement,
    removeFromQueue,
    moveInQueue,
  } = usePlayer();

  const activeTab = popupTab;
  const setActiveTab = setPopupTab;
  const [lyricsData, setLyricsData] = useState<LyricsApiResponse | null>(null);
  const [isLoadingLyrics, setIsLoadingLyrics] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [showPlaylistMenu, setShowPlaylistMenu] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');
  const [copySuccess, setCopySuccess] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);

  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const lyricsLineRefs = useRef<(HTMLParagraphElement | null)[]>([]);
  const barsCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const ambientRef = useRef<HTMLDivElement | null>(null);
  const [palette, setPalette] = useState<ArtworkPalette>(DEFAULT_PALETTE);
  const [canCast, setCanCast] = useState(false);
  const [artFailed, setArtFailed] = useState(false);

  // ---- artwork-driven theme ------------------------------------------------
  // The previous palette stays on screen until the next one is ready, so the
  // theme cross-fades (CSS) instead of flashing while artwork loads.
  const artworkUrl = currentSong?.image || '';
  useEffect(() => {
    if (!showPopupPlayer) return;
    if (!artworkUrl) {
      setPalette(DEFAULT_PALETTE);
      return;
    }
    const cached = getCachedPalette(artworkUrl);
    if (cached !== undefined) {
      setPalette(cached ?? DEFAULT_PALETTE);
      return;
    }
    let cancelled = false;
    extractPalette(artworkUrl).then((p) => {
      if (!cancelled) setPalette(p ?? DEFAULT_PALETTE);
    });
    return () => {
      cancelled = true;
    };
  }, [artworkUrl, showPopupPlayer]);

  useEffect(() => {
    setArtFailed(false);
  }, [artworkUrl]);

  // AirPlay / Remote Playback button only when the browser really supports it.
  useEffect(() => {
    if (!showPopupPlayer) return;
    const a = getAudioElement() as (HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void }) | null;
    setCanCast(!!a && (typeof a.webkitShowPlaybackTargetPicker === 'function' || typeof a.remote?.prompt === 'function'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPopupPlayer]);

  // ---- swipe the artwork: left = next, right = previous -------------------------
  const artWrapRef = useRef<HTMLDivElement | null>(null);
  const swipe = useRef({ x0: 0, y0: 0, t0: 0, dx: 0, lock: '' as '' | 'h' | 'v', id: -1, moved: false });
  const resetArt = () => {
    const el = artWrapRef.current;
    if (!el) return;
    el.style.transition = 'transform 260ms cubic-bezier(0.2,0.7,0.2,1), opacity 260ms';
    el.style.transform = '';
    el.style.opacity = '';
  };
  const onArtDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    swipe.current = { x0: e.clientX, y0: e.clientY, t0: performance.now(), dx: 0, lock: '', id: e.pointerId, moved: false };
  };
  const onArtMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sw = swipe.current;
    if (sw.id !== e.pointerId) return;
    const dx = e.clientX - sw.x0;
    const dy = e.clientY - sw.y0;
    if (!sw.lock && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      sw.lock = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
      if (sw.lock === 'h') e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (sw.lock !== 'h') return;
    sw.dx = dx;
    sw.moved = true;
    const el = artWrapRef.current;
    if (el) {
      el.style.transition = 'none';
      el.style.transform = `translateX(${dx}px) rotate(${dx / 40}deg)`;
      el.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 420));
    }
  };
  const onArtUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const sw = swipe.current;
    if (sw.id !== e.pointerId) return;
    sw.id = -1;
    if (sw.lock !== 'h') return;
    const dt = Math.max(1, performance.now() - sw.t0);
    const velocity = sw.dx / dt; // px/ms
    const commit = Math.abs(sw.dx) > 80 || (Math.abs(velocity) > 0.5 && Math.abs(sw.dx) > 30);
    if (!commit) {
      resetArt();
      return;
    }
    const dir = sw.dx < 0 ? -1 : 1;
    const el = artWrapRef.current;
    if (el) {
      el.style.transition = 'transform 200ms ease-in, opacity 200ms';
      el.style.transform = `translateX(${dir * 120}%) rotate(${dir * 8}deg)`;
      el.style.opacity = '0';
    }
    if (dir < 0) nextTrack();
    else prevTrack();
    window.setTimeout(() => {
      const w = artWrapRef.current;
      if (!w) return;
      w.style.transition = 'none';
      w.style.transform = `translateX(${-dir * 40}px)`;
      w.style.opacity = '0';
      requestAnimationFrame(() => requestAnimationFrame(resetArt));
    }, 210);
  };
  // Swallow the click that follows a drag so it never triggers anything underneath.
  const onArtClickCapture = (e: React.MouseEvent) => {
    if (swipe.current.moved) {
      e.stopPropagation();
      e.preventDefault();
      swipe.current.moved = false;
    }
  };

  const vizMode = usePlayerVisualizer({
    active: !!showPopupPlayer && !!currentSong,
    isPlaying,
    songKey: currentSong?.id || '',
    palette,
    getAudio: getAudioElement,
    barsCanvas: barsCanvasRef,
    bgCanvas: bgCanvasRef,
    ambientEl: ambientRef,
    layoutKey: activeTab,
  });

  // Close popup on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showPopupPlayer) {
        setShowPopupPlayer(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showPopupPlayer, setShowPopupPlayer]);

  // Fetch lyrics when lyrics tab is open or song changes
  useEffect(() => {
    if (!currentSong || !showPopupPlayer) return;

    if (activeTab === 'lyrics') {
      setIsLoadingLyrics(true);
      const lyricsId = currentSong.lyrics_id || currentSong.id;
      fetch(`/api/lyrics/${lyricsId}`)
        .then((res) => {
          if (!res.ok) throw new Error('Lyrics not available');
          return res.json();
        })
        .then((data) => {
          setLyricsData(data);
          setIsLoadingLyrics(false);
        })
        .catch(() => {
          setLyricsData(null);
          setIsLoadingLyrics(false);
        });
    }
  }, [currentSong, activeTab, showPopupPlayer]);

  // The effective playback position: while the user is actively dragging the
  // scrub handle we show the drag position instead of the (laggier) real
  // currentTime, so the thumb tracks the finger/cursor exactly.
  const effectiveTime = isScrubbing ? scrubTime : currentTime;

  // Synced lyrics: real per-line timestamps when the catalog has them,
  // otherwise lines spread evenly across the song's duration.
  const { lines: syncedLyricLines, synced: lyricsSynced } = useMemo(
    () => buildSyncedLyricLines(lyricsData, duration),
    [lyricsData, duration],
  );
  const activeLyricLineIndex = useMemo(
    () => findActiveLyricLineIndex(syncedLyricLines, effectiveTime),
    [syncedLyricLines, effectiveTime],
  );

  // Auto-scroll the active lyric line to the center of the panel.
  useEffect(() => {
    if (activeTab !== 'lyrics' || activeLyricLineIndex < 0) return;
    const el = lyricsLineRefs.current[activeLyricLineIndex];
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeLyricLineIndex, activeTab]);

  if (!showPopupPlayer || !currentSong) return null;

  const formatTime = (secs: number) => {
    if (isNaN(secs) || secs < 0) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handleSeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setScrubTime(val);
    seek(val);
  };

  const handleShare = async () => {
    const shareText = `Listening to "${currentSong.title}" by ${currentSong.primary_artists || currentSong.singers} on Elite Music!`;
    const shareUrl = buildSongShareUrl(currentSong);
    if (navigator.share) {
      try {
        await navigator.share({ title: currentSong.title, text: shareText, url: shareUrl });
        return;
      } catch {
        // Fall through to clipboard copy if the user cancels or the Web
        // Share API isn't fully supported (e.g. desktop Chrome).
      }
    }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(`${shareText} ${shareUrl}`);
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2500);
    }
  };

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadSongFile(currentSong);
    } catch (err) {
      console.error('Download failed:', err);
    } finally {
      setDownloading(false);
    }
  };

  const handleCreateAndAdd = () => {
    if (!newPlaylistTitle.trim() || !currentSong) return;
    const pl = createUserPlaylist(newPlaylistTitle.trim());
    addSongToUserPlaylist(pl.id, currentSong);
    setNewPlaylistTitle('');
    setShowPlaylistMenu(false);
  };

  const handleCast = async () => {
    const a = getAudioElement() as (HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void }) | null;
    if (!a) return;
    try {
      if (typeof a.webkitShowPlaybackTargetPicker === 'function') a.webkitShowPlaybackTargetPicker();
      else await a.remote?.prompt();
    } catch {
      // user dismissed the picker or no devices available
    }
  };

  // Ask each CDN for a large rendition of the thumbnail (the original URL is
  // used automatically if the large one fails to load).
  const hiRes = (url: string) => {
    if (/\d{2,4}x\d{2,4}\./.test(url)) return url.replace(/(\d{2,4})x(\d{2,4})(?=\.)/, '500x500'); // JioSaavn
    if (/googleusercontent\.com|ggpht\.com/.test(url)) {
      return url.replace(/=w\d+-h\d+[^?]*$/, '=w800-h800-l90-rj').replace(/=s\d+[^?]*$/, '=s800'); // YT Music
    }
    if (/i\.ytimg\.com\/vi\//.test(url)) return url.replace(/\/(default|mqdefault|hqdefault|sddefault)\.jpg/, '/maxresdefault.jpg');
    return url;
  };
  const FALLBACK_ART = 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=500&auto=format&fit=crop&q=80';
  const baseArt = currentSong.image || FALLBACK_ART;
  const artSrc = artFailed ? baseArt : hiRes(baseArt);
  const rootStyle = paletteToCssVars(palette) as CSSProperties;
  const tabIndex = activeTab === 'player' ? 0 : activeTab === 'lyrics' ? 1 : 2;
  const volumeValue = isMuted ? 0 : volume;

  const progressPercent = duration > 0 ? (effectiveTime / duration) * 100 : 0;
  const bufferedPercent = duration > 0 ? (buffered / duration) * 100 : 0;
  const liked = isLiked(currentSong.id);

  return (
    <div id="popup-player-overlay" className="ep-root" style={rootStyle}>
      {/* Cinematic, audio-reactive background (transform/opacity only) */}
      <div className="ep-bg" ref={ambientRef} aria-hidden="true">
        <div className="ep-ambient" />
        <div className="ep-ambient-hi" />
        <div className="ep-ribbon ep-ribbon-a" />
        <div className="ep-ribbon ep-ribbon-b" />
        <div className="ep-streak" />
        <div className="ep-streak" />
        <div className="ep-streak" />
        <canvas ref={bgCanvasRef} className="ep-particles" />
      </div>

      <div id="popup-player-modal" className="ep-shell" role="dialog" aria-label="Now playing">
        {/* Header */}
        <header className="ep-header">
          <button
            id="popup-player-minimize-btn"
            onClick={() => setShowPopupPlayer(false)}
            className="ep-iconbtn ep-minimize"
            title="Minimize to bottom player bar"
            aria-label="Minimize player"
          >
            <ChevronDown className="w-6 h-6" />
          </button>

          <div className="ep-heading">
            <span className="ep-heading-top">
              {activeTab === 'upnext' ? 'Up Next' : activeTab === 'lyrics' ? 'Lyrics' : 'Now Playing'}
            </span>
            {currentSong.album && activeTab === 'player' && <span className="ep-heading-sub"><Marquee>{currentSong.album}</Marquee></span>}
          </div>

          <div className="ep-actions">
            <div className="ep-quality">
              <button
                id="popup-player-quality-btn"
                onClick={() => setShowQualityMenu(!showQualityMenu)}
                className="ep-quality-btn"
                title="Select Audio Quality"
                aria-haspopup="menu"
                aria-expanded={showQualityMenu}
              >
                <Sliders className="w-3 h-3" />
                <span>{quality.replace('kbps', 'k')}</span>
              </button>

              {showQualityMenu && (
                <div className="ep-menu" role="menu">
                  <div className="ep-menu-title">Streaming Quality</div>
                  {(['320kbps', '160kbps', '96kbps'] as QualitySetting[]).map((q) => (
                    <button
                      key={q}
                      role="menuitemradio"
                      aria-checked={quality === q}
                      onClick={() => {
                        setQuality(q);
                        setShowQualityMenu(false);
                      }}
                      className="ep-menu-item"
                    >
                      <span>
                        {q === '320kbps' ? 'Lossless HD (320k)' : q === '160kbps' ? 'High (160k)' : 'Normal (96k)'}
                      </span>
                      {quality === q && <Check className="w-3.5 h-3.5" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Content */}
        <main className="ep-main custom-scrollbar">
          {/* 1. NOW PLAYING */}
          {activeTab === 'player' && (
            <div key="player" className="ep-view ep-now">
              <div className="ep-stage">
                <canvas ref={barsCanvasRef} className="ep-bars" aria-hidden="true" data-viz={vizMode} />
                <div className="ep-vinyl" data-spin={isPlaying} aria-hidden="true" />
                <div
                  ref={artWrapRef}
                  className="ep-art"
                  data-playing={isPlaying}
                  onPointerDown={onArtDown}
                  onPointerMove={onArtMove}
                  onPointerUp={onArtUp}
                  onPointerCancel={onArtUp}
                  onClickCapture={onArtClickCapture}
                >
                  <img
                    key={currentSong.id}
                    src={artSrc}
                    alt={currentSong.title}
                    referrerPolicy="no-referrer"
                    decoding="async"
                    draggable={false}
                    onError={() => setArtFailed(true)}
                  />
                  {isLoadingSong && (
                    <div className="ep-art-loading">
                      <div className="ep-spinner" />
                    </div>
                  )}
                </div>
              </div>

              <div className="ep-info-col">
                <div className="ep-meta">
                  <div className="ep-meta-text">
                    <div className="ep-title-row">
                      <h2 id="popup-song-title" className="ep-title" title={currentSong.title}>
                        <Marquee>{currentSong.title}</Marquee>
                      </h2>
                    </div>

                    <div className="ep-artist-row">
                    {currentSong.explicit && <span className="ep-explicit" title="Explicit">E</span>}
                    <p className="ep-artist">
                      <Marquee>
                      {onNavigateToArtist && currentSong.singers ? (
                        <button
                          onClick={() => {
                            setShowPopupPlayer(false);
                            if (currentSong.primary_artists) {
                              // Find primary artist or trigger search
                            }
                          }}
                        >
                          {currentSong.primary_artists || currentSong.singers}
                        </button>
                      ) : (
                        currentSong.primary_artists || currentSong.singers
                      )}
                      {currentSong.album && <span className="ep-album"> • {currentSong.album}</span>}
                      </Marquee>
                    </p>
                    </div>
                  </div>

                  <div className="ep-meta-actions">
                    <button
                      id="popup-player-like-btn"
                      onClick={() => toggleLike(currentSong)}
                      className="ep-iconbtn ep-like"
                      data-on={liked}
                      title={liked ? 'Remove from favorites' : 'Add to favorites'}
                      aria-pressed={liked}
                      aria-label={liked ? 'Remove from favorites' : 'Add to favorites'}
                    >
                      <Heart className="w-5 h-5" />
                    </button>

                  </div>
                </div>

              </div>
            </div>
          )}

          {/* 2. LYRICS */}
          {activeTab === 'lyrics' && (
            <div key="lyrics" className="ep-view ep-fill">
              <div className="ep-lyrics">
                {isLoadingLyrics ? (
                  <div className="ep-empty">
                    <div className="ep-spinner" style={{ margin: '0 auto 12px' }} />
                    <small>Fetching lyrics...</small>
                  </div>
                ) : syncedLyricLines.length > 0 ? (
                  <div id="popup-lyrics-scroll" ref={lyricsScrollRef} className="ep-lyrics-scroll">
                    <div className="ep-lyrics-lines">
                      {syncedLyricLines.map((line, idx) => (
                        <p
                          key={idx}
                          ref={(el) => {
                            lyricsLineRefs.current[idx] = el;
                          }}
                          onClick={() => duration > 0 && seek(Math.min(line.start, duration))}
                          className="ep-lyric"
                          data-state={
                            idx === activeLyricLineIndex ? 'active' : idx < activeLyricLineIndex ? 'past' : 'next'
                          }
                        >
                          {line.text}
                        </p>
                      ))}
                    </div>
                    <p className="ep-lyrics-foot">
                      {lyricsSynced ? 'Synced to playback' : 'Approximate timing • tap a line to jump'}
                    </p>
                    {lyricsData?.copyright && <p className="ep-lyrics-foot">{lyricsData.copyright}</p>}
                  </div>
                ) : (
                  <div className="ep-empty">
                    <Mic2 className="w-10 h-10" />
                    <strong>No lyrics found for this song</strong>
                    <small>Enjoy the instrumental vibe!</small>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. UP NEXT (radio) */}
          {activeTab === 'upnext' && (
            <div key="upnext" className="ep-view ep-fill">
              <div className="ep-queue">
                <div className="ep-queue-head">
                  <div className="ep-queue-title">
                    <h3>
                      <Radio className="w-5 h-5" />
                      <Marquee>Radio · {(radioSeed || currentSong).title}</Marquee>
                    </h3>
                    <p>
                      {radioStatus === 'loading'
                        ? 'Getting recommendations from YouTube Music…'
                        : radioStatus === 'error'
                          ? "Couldn't load recommendations."
                          : `${Math.max(0, queue.length - 1)} songs recommended for this track`}
                    </p>
                  </div>
                  <button
                    id="upnext-refresh-btn"
                    onClick={refreshRadio}
                    disabled={radioStatus === 'loading'}
                    title="Regenerate from the current song"
                    aria-label="Regenerate recommendations"
                    className="ep-iconbtn"
                    style={{ background: 'rgb(255 255 255 / 0.08)' }}
                  >
                    <RefreshCw className={`w-4 h-4 ${radioStatus === 'loading' ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                <QueueList
                  queue={queue}
                  queueIndex={queueIndex}
                  isPlaying={isPlaying}
                  onPlay={playFromQueue}
                  onRemove={removeFromQueue}
                  onMove={moveInQueue}
                  formatTime={formatTime}
                  before={
                    <>
                      {radioStatus === 'loading' && queue.length <= 1 &&
                    Array.from({ length: 8 }).map((_, i) => <div key={i} className="ep-skeleton" />)}

                  {radioStatus === 'error' && queue.length <= 1 && (
                    <div className="ep-empty">
                      <Music2 className="w-8 h-8" />
                      <small>Couldn't load recommendations for this song.</small>
                      <button onClick={refreshRadio} className="ep-btn-solid" style={{ marginTop: 12, padding: '0 18px' }}>
                        Try again
                      </button>
                    </div>
                  )}
                    </>
                  }
                  after={
                    <>
                      {radioStatus === 'ready' && queue.length > 1 && (
                    <p className="ep-queue-foot">More songs are added automatically as you listen.</p>
                  )}
                    </>
                  }
                />
              </div>
            </div>
          )}
        </main>

        {/* Timeline & controls */}
        <footer className="ep-dock">
          <div className="ep-dock-inner">
            <div className="ep-progress">
              <div ref={progressBarRef} id="popup-scrub-bar" className="ep-scrub" data-active={isScrubbing}>
                <div className="ep-rail">
                  <div className="ep-buffer" style={{ width: `${bufferedPercent}%` }} />
                  <div className="ep-played" style={{ width: `${progressPercent}%` }} />
                </div>
                <div className="ep-thumb" style={{ left: `${progressPercent}%` }} />
                <input
                  id="popup-scrub-input"
                  type="range"
                  min={0}
                  max={duration || 100}
                  step="any"
                  value={effectiveTime}
                  onChange={handleSeekChange}
                  onMouseDown={() => setIsScrubbing(true)}
                  onMouseUp={() => setIsScrubbing(false)}
                  onTouchStart={() => setIsScrubbing(true)}
                  onTouchEnd={() => setIsScrubbing(false)}
                  onTouchCancel={() => setIsScrubbing(false)}
                  onBlur={() => setIsScrubbing(false)}
                  aria-label="Seek"
                />
              </div>
              <div className="ep-times">
                <span>{formatTime(effectiveTime)}</span>
                <span>{formatTime(duration)}</span>
              </div>
            </div>

            <div className="ep-controls">
              <div className="ep-side">
                <button
                  id="popup-shuffle-btn"
                  onClick={toggleShuffle}
                  className="ep-iconbtn"
                  data-on={isShuffled}
                  title={isShuffled ? 'Shuffle On' : 'Shuffle Off'}
                  aria-label="Shuffle"
                  aria-pressed={isShuffled}
                >
                  <Shuffle className="w-[18px] h-[18px]" />
                </button>
                <button
                  id="popup-repeat-btn"
                  onClick={() => {
                    if (repeatMode === 'off') setRepeatMode('all');
                    else if (repeatMode === 'all') setRepeatMode('one');
                    else setRepeatMode('off');
                  }}
                  className="ep-iconbtn"
                  data-on={repeatMode !== 'off'}
                  title={`Repeat: ${repeatMode}`}
                  aria-label={`Repeat: ${repeatMode}`}
                >
                  {repeatMode === 'one' ? <Repeat1 className="w-[18px] h-[18px]" /> : <Repeat className="w-[18px] h-[18px]" />}
                </button>
              </div>

              <div className="ep-center">
                <button id="popup-prev-track-btn" onClick={prevTrack} className="ep-skip" title="Previous Track" aria-label="Previous track">
                  <SkipBack className="w-6 h-6 fill-current" />
                </button>

                <button
                  id="popup-play-pause-btn"
                  onClick={togglePlay}
                  disabled={isLoadingSong}
                  className="ep-play"
                  data-playing={isPlaying}
                  title={isPlaying ? 'Pause' : 'Play'}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  <Play className="i-play w-7 h-7 fill-current" />
                  <Pause className="i-pause w-7 h-7 fill-current" />
                  {isLoadingSong && <div className="ep-spinner" />}
                </button>

                <button id="popup-next-track-btn" onClick={nextTrack} className="ep-skip" title="Next Track (Autoplay genre)" aria-label="Next track">
                  <SkipForward className="w-6 h-6 fill-current" />
                </button>
              </div>

              <div className="ep-side right">
                <div className="ep-vol">
                  <button
                    id="popup-volume-btn"
                    onClick={toggleMute}
                    className="ep-iconbtn"
                    title={isMuted ? 'Unmute' : 'Mute'}
                    aria-label={isMuted ? 'Unmute' : 'Mute'}
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="w-[18px] h-[18px]" style={{ color: '#ff8a8a' }} />
                    ) : (
                      <Volume2 className="w-[18px] h-[18px]" />
                    )}
                  </button>
                  <span className="ep-vol-slider">
                    <input
                      id="popup-volume-slider"
                      type="range"
                      min="0"
                      max="1"
                      step="0.01"
                      value={volumeValue}
                      onChange={(e) => setVolume(parseFloat(e.target.value))}
                      style={{ ['--v' as string]: `${volumeValue * 100}%` } as CSSProperties}
                      title="Volume"
                      aria-label="Volume"
                    />
                  </span>
                </div>
              </div>
            </div>

            <div className="ep-util">
              <button
                id="tab-btn-lyrics"
                onClick={() => setActiveTab(activeTab === 'lyrics' ? 'player' : 'lyrics')}
                className="ep-util-btn"
                data-on={activeTab === 'lyrics'}
                title="Lyrics"
                aria-label="Lyrics"
                aria-pressed={activeTab === 'lyrics'}
              >
                <Mic2 className="w-[18px] h-[18px]" />
              </button>
              <button
                id="tab-btn-upnext"
                onClick={() => setActiveTab(activeTab === 'upnext' ? 'player' : 'upnext')}
                className="ep-util-btn"
                data-on={activeTab === 'upnext'}
                title="Up Next"
                aria-label="Up Next"
                aria-pressed={activeTab === 'upnext'}
              >
                {radioStatus === 'loading' ? <Loader2 className="w-[18px] h-[18px] animate-spin" /> : <ListMusic className="w-[18px] h-[18px]" />}
                {queue.length > 1 && <span className="ep-badge tabular">{queue.length - 1}</span>}
              </button>
              <button
                id="tab-btn-player"
                onClick={() => setActiveTab('player')}
                className="ep-util-btn"
                data-on={activeTab === 'player'}
                title="Now Playing"
                aria-label="Now Playing"
                aria-pressed={activeTab === 'player'}
              >
                <Disc3 className="w-[18px] h-[18px]" />
              </button>
              <button
                id="popup-player-add-playlist-btn"
                onClick={() => setShowPlaylistMenu(!showPlaylistMenu)}
                className="ep-util-btn"
                data-on={showPlaylistMenu}
                title="Add to playlist"
                aria-label="Add to playlist"
                aria-haspopup="dialog"
                aria-expanded={showPlaylistMenu}
              >
                <Plus className="w-[18px] h-[18px]" />
              </button>
              {!currentSong.altId && (
                <button id="popup-player-download-btn" onClick={handleDownload} className="ep-util-btn" title="Download MP3" aria-label="Download MP3">
                  {downloading ? <Loader2 className="w-[18px] h-[18px] animate-spin" /> : <Download className="w-[18px] h-[18px]" />}
                </button>
              )}
              {canCast && (
                <button id="popup-player-cast-btn" onClick={handleCast} className="ep-util-btn" title="Audio output / cast" aria-label="Audio output">
                  <Airplay className="w-[18px] h-[18px]" />
                </button>
              )}
              <button id="popup-player-share-btn" onClick={handleShare} className="ep-util-btn" title="Share song" aria-label="Share song">
                <Share2 className="w-[18px] h-[18px]" />
                {copySuccess && <span className="ep-toast ep-toast-up">Link Copied!</span>}
              </button>
            </div>
          </div>
        </footer>

        {showPlaylistMenu && (
          <>
            <button className="ep-scrim" aria-label="Close" onClick={() => setShowPlaylistMenu(false)} />
            <div className="ep-sheet" role="dialog" aria-label="Add to playlist">
              <div className="ep-sheet-grab" aria-hidden="true" />
              <div className="ep-menu-title">Add to Playlist</div>
              <div className="ep-playlist-list">
                {userPlaylists.map((pl) => (
                  <button
                    key={pl.id}
                    className="ep-menu-item"
                    onClick={() => {
                      addSongToUserPlaylist(pl.id, currentSong);
                      setShowPlaylistMenu(false);
                    }}
                  >
                    <span className="truncate">{pl.title}</span>
                  </button>
                ))}
              </div>
              <div className="ep-playlist-form">
                <input
                  type="text"
                  placeholder="New playlist name..."
                  value={newPlaylistTitle}
                  onChange={(e) => setNewPlaylistTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleCreateAndAdd()}
                  className="ep-input"
                />
                <button onClick={handleCreateAndAdd} className="ep-btn-solid">
                  Create & Add
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
