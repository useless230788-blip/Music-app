import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { Song, QualitySetting, RepeatMode, UserPlaylist } from '@/lib/music/types';
import { fetchRadio, RADIO_SIZE } from '@/lib/music/radio';
import { notify } from '@/lib/music/notify';
import {
  recordComplete,
  recordLike,
  recordPlayStart,
  recordReplay,
  recordSkip,
  seedFromLibrary,
} from '@/lib/music/embeat-recommender';
import {
  enableAudioSession,
  installBackgroundGuards,
  installWakeLockVisibilityHandler,
  releaseWakeLock,
  requestWakeLock,
  setMediaMetadata,
  setMediaPlaybackState,
  setMediaPosition,
  setupMediaSession,
  registerMediaSessionHandlers,
  startSessionAnchor,
  stopSessionAnchor,
  MediaControls,
} from '@/lib/music/background-playback';

export type RadioStatus = 'idle' | 'loading' | 'ready' | 'error';
export type PopupTab = 'player' | 'lyrics' | 'upnext';

interface PlayerContextType {
  currentSong: Song | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  volume: number;
  isMuted: boolean;
  queue: Song[];
  queueIndex: number;
  repeatMode: RepeatMode;
  isShuffled: boolean;
  quality: QualitySetting;
  likedSongs: Song[];
  userPlaylists: UserPlaylist[];
  history: Song[];
  showLyrics: boolean;
  isLoadingSong: boolean;
  showPopupPlayer: boolean;
  popupTab: PopupTab;
  /** State of the auto-generated (YouTube Music radio) playlist. */
  radioStatus: RadioStatus;
  /** The song the current radio was generated from. */
  radioSeed: Song | null;

  // Actions
  playSong: (song: Song, newQueue?: Song[], openPopup?: boolean) => Promise<void>;
  togglePlay: () => void;
  nextTrack: () => void;
  prevTrack: () => void;
  seek: (time: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setRepeatMode: (mode: RepeatMode) => void;
  toggleShuffle: () => void;
  setQuality: (quality: QualitySetting) => void;
  toggleLike: (song: Song) => void;
  isLiked: (songId: string) => boolean;
  /** Insert a song right after the current one ("Play next"). */
  addToQueue: (song: Song) => void;
  /** Jump to a song inside the current auto-generated playlist (keeps the list). */
  playFromQueue: (index: number) => void;
  /** Rebuild the auto-generated playlist from the song that is playing now. */
  refreshRadio: () => void;
  /** Remove an upcoming/past row from the queue (never the song that is playing). */
  removeFromQueue: (index: number) => void;
  /** Move a row to a new position (the playing song is never moved). */
  moveInQueue: (from: number, to: number) => void;
  setShowLyrics: (val: boolean) => void;
  setShowPopupPlayer: (val: boolean) => void;
  /** Read-only handle to the single shared <audio> element (UI visualizer / AirPlay use only). */
  getAudioElement: () => HTMLAudioElement | null;
  setPopupTab: (tab: PopupTab) => void;
  createUserPlaylist: (title: string, description?: string) => UserPlaylist;
  deleteUserPlaylist: (id: string) => void;
  addSongToUserPlaylist: (playlistId: string, song: Song) => void;
  removeSongFromUserPlaylist: (playlistId: string, songId: string) => void;
  importPlaylistFromUrl: (url: string, customTitle?: string) => Promise<UserPlaylist>;
  importSongFromUrl: (url: string) => Promise<Song>;
}

const PlayerContext = createContext<PlayerContextType | null>(null);

const STORAGE_KEYS = {
  LIKED: 'elitemusic_liked_songs_v1',
  HISTORY: 'elitemusic_history_songs_v1',
  PLAYLISTS: 'elitemusic_user_playlists_v1',
  QUALITY: 'elitemusic_quality_v1',
  VOLUME: 'elitemusic_volume_v1',
};

// Backwards compatibility loader
function getStoredItem(key: string, ...fallbackKeys: string[]) {
  if (typeof window === 'undefined') return null;
  try {
    const item = localStorage.getItem(key);
    if (item !== null) return item;
    for (const fallback of fallbackKeys) {
      const val = localStorage.getItem(fallback);
      if (val !== null) return val;
    }
  } catch {
    return null;
  }
  return null;
}

// localStorage can hold stale / hand-edited / corrupt data. Never let that crash the app.
function parseStoredArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as T[]).filter((x) => x && typeof x === 'object') : [];
  } catch {
    return [];
  }
}

function parseStoredVolume(raw: string | null): number {
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.85;
}

function toPlayableSrc(url: string): string {
  if (!url) return '';
  if (url.startsWith('/api/stream')) return url;
  return `/api/stream?url=${encodeURIComponent(url)}`;
}

// --- Secondary-catalog playback engine -------------------------------------
// Songs sourced from the secondary catalog carry an `altId` instead of a
// regular direct-stream URL. Those are played back through the official,
// sanctioned embeddable player for that catalog (loaded lazily, hidden
// off-screen) instead of the plain <audio> element used everywhere else.
const ALT_EMBED_CONTAINER_ID = 'alt-embed-player-host';
const ALT_IFRAME_API_SRC = 'https://www.youtube.com/iframe_api';

let altApiLoadPromise: Promise<void> | null = null;

function loadAltPlayerApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if ((window as any).YT && (window as any).YT.Player) return Promise.resolve();
  if (altApiLoadPromise) return altApiLoadPromise;

  altApiLoadPromise = new Promise((resolve) => {
    const prevReady = (window as any).onYouTubeIframeAPIReady;
    (window as any).onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') prevReady();
      resolve();
    };
    const existing = document.querySelector(`script[src="${ALT_IFRAME_API_SRC}"]`);
    if (!existing) {
      const script = document.createElement('script');
      script.src = ALT_IFRAME_API_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return altApiLoadPromise;
}

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [buffered, setBuffered] = useState<number>(0);
  const [volume, setVolumeState] = useState<number>(() => {
    const saved = getStoredItem(STORAGE_KEYS.VOLUME, 'aurastream_volume_v1', 'jiosaavn_volume_v1');
    return parseStoredVolume(saved);
  });
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [queue, setQueue] = useState<Song[]>([]);
  const [queueIndex, setQueueIndex] = useState<number>(-1);
  const [originalQueue, setOriginalQueue] = useState<Song[]>([]);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [isShuffled, setIsShuffled] = useState<boolean>(false);
  const [quality, setQualityState] = useState<QualitySetting>(() => {
    return (getStoredItem(STORAGE_KEYS.QUALITY, 'aurastream_quality_v1', 'jiosaavn_quality_v1') as QualitySetting) || '320kbps';
  });
  const [likedSongs, setLikedSongs] = useState<Song[]>(() => {
    return parseStoredArray(getStoredItem(STORAGE_KEYS.LIKED, 'aurastream_liked_songs_v1', 'jiosaavn_liked_songs_v1'));
  });

  const [history, setHistory] = useState<Song[]>(() => {
    return parseStoredArray(getStoredItem(STORAGE_KEYS.HISTORY, 'aurastream_history_songs_v1', 'jiosaavn_history_songs_v1'));
  });

  const [userPlaylists, setUserPlaylists] = useState<UserPlaylist[]>(() => {
    return parseStoredArray(getStoredItem(STORAGE_KEYS.PLAYLISTS, 'aurastream_user_playlists_v1', 'jiosaavn_user_playlists_v1'));
  });

  const [showLyrics, setShowLyrics] = useState<boolean>(false);
  const [showPopupPlayer, setShowPopupPlayer] = useState<boolean>(false);
  const [popupTab, setPopupTab] = useState<PopupTab>('player');
  const [isLoadingSong, setIsLoadingSong] = useState<boolean>(false);
  
  // Auto-generated playlist (YouTube Music radio of the playing song)
  const [radioStatus, setRadioStatus] = useState<RadioStatus>('idle');
  const [radioSeed, setRadioSeed] = useState<Song | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentSongRef = useRef<Song | null>(null);
  const queueRef = useRef<Song[]>([]);
  const queueIndexRef = useRef<number>(-1);
  const isShuffledRef = useRef<boolean>(false);
  const radioSeedRef = useRef<Song | null>(null);
  const radioReqRef = useRef<number>(0);
  const radioLoadingRef = useRef<boolean>(false);

  // Secondary-catalog embedded player (see loadAltPlayerApi above)
  const altPlayerRef = useRef<any>(null);
  const altPlayerReadyRef = useRef<boolean>(false);
  const altProgressIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const handleSongEndedRef = useRef<() => void>(() => {});
  // Failed-track recovery: consecutive unplayable songs we auto-skipped (reset when real audio starts).
  const failStreakRef = useRef(0);
  const advanceTrackRef = useRef<() => void>(() => {});
  // Track the currently-loaded alt song + a one-shot retry flag so the YT
  // IFrame onError handler can re-resolve a private/blocked video exactly
  // once before giving up (prevents infinite retry loops).
  const altCurrentSongRef = useRef<Song | null>(null);
  const altRetriedRef = useRef<boolean>(false);
  // Monotonic playback token: incremented at the start of every startPlayback
  // call. The audio cascade captures it and aborts early if the user has
  // since tapped a different song — prevents an old cascade's leftover
  // timer / URL-set from interrupting the new song's playback.
  const playbackSeqRef = useRef<number>(0);
  // True while the multi-URL cascade is actively trying URLs. The permanent
  // <audio> onError handler checks this so it doesn't flip isLoadingSong /
  // isPlaying to false between candidate URL attempts (the cascade manages
  // those transitions itself via its one-shot listeners).
  const cascadeActiveRef = useRef<boolean>(false);

  // Background playback + smart-autoplay bookkeeping
  const wantPlayingRef = useRef<boolean>(false); // does the listener want audio playing?
  const repeatModeRef = useRef<RepeatMode>('off');
  const controlsRef = useRef<MediaControls | null>(null);
  const trackRef = useRef<{ song: Song; finalized: boolean } | null>(null);
  const detailCacheRef = useRef<Map<string, Song>>(new Map());
  const topUpBusyRef = useRef<boolean>(false);

  // Keep refs in sync
  currentSongRef.current = currentSong;
  queueRef.current = queue;
  queueIndexRef.current = queueIndex;
  isShuffledRef.current = isShuffled;
  repeatModeRef.current = repeatMode;

  // Initialize audio element
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.setAttribute('playsinline', '');
    audio.volume = volume;
    audioRef.current = audio;

    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
      if (audio.buffered.length > 0) {
        setBuffered(audio.buffered.end(audio.buffered.length - 1));
      }
    };

    const onLoadedMetadata = () => {
      setDuration(audio.duration || 0);
      setIsLoadingSong(false);
    };

    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsLoadingSong(true);
    const onPlaying = () => {
      failStreakRef.current = 0; // real audio started: any failure streak is over
      setIsLoadingSong(false);
    };

    const onEnded = () => {
      // Use the ref so the *latest* repeat / autoplay settings apply (this
      // listener is registered once, so a direct reference would go stale -
      // which matters most when the screen is off and nobody can tap next).
      handleSongEndedRef.current();
    };

    const onError = (e: Event) => {
      console.warn('Audio playback error encountered:', e);
      // If the multi-URL cascade is mid-flight, let its one-shot handler
      // deal with the error (it will try the next candidate URL). Stepping
      // in here would flip isLoadingSong / isPlaying to false between
      // attempts and cause visible UI flicker.
      if (cascadeActiveRef.current) return;
      setIsLoadingSong(false);
      setIsPlaying(false);
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, []);

  // Initialize secondary-catalog embedded player (hidden, audio-only usage)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    let host = document.getElementById(ALT_EMBED_CONTAINER_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = ALT_EMBED_CONTAINER_ID;
      host.style.position = 'fixed';
      host.style.width = '1px';
      host.style.height = '1px';
      host.style.opacity = '0';
      host.style.pointerEvents = 'none';
      host.style.bottom = '0';
      host.style.left = '0';
      document.body.appendChild(host);
    }
    const mountId = `${ALT_EMBED_CONTAINER_ID}-inner`;
    if (!document.getElementById(mountId)) {
      const inner = document.createElement('div');
      inner.id = mountId;
      host.appendChild(inner);
    }

    loadAltPlayerApi().then(() => {
      if (cancelled) return;
      const YT = (window as any).YT;
      if (!YT || altPlayerRef.current) return;
      altPlayerRef.current = new YT.Player(mountId, {
        height: '0',
        width: '0',
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1 },
        events: {
          onReady: () => {
            altPlayerReadyRef.current = true;
          },
          onStateChange: (e: any) => {
            // 1 = playing, 2 = paused, 0 = ended, 3 = buffering
            if (e.data === 1) {
              failStreakRef.current = 0; // real playback started: failure streak is over
              setIsPlaying(true);
              setIsLoadingSong(false);
              const dur = altPlayerRef.current?.getDuration?.() || 0;
              if (dur) setDuration(dur);
            } else if (e.data === 2) {
              // If the alt (YouTube) player just paused while the page is
              // hidden AND the user still wants music playing, treat it as
              // a background pause and try to resume — same logic the
              // <audio> guard uses. This is what keeps YT-Music sourced
              // tracks going after the screen turns off on Android Chrome.
              if (document.hidden && wantPlayingRef.current) {
                const player = altPlayerRef.current;
                if (player && typeof player.playVideo === 'function') {
                  // Small stagger so an OS-level audio-focus change has a
                  // chance to settle before we re-trigger.
                  setTimeout(() => {
                    if (document.hidden && wantPlayingRef.current) {
                      try {
                        player.playVideo();
                      } catch {
                        /* ignore */
                      }
                    }
                  }, 250);
                }
                return;
              }
              setIsPlaying(false);
            } else if (e.data === 3) {
              setIsLoadingSong(true);
            } else if (e.data === 0) {
              handleSongEndedRef.current();
            }
          },
          onError: (e: any) => {
            // YT IFrame error codes:
            //   2   = invalid video id / param
            //   5   = HTML5 player error
            //   100 = video not found / removed
            //   101 = video not allowed for embedding (private / restricted)
            //   150 = same as 101
            // For 100/101/150 the video is genuinely unplayable from a
            // signed-out embed — try ONE re-resolve via title+artist search
            // before giving up. This is what keeps "private" / region-locked
            // tracks playing instead of silently stalling on the thumbnail.
            const code = e?.data;
            console.warn('Alt (YouTube) playback error:', code);
            setIsLoadingSong(false);
            const cur = altCurrentSongRef.current;
            if (cur && !altRetriedRef.current && (code === 100 || code === 101 || code === 150 || code === 2 || code === 5)) {
              altRetriedRef.current = true;
              setIsLoadingSong(true);
              resolveAltFallbackRef.current(cur).then((retry) => {
                if (retry && retry.altId && retry.altId !== cur.altId) {
                  // Swap to the re-resolved video. currentSong changes so
                  // the UI updates title/artist if the match differs.
                  setCurrentSong(retry);
                  trackRef.current = { song: retry, finalized: false };
                  altCurrentSongRef.current = retry;
                  const player = altPlayerRef.current;
                  if (player && typeof player.loadVideoById === 'function') {
                    try {
                      player.loadVideoById(retry.altId);
                      player.playVideo();
                      return;
                    } catch (err) {
                      console.error('Alt retry loadVideoById failed:', err);
                    }
                  }
                }
                const wanted = wantPlayingRef.current;
                wantPlayingRef.current = false;
                setIsPlaying(false);
                setIsLoadingSong(false);
                recoverFromFailedTrack(cur, wanted);
              }).catch(() => {
                const wanted = wantPlayingRef.current;
                wantPlayingRef.current = false;
                setIsPlaying(false);
                setIsLoadingSong(false);
                recoverFromFailedTrack(cur, wanted);
              });
              return;
            }
            setIsPlaying(false);
            if (cur && (code === 100 || code === 101 || code === 150 || code === 2 || code === 5)) {
              recoverFromFailedTrack(cur, wantPlayingRef.current);
            }
          },
        },
      });
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Poll playback position while an alt-catalog track is active (this
  // player exposes no timeupdate-style event, so we sample it instead).
  useEffect(() => {
    const isAlt = !!currentSong?.altId;
    if (altProgressIntervalRef.current) {
      clearInterval(altProgressIntervalRef.current);
      altProgressIntervalRef.current = null;
    }
    if (isAlt && isPlaying) {
      altProgressIntervalRef.current = setInterval(() => {
        const player = altPlayerRef.current;
        if (!player || typeof player.getCurrentTime !== 'function') return;
        setCurrentTime(player.getCurrentTime() || 0);
        setBuffered(player.getCurrentTime() || 0);
        const dur = player.getDuration?.() || 0;
        if (dur) setDuration(dur);
      }, 500);
    }
    return () => {
      if (altProgressIntervalRef.current) {
        clearInterval(altProgressIntervalRef.current);
        altProgressIntervalRef.current = null;
      }
    };
  }, [currentSong?.altId, isPlaying]);

  // Save changes to localStorage
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.LIKED, JSON.stringify(likedSongs));
  }, [likedSongs]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(history));
  }, [history]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.PLAYLISTS, JSON.stringify(userPlaylists));
  }, [userPlaylists]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.QUALITY, quality);
  }, [quality]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.VOLUME, String(volume));
  }, [volume]);

  // --- Background playback (screen off / browser minimised) ----------------
  const resumePlayback = () => {
    const s = currentSongRef.current;
    if (!s) return;
    if (s.altId) {
      // The secondary embedded (YouTube IFrame) player CAN keep playing in
      // the background on Android Chrome when the page is hidden, as long
      // as the Media Session API is wired up (which it is, below). On iOS
      // Safari the IFrame engine is paused by the OS the moment the tab
      // hides — that's a platform limitation we can't work around here, so
      // we just try playVideo and let the platform decide.
      altPlayerRef.current?.playVideo?.();
      return;
    }
    audioRef.current?.play().catch(() => {});
  };

  // Tell the background guard that *this* pause was the user's choice (so
  // the guard stops trying to auto-resume for a short cooldown window).
  const markUserPause = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const hook = (audio as unknown as { __elitemusic_markUserPause?: () => void }).__elitemusic_markUserPause;
    if (typeof hook === 'function') hook();
  };

  controlsRef.current = {
    play: () => {
      if (!isPlaying) togglePlay();
    },
    pause: () => {
      if (isPlaying) togglePlay();
    },
    next: () => nextTrack(),
    prev: () => prevTrack(),
    seekTo: (t: number) => seek(t),
    seekBy: (d: number) => {
      const cur = currentSongRef.current?.altId
        ? altPlayerRef.current?.getCurrentTime?.() || 0
        : audioRef.current?.currentTime || 0;
      const max = duration || Infinity;
      seek(Math.max(0, Math.min(max, cur + d)));
    },
    stop: () => {
      if (isPlaying) togglePlay();
    },
  };

  useEffect(() => {
    enableAudioSession();
    const cleanupSession = setupMediaSession(() => controlsRef.current!);
    const audio = audioRef.current;
    const cleanupGuards = audio
      ? installBackgroundGuards(audio, {
          isWanted: () => wantPlayingRef.current,
          resume: resumePlayback,
        })
      : () => {};
    const cleanupWakeLockVisibility = installWakeLockVisibilityHandler();
    return () => {
      cleanupSession();
      cleanupGuards();
      cleanupWakeLockVisibility();
      stopSessionAnchor();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Re-assert our handlers + metadata on every song / source change so the
    // notification always reflects the current song and keeps prev/next,
    // whether it plays through <audio> or the YouTube IFrame engine.
    registerMediaSessionHandlers(() => controlsRef.current!);
    setMediaMetadata(currentSong);
  }, [currentSong?.id, currentSong?.altId]);

  // YouTube-sourced songs play in a cross-origin iframe, which would otherwise
  // own the OS media session (showing only its own play/pause/seek controls).
  // Hold the session anchor while such a song is loading/playing; release it
  // for <audio> playback or when playback stops.
  useEffect(() => {
    if (currentSong?.altId && (isPlaying || isLoadingSong)) startSessionAnchor();
    else stopSessionAnchor();
  }, [currentSong?.altId, isPlaying, isLoadingSong]);

  useEffect(() => {
    setMediaPlaybackState(isPlaying);
    if (isPlaying) registerMediaSessionHandlers(() => controlsRef.current!);
    // Hold a screen wake lock while music is playing so the device doesn't
    // doze off and pause audio mid-track. Released on pause so the screen
    // can turn off normally.
    if (isPlaying) {
      requestWakeLock();
    } else {
      releaseWakeLock();
    }
  }, [isPlaying]);

  useEffect(() => {
    setMediaPosition(currentTime, duration);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(currentTime), duration]);

  // --- Recommendation engine: bootstrap from existing likes/history --------
  useEffect(() => {
    seedFromLibrary(likedSongs, history);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close out the track that was playing (completed / skipped) so the engine
  // can learn from it. Safe to call repeatedly - only counts once per play.
  const finalizeTrack = (kind: 'ended' | 'next' | 'switch' | 'back' | 'same') => {
    const t = trackRef.current;
    if (!t || t.finalized) return;
    t.finalized = true;
    if (kind === 'ended') {
      recordComplete(t.song);
      return;
    }
    if (kind === 'same') return;
    const isAlt = !!t.song.altId;
    const pos = isAlt
      ? altPlayerRef.current?.getCurrentTime?.() || 0
      : audioRef.current?.currentTime || 0;
    const dur = isAlt
      ? altPlayerRef.current?.getDuration?.() || 0
      : audioRef.current?.duration || t.song.duration || 0;
    recordSkip(t.song, pos, Number.isFinite(dur) ? dur : 0, kind);
  };

  // --- Auto-generated playlist (YouTube Music radio) -----------------------
  // The ONE source of "what plays next". Whenever the listener starts a song,
  // we ask YouTube Music for that song's radio and fill the list with up to
  // RADIO_SIZE (50) recommended songs - the same "Up Next" YT Music shows.

  const shuffleCopy = (arr: Song[]): Song[] => {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };

  // Build a fresh 50-song radio for `seed` and make it the playlist.
  const loadRadio = async (seed: Song) => {
    const reqId = ++radioReqRef.current;
    radioSeedRef.current = seed;
    radioLoadingRef.current = true;
    setRadioSeed(seed);
    setRadioStatus('loading');
    try {
      const { tracks } = await fetchRadio(seed, { limit: RADIO_SIZE });
      if (reqId !== radioReqRef.current) return; // a newer song took over
      if (tracks.length === 0) throw new Error('empty radio');
      const tail = isShuffledRef.current ? shuffleCopy(tracks) : tracks;
      const next = [seed, ...tail];
      queueRef.current = next;
      queueIndexRef.current = 0;
      setQueue(next);
      setOriginalQueue([seed, ...tracks]);
      setQueueIndex(0);
      radioLoadingRef.current = false;
      setRadioStatus('ready');
    } catch (err) {
      if (reqId !== radioReqRef.current) return;
      console.warn('Radio generation failed:', err);
      radioLoadingRef.current = false;
      setRadioStatus('error');
    }
  };

  // Append more recommendations (radio of the LAST song in the list, minus
  // everything already queued). Returns the songs that were added.
  const extendRadio = async (): Promise<Song[]> => {
    if (topUpBusyRef.current || radioLoadingRef.current) return [];
    const list = queueRef.current;
    const last = list[list.length - 1] || currentSongRef.current;
    if (!last) return [];
    topUpBusyRef.current = true;
    const reqId = radioReqRef.current;
    try {
      const { tracks } = await fetchRadio(last, { limit: RADIO_SIZE, exclude: list });
      if (reqId !== radioReqRef.current || tracks.length === 0) return [];
      const added = isShuffledRef.current ? shuffleCopy(tracks) : tracks;
      queueRef.current = [...queueRef.current, ...added];
      setQueue((prev) => [...prev, ...added]);
      setOriginalQueue((prev) => [...prev, ...tracks]);
      return added;
    } catch (err) {
      console.warn('Radio top-up failed:', err);
      return [];
    } finally {
      topUpBusyRef.current = false;
    }
  };

  // Keep the list topped up a few songs before it runs out, so the next
  // track is already known when the current one ends (important for
  // uninterrupted playback while the screen is off).
  const topUpQueue = () => {
    setTimeout(() => {
      if (repeatModeRef.current === 'all') return;
      const remaining = queueRef.current.length - queueIndexRef.current - 1;
      if (remaining > 5) return;
      void extendRadio();
    }, 1500);
  };

  // Resolve full details for the next song ahead of time (cached).
  const prefetchNext = () => {
    setTimeout(() => {
      const nxt = queueRef.current[queueIndexRef.current + 1];
      if (!nxt || nxt.altId) return;
      if (nxt.media_url && nxt.stream_qualities && nxt.stream_qualities.length > 0) return;
      if (detailCacheRef.current.has(nxt.id)) return;
      fetch(`/api/song/${nxt.id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((detail) => {
          if (detail && detail.media_url) detailCacheRef.current.set(nxt.id, { ...nxt, ...detail });
        })
        .catch(() => {});
    }, 2500);
  };

  // --- Robust playback helpers (the "every song plays" engine) -------------
  // These are the heart of the fix for "thumbnail loads but no music plays".
  // Old behavior: set ONE stream URL, call play(), give up on first error.
  // New behavior: build a cascade of candidate URLs (every quality + the
  // original + the preview), try each via the <audio> element, and only when
  // ALL of them fail do we fall back to the secondary (YouTube Music) catalog
  // by resolving the same song via title+artist search. That fallback is what
  // makes region-locked / "private" / preview-only tracks still play.

  /**
   * Build an ordered, de-duplicated list of every stream URL we can try for
   * a primary-catalog song. Order matters: the user's selected quality first,
   * then the rest high→low bitrate, then the unmodified `media_url` as a
   * last resort. Duplicate URLs (common when the regex in
   * getQualityStreamUrls doesn't match) are skipped so we don't waste time
   * retrying the same broken URL.
   */
  const buildCandidateUrls = useCallback((song: Song): string[] => {
    const urls: string[] = [];
    const seen = new Set<string>();
    const add = (url?: string | null) => {
      if (!url) return;
      const clean = url.replace(/^http:\/\//, 'https://').trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      urls.push(clean);
    };

    if (song.stream_qualities && song.stream_qualities.length > 0) {
      // 1. The user's preferred quality (e.g. 320kbps).
      const preferred = song.stream_qualities.find((q) => q.quality === quality);
      if (preferred) add(preferred.url);
      // 2. Every other quality in descending-bitrate order, plus the
      //    'original' fallback entry that getQualityStreamUrls now appends.
      const order = ['320kbps', '160kbps', '96kbps', '48kbps', '12kbps', 'original'];
      for (const q of order) {
        const found = song.stream_qualities.find((s) => s.quality === q);
        if (found) add(found.url);
      }
      // 3. Any qualities not in the standard list (future-proofing).
      for (const q of song.stream_qualities) add(q.url);
    }
    // 4. Raw media_url as an absolute final fallback.
    add(song.media_url);

    return urls;
  }, [quality]);

  /**
   * Try to play a single URL on the <audio> element. Resolves true if the
   * audio actually starts playing (the `playing` event fires); resolves
   * false on error, abort, or timeout. The timeout is generous because
   * JioSaavn's CDN can take a few seconds to start streaming a 320kbps
   * file, and we'd rather wait than falsely declare failure.
   *
   * Uses one-shot listeners so the permanent onError/onPlaying handlers
   * (which manage isLoading state) stay untouched.
   */
  const tryPlayAudioUrl = useCallback(
    (audio: HTMLAudioElement, srcUrl: string, timeoutMs = 12000): Promise<boolean> => {
      return new Promise((resolve) => {
        let settled = false;
        const cleanup = () => {
          audio.removeEventListener('playing', onPlaying);
          audio.removeEventListener('canplay', onCanPlayThrough);
          audio.removeEventListener('error', onError);
          clearTimeout(timer);
        };
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(ok);
        };
        const onPlaying = () => done(true);
        const onCanPlayThrough = () => {
          // Some browsers fire canplaythrough before playing when the file
          // is fully buffered quickly. Treat it as success.
          done(true);
        };
        const onError = () => done(false);
        const timer = setTimeout(() => done(false), timeoutMs);

        audio.addEventListener('playing', onPlaying);
        audio.addEventListener('canplaythrough', onCanPlayThrough);
        audio.addEventListener('error', onError);

        try {
          audio.src = srcUrl;
          audio.currentTime = 0;
          audio.load();
          const p = audio.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              // play() Promise resolved — audio is loading. We still wait
              // for the `playing` event (or error/timeout) before declaring
              // success, because play() can resolve for a URL that 404s
              // shortly after.
            }).catch(() => done(false));
          }
        } catch {
          done(false);
        }
      });
    },
    []
  );

  /**
   * Try every candidate URL in order until one actually plays. Returns true
   * if any URL succeeded, false if all failed (or if the playback was
   * superseded — `seq` no longer matches `playbackSeqRef.current` — in
   * which case the caller also bails so it doesn't interrupt the newer
   * playback).
   */
  const tryPlayAudioCascade = useCallback(
    async (audio: HTMLAudioElement, urls: string[], seq: number): Promise<boolean> => {
      cascadeActiveRef.current = true;
      try {
        for (const url of urls) {
          // Abort early if the user has tapped another song — an old cascade
          // must never overwrite audio.src after a newer startPlayback has set it.
          if (playbackSeqRef.current !== seq) return false;
          // Route through the /api/stream proxy first (handles CORS + Range
          // requests for seeking). If the proxy itself errors, the cascade
          // moves on to the next candidate URL.
          const proxied = toPlayableSrc(url);
          let ok = await tryPlayAudioUrl(audio, proxied);
          if (playbackSeqRef.current !== seq) return false;
          if (ok) return true;
          // If the proxied attempt failed AND the original URL is different
          // from the proxied form, try the raw URL directly (rarely helps for
          // JioSaavn because of CORS, but harmless and occasionally a CDN is
          // CORS-permissive).
          if (url !== proxied) {
            if (playbackSeqRef.current !== seq) return false;
            ok = await tryPlayAudioUrl(audio, url, 8000);
            if (playbackSeqRef.current !== seq) return false;
            if (ok) return true;
          }
        }
        return false;
      } finally {
        cascadeActiveRef.current = false;
      }
    },
    [tryPlayAudioUrl]
  );

  /**
   * Resolve a primary-catalog song to a secondary-catalog (YouTube Music)
   * Song by searching for the same title+artist. Used in two places:
   *   1. When every JioSaavn stream URL has failed (the "private track"
   *      fallback that makes region-locked / preview-only songs play).
   *   2. When a YT video errors with 101/150 (private/blocked) — we
   *      re-resolve to a different video for the same song.
   * Returns null if no alt match is found. Never throws.
   */
  const resolveAltFallback = useCallback(async (song: Song): Promise<Song | null> => {
    const title = (song.title || '').trim();
    if (!title) return null;
    const artist = (song.primary_artists || song.singers || song.subtitle || '').trim();
    try {
      const params = new URLSearchParams({ title, limit: '5' });
      if (artist) params.set('artist', artist);
      const res = await fetch(`/api/radio?${params.toString()}`);
      if (!res.ok) return null;
      const data = await res.json();
      const tracks: Song[] = Array.isArray(data?.tracks) ? data.tracks : [];
      if (tracks.length === 0) return null;
      // Pick the closest title match to avoid playing a totally different
      // song when the radio returns loosely-related recommendations.
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const target = norm(title);
      const exact = tracks.find((t) => norm(t.title) === target);
      const startsWith = tracks.find((t) => norm(t.title).startsWith(target) || target.startsWith(norm(t.title)));
      return (exact || startsWith || tracks[0]) ?? null;
    } catch (err) {
      console.warn('Alt fallback resolution failed:', err);
      return null;
    }
  }, []);

  // Ref mirror so the YT IFrame onError handler (set up once on mount) can
  // always call the latest resolveAltFallback without stale-closure issues.
  const resolveAltFallbackRef = useRef(resolveAltFallback);
  resolveAltFallbackRef.current = resolveAltFallback;

  /**
   * Wait for the YT IFrame player to be ready (or give up after a timeout).
   * The player is created asynchronously when the IFrame API script loads,
   * and calling loadVideoById before `onReady` has fired silently no-ops.
   */
  const waitForAltPlayerReady = (timeoutMs = 6000): Promise<void> => {
    return new Promise((resolve) => {
      if (altPlayerReadyRef.current && altPlayerRef.current) return resolve();
      const start = Date.now();
      const interval = setInterval(() => {
        if ((altPlayerReadyRef.current && altPlayerRef.current) || Date.now() - start > timeoutMs) {
          clearInterval(interval);
          resolve();
        }
      }, 100);
    });
  };

  /**
   * Play a song through the secondary (YouTube IFrame) engine. Waits for
   * player readiness, sets volume, loads the video, and starts playback.
   * On a hard failure (player never ready / loadVideoById throws), falls
   * back to resolveAltFallback ONCE — the same self-healing logic the YT
   * onError handler uses, but triggered synchronously for the "player not
   * ready" case.
   */
  // A song could not be played on either catalog. Tell the listener and, if
  // they wanted music playing, move on to the next queued song (bounded, so a
  // dead network can never cause an endless skip loop). Only refs are used, so
  // it is safe to call from any (even stale) closure.
  const recoverFromFailedTrack = (song: Song | null, wanted: boolean) => {
    const cur = currentSongRef.current;
    // If the listener already moved on to something else, this failure is obsolete.
    if (song && cur && cur.id !== song.id && (!song.altId || cur.altId !== song.altId)) return;
    const title = song?.title ? `“${song.title}”` : 'This song';
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (offline) {
      notify("You're offline, so this song can't be played right now.", 'error');
      return;
    }
    const hasNext = queueRef.current.length > queueIndexRef.current + 1;
    const canSkip =
      wanted && repeatModeRef.current !== 'one' && hasNext && failStreakRef.current < 3;
    if (canSkip) {
      failStreakRef.current += 1;
      notify(`${title} isn't available right now. Skipping to the next song.`, 'error');
      window.setTimeout(() => advanceTrackRef.current(), 700);
    } else if (failStreakRef.current >= 3) {
      notify("Several songs couldn't be played. Please check your connection and try again.", 'error');
    } else {
      notify(`${title} isn't available right now.`, 'error');
    }
  };

  const playViaAltEngine = useCallback(
    async (song: Song, isRetry = false): Promise<boolean> => {
      if (audioRef.current) audioRef.current.pause();
      setDuration(0);
      setCurrentTime(0);
      // Track the alt song + reset the one-shot retry flag so the YT
      // onError handler can fire its own re-resolve if this video errors
      // asynchronously after loadVideoById returns.
      altCurrentSongRef.current = song;
      altRetriedRef.current = isRetry;

      try {
        await loadAltPlayerApi();
        await waitForAltPlayerReady(6000);
        const player = altPlayerRef.current;
        if (!player || typeof player.loadVideoById !== 'function') {
          throw new Error('alt player not ready');
        }
        player.setVolume(Math.round((isMuted ? 0 : volume) * 100));
        player.loadVideoById(song.altId);
        player.playVideo();
        setIsPlaying(true);
        return true;
      } catch (err) {
        console.error('Alt playback failed:', err);
        // If the player itself failed to load (not an async YT error), try
        // re-resolving once via title+artist search.
        if (!isRetry) {
          const retry = await resolveAltFallbackRef.current(song);
          if (retry && retry.altId && retry.altId !== song.altId) {
            setCurrentSong(retry);
            trackRef.current = { song: retry, finalized: false };
            return await playViaAltEngine(retry, true);
          }
        }
        const wanted = wantPlayingRef.current;
        wantPlayingRef.current = false;
        setIsPlaying(false);
        recoverFromFailedTrack(song, wanted);
        return false;
      } finally {
        setIsLoadingSong(false);
      }
    },
    [isMuted, volume]
  );

  // Start playing `song`.
  //  - mode 'radio': the listener picked this song (from anywhere in the app)
  //    -> the playlist is rebuilt as YouTube Music's radio of this song.
  //  - mode 'keep' : we are moving inside the current auto-generated list
  //    (next / previous / auto-advance / tapping an Up Next row) -> list stays.
  const startPlayback = async (song: Song, mode: 'radio' | 'keep', openPopup: boolean) => {
    if (!song) return;

    // Increment the playback token so any in-flight cascade from a previous
    // song aborts itself instead of overwriting audio.src after we set it.
    const seq = ++playbackSeqRef.current;

    // Learn from the track we are leaving (skip / replay).
    const prevTrack_ = trackRef.current;
    if (prevTrack_ && prevTrack_.song.id === song.id) {
      finalizeTrack('same');
      recordReplay(song);
    } else {
      finalizeTrack('switch');
    }
    wantPlayingRef.current = true;

    setIsLoadingSong(true);

    if (openPopup) {
      setShowPopupPlayer(true);
    }

    let resolvedSong = song;

    // Use details that were prefetched in the background, if any.
    const cachedDetail = detailCacheRef.current.get(song.id);
    if (cachedDetail) {
      resolvedSong = { ...song, ...cachedDetail };
      detailCacheRef.current.delete(song.id);
    }

    // If song does not have media_url, fetch full details (not applicable to
    // secondary-catalog songs - they're already fully resolved from search).
    if (
      !cachedDetail &&
      !song.altId &&
      (!song.media_url || (song.stream_qualities && song.stream_qualities.length === 0))
    ) {
      try {
        const res = await fetch(`/api/song/${song.id}`);
        if (playbackSeqRef.current !== seq) return; // superseded
        if (res.ok) {
          const detail = await res.json();
          if (detail && detail.media_url) {
            resolvedSong = { ...song, ...detail };
          }
        }
      } catch (err) {
        console.error('Failed to fetch song detail:', err);
      }
    }

    const isAlt = !!resolvedSong.altId;

    setCurrentSong(resolvedSong);
    trackRef.current = { song: resolvedSong, finalized: false };
    recordPlayStart(resolvedSong);

    // Update history
    setHistory((prev) => {
      const filtered = prev.filter((s) => s.id !== resolvedSong.id);
      return [resolvedSong, ...filtered].slice(0, 50);
    });

    if (mode === 'radio') {
      const list = queueRef.current;
      const sameSeed =
        radioSeedRef.current?.id === resolvedSong.id && list.length > 1;
      if (sameSeed) {
        // Replaying the song the radio was built from: keep its list.
        const i = list.findIndex((x) => x.id === resolvedSong.id);
        const idx = i >= 0 ? i : 0;
        queueIndexRef.current = idx;
        setQueueIndex(idx);
      } else {
        queueRef.current = [resolvedSong];
        queueIndexRef.current = 0;
        setQueue([resolvedSong]);
        setOriginalQueue([resolvedSong]);
        setQueueIndex(0);
        void loadRadio(resolvedSong);
      }
    } else {
      const list = queueRef.current;
      const i = list.findIndex((x) => x.id === resolvedSong.id);
      if (i >= 0) {
        queueIndexRef.current = i;
        setQueueIndex(i);
      } else {
        const updated = [...list, resolvedSong];
        queueRef.current = updated;
        queueIndexRef.current = updated.length - 1;
        setQueue(updated);
        setOriginalQueue((prev) => [...prev, resolvedSong]);
        setQueueIndex(updated.length - 1);
      }
    }

    topUpQueue();
    prefetchNext();

    if (isAlt) {
      // Secondary-catalog (YouTube Music) playback. Hand off to the
      // dedicated engine which waits for IFrame readiness, handles
      // private/blocked errors by re-resolving, and updates state.
      await playViaAltEngine(resolvedSong);
      return;
    }

    // Regular playback engine: pause the alt engine if it was active.
    if (altPlayerRef.current && typeof altPlayerRef.current.pauseVideo === 'function') {
      altPlayerRef.current.pauseVideo();
    }

    // --- Multi-URL cascade: try every candidate stream URL until one plays.
    // This is the fix for "thumbnail loads but no music plays" — instead of
    // betting everything on a single URL (which 404s for some qualities /
    // regions / preview-only tracks), we try them all in priority order.
    const candidates = buildCandidateUrls(resolvedSong);
    if (candidates.length === 0) {
      // No stream URL at all (rare: song has neither media_url nor
      // stream_qualities). Skip straight to the alt fallback so the user
      // still hears something.
      console.warn('No stream URLs for song, trying alt fallback:', resolvedSong.title);
      if (playbackSeqRef.current !== seq) return;
      const alt = await resolveAltFallback(resolvedSong);
      if (playbackSeqRef.current !== seq) return; // superseded by a newer song
      if (alt) {
        setCurrentSong(alt);
        trackRef.current = { song: alt, finalized: false };
        await playViaAltEngine(alt);
      } else {
        const wantedAtFailure = wantPlayingRef.current;
        wantPlayingRef.current = false;
        setIsPlaying(false);
        setIsLoadingSong(false);
        recoverFromFailedTrack(resolvedSong, wantedAtFailure);
      }
      return;
    }

    const audio = audioRef.current;
    if (!audio) {
      setIsLoadingSong(false);
      return;
    }

    const played = await tryPlayAudioCascade(audio, candidates, seq);
    if (playbackSeqRef.current !== seq) return; // superseded — newer song owns playback now
    if (played) {
      setIsPlaying(true);
      setIsLoadingSong(false);
      return;
    }

    // --- Every JioSaavn URL failed. Fall back to the secondary (YouTube
    // Music) catalog by resolving the same song via title+artist search.
    // This is what makes region-locked / "private" / preview-only tracks
    // still play — the user hears the YT Music version of the same song.
    console.warn('All primary stream URLs failed, falling back to alt source:', resolvedSong.title);
    const altFallback = await resolveAltFallback(resolvedSong);
    if (playbackSeqRef.current !== seq) return; // superseded
    if (altFallback) {
      // Swap currentSong to the alt version so the UI shows the right
      // title/artist/thumbnail for what's actually playing.
      setCurrentSong(altFallback);
      trackRef.current = { song: altFallback, finalized: false };
      // Also patch the queue so the row the user tapped reflects the
      // resolved alt id (prevents a "play this row" loop on re-tap).
      try {
        const q = queueRef.current;
        const idx = queueIndexRef.current;
        if (idx >= 0 && idx < q.length && q[idx].id === resolvedSong.id) {
          const next = [...q];
          next[idx] = altFallback;
          queueRef.current = next;
          setQueue(next);
        }
      } catch {
        /* queue patch is best-effort */
      }
      await playViaAltEngine(altFallback);
      return;
    }

    // Truly nothing playable for this song on either catalog.
    console.error('No playable source found for song:', resolvedSong.title);
    const wantedAtFailure = wantPlayingRef.current;
    wantPlayingRef.current = false;
    setIsPlaying(false);
    setIsLoadingSong(false);
    recoverFromFailedTrack(resolvedSong, wantedAtFailure);
  };

  // Public API: the listener picked a song. `newQueue` (album / playlist /
  // search results the song was tapped in) is intentionally ignored - the
  // playlist is always the auto-generated radio of the song being played.
  const playSong = async (song: Song, _newQueue?: Song[], openPopup: boolean = true) => {
    if (!song) return;
    return startPlayback(song, 'radio', openPopup);
  };

  // Jump to a row of the auto-generated list without regenerating it.
  const playFromQueue = (index: number) => {
    const target = queueRef.current[index];
    if (!target) return;
    if (index === queueIndexRef.current) {
      togglePlay();
      return;
    }
    finalizeTrack('switch');
    void startPlayback(target, 'keep', false);
  };

  // Rebuild the list from whatever is playing right now.
  const refreshRadio = () => {
    const cur = currentSongRef.current;
    if (!cur) return;
    queueRef.current = [cur];
    queueIndexRef.current = 0;
    setQueue([cur]);
    setOriginalQueue([cur]);
    setQueueIndex(0);
    void loadRadio(cur);
  };

  // Toggle play/pause
  const togglePlay = () => {
    if (!currentSong) return;
    if (currentSong.altId) {
      const player = altPlayerRef.current;
      if (!player) return;
      if (isPlaying) {
        wantPlayingRef.current = false;
        markUserPause();
        player.pauseVideo?.();
        setIsPlaying(false);
      } else {
        wantPlayingRef.current = true;
        player.playVideo?.();
        setIsPlaying(true);
      }
      return;
    }
    if (!audioRef.current) return;
    if (isPlaying) {
      wantPlayingRef.current = false;
      markUserPause();
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      wantPlayingRef.current = true;
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch((e) => console.warn('Play interrupted:', e));
    }
  };

  // Advance to the next song of the auto-generated list. When the list runs
  // out we ask YouTube Music for more instead of stopping.
  const advanceTrack = useCallback(() => {
    const curQueue = queueRef.current;
    const curIdx = queueIndexRef.current;
    const curSong = currentSongRef.current;

    if (curQueue.length === 0) return;

    if (repeatModeRef.current === 'one') {
      if (curSong?.altId && altPlayerRef.current) {
        altPlayerRef.current.seekTo?.(0, true);
        altPlayerRef.current.playVideo?.();
      } else if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(console.warn);
      }
      return;
    }

    const nextIdx = curIdx + 1;
    if (nextIdx < curQueue.length) {
      void startPlayback(curQueue[nextIdx], 'keep', false);
    } else if (repeatModeRef.current === 'all') {
      void startPlayback(curQueue[0], 'keep', false);
    } else if (curSong) {
      extendRadio().then(async (added) => {
        if (added.length > 0) {
          void startPlayback(added[0], 'keep', false);
          return;
        }
        // extendRadio returns [] immediately when a top-up request is already in
        // flight. Wait (bounded) for that request instead of stopping the music.
        const started = Date.now();
        while ((topUpBusyRef.current || radioLoadingRef.current) && Date.now() - started < 8000) {
          await new Promise((r) => setTimeout(r, 250));
        }
        const stillHere = currentSongRef.current?.id === curSong.id;
        if (stillHere && queueRef.current.length > curIdx + 1) {
          void startPlayback(queueRef.current[curIdx + 1], 'keep', false);
          return;
        }
        if (!stillHere) return; // listener already chose something else
        wantPlayingRef.current = false;
        setIsPlaying(false);
        notify("Couldn't find more songs to play right now. Check your connection and try again.", 'error');
      });
    }
  }, [startPlayback]);

  advanceTrackRef.current = advanceTrack;

  // Next Track (user pressed next / lock-screen next): counts as a skip signal
  const nextTrack = useCallback(() => {
    if (repeatModeRef.current !== 'one') finalizeTrack('next');
    advanceTrack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advanceTrack]);

  // Previous Track
  const prevTrack = useCallback(() => {
    const isAlt = !!currentSongRef.current?.altId;
    const curTime = isAlt
      ? altPlayerRef.current?.getCurrentTime?.() || 0
      : audioRef.current?.currentTime || 0;

    if (curTime > 3) {
      if (isAlt) altPlayerRef.current?.seekTo?.(0, true);
      else if (audioRef.current) audioRef.current.currentTime = 0;
      return;
    }

    if (queue.length === 0) return;
    const prevIdx = queueIndex - 1;
    if (prevIdx >= 0) {
      finalizeTrack('back');
      void startPlayback(queue[prevIdx], 'keep', false);
    } else if (isAlt) {
      altPlayerRef.current?.seekTo?.(0, true);
    } else if (audioRef.current) {
      audioRef.current.currentTime = 0;
    }
  }, [queue, queueIndex, startPlayback]);

  // Handle song ended
  const handleSongEnded = useCallback(() => {
    const curSong = currentSongRef.current;
    if (repeatMode === 'one') {
      if (curSong) {
        recordComplete(curSong);
        recordReplay(curSong);
      }
      if (curSong?.altId && altPlayerRef.current) {
        altPlayerRef.current.seekTo?.(0, true);
        altPlayerRef.current.playVideo?.();
      } else if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(console.warn);
      }
    } else {
      // Natural end of track: a "completed" signal, then autoplay onward.
      finalizeTrack('ended');
      advanceTrack();
    }
  }, [repeatMode, advanceTrack]);
  handleSongEndedRef.current = handleSongEnded;

  // Seek
  const seek = (time: number) => {
    if (currentSong?.altId) {
      altPlayerRef.current?.seekTo?.(time, true);
      setCurrentTime(time);
      return;
    }
    if (audioRef.current) {
      audioRef.current.currentTime = time;
      setCurrentTime(time);
    }
  };

  // Volume
  const setVolume = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    setVolumeState(clamped);
    const effective = isMuted ? 0 : clamped;
    if (audioRef.current) {
      audioRef.current.volume = effective;
    }
    altPlayerRef.current?.setVolume?.(Math.round(effective * 100));
  };

  // Toggle Mute
  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    const effective = nextMuted ? 0 : volume;
    if (audioRef.current) {
      audioRef.current.volume = effective;
    }
    altPlayerRef.current?.setVolume?.(Math.round(effective * 100));
  };

  // Shuffle toggle
  const toggleShuffle = () => {
    if (!isShuffled) {
      if (queue.length > 1) {
        const current = currentSong;
        const remaining = queue.filter((s) => s.id !== current?.id);
        // Fisher-Yates shuffle
        for (let i = remaining.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
        }
        const shuffledQueue = current ? [current, ...remaining] : remaining;
        setQueue(shuffledQueue);
        setQueueIndex(0);
      }
      setIsShuffled(true);
    } else {
      // Restore original queue
      setQueue(originalQueue);
      if (currentSong) {
        const idx = originalQueue.findIndex((s) => s.id === currentSong.id);
        setQueueIndex(idx >= 0 ? idx : 0);
      }
      setIsShuffled(false);
    }
  };

  // Switch Quality during playback seamlessly. Uses the same robust
  // tryPlayAudioUrl helper as the main cascade so a missing quality variant
  // (e.g. a track with no 320kbps file on the CDN) doesn't kill playback —
  // we just keep the current stream and the user keeps hearing audio.
  const setQuality = (newQuality: QualitySetting) => {
    setQualityState(newQuality);
    if (currentSong?.altId) return; // secondary catalog has a single fixed quality
    if (!currentSong || !audioRef.current) return;

    const audio = audioRef.current;
    const curTime = audio.currentTime;
    const wasPlaying = !audio.paused;
    const prevSrc = audio.src;

    const newUrl =
      currentSong.stream_qualities?.find((q) => q.quality === newQuality)?.url ||
      currentSong.stream_qualities?.find((q) => q.quality === '320kbps')?.url ||
      currentSong.stream_qualities?.find((q) => q.quality === '160kbps')?.url ||
      currentSong.stream_qualities?.find((q) => q.quality === '96kbps')?.url ||
      currentSong.media_url;

    if (!newUrl) return;
    const candidateSrc = toPlayableSrc(newUrl);
    if (candidateSrc === prevSrc) return;

    // Try the new quality. If it doesn't start playing within ~6s (broken
    // URL / 404 on that bitrate variant), revert to the previous src so the
    // user isn't left in silence.
    audio.src = candidateSrc;
    audio.currentTime = curTime;
    if (wasPlaying) {
      const seq = playbackSeqRef.current;
      tryPlayAudioUrl(audio, candidateSrc, 6000).then((ok) => {
        if (playbackSeqRef.current !== seq) return; // user moved on
        if (!ok) {
          console.warn('Quality switch failed, reverting to previous stream:', newUrl);
          audio.src = prevSrc;
          audio.currentTime = curTime;
          if (wasPlaying) audio.play().catch(() => {});
        }
      });
    }
  };

  // Like / Favorite toggle
  const toggleLike = (song: Song) => {
    if (!song) return;
    recordLike(song, !likedSongs.some((s) => s.id === song.id));
    setLikedSongs((prev) => {
      const exists = prev.some((s) => s.id === song.id);
      if (exists) {
        return prev.filter((s) => s.id !== song.id);
      } else {
        return [song, ...prev];
      }
    });
  };

  const isLiked = (songId: string) => {
    return likedSongs.some((s) => s.id === songId);
  };

  // Queue editing (drag to reorder / remove). The playing song is pinned: it
  // is never removed or moved, so playback is never interrupted by an edit.
  const removeFromQueue = (index: number) => {
    const list = queueRef.current;
    const curIdx = queueIndexRef.current;
    const song = list[index];
    if (!song || index === curIdx) return;
    const next = list.filter((_, i) => i !== index);
    const newIdx = index < curIdx ? curIdx - 1 : curIdx;
    queueRef.current = next;
    queueIndexRef.current = newIdx;
    setQueue(next);
    setQueueIndex(newIdx);
    setOriginalQueue((prev) => (isShuffledRef.current ? prev.filter((s) => s.id !== song.id) : next));
    prefetchNext();
    topUpQueue();
  };

  const moveInQueue = (from: number, to: number) => {
    const list = queueRef.current;
    const curIdx = queueIndexRef.current;
    if (from === to || from === curIdx) return;
    if (from < 0 || from >= list.length || to < 0 || to >= list.length) return;
    const cur = list[curIdx];
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const newIdx = cur ? next.indexOf(cur) : curIdx;
    queueRef.current = next;
    queueIndexRef.current = newIdx;
    setQueue(next);
    setQueueIndex(newIdx);
    if (!isShuffledRef.current) setOriginalQueue(next);
    prefetchNext();
  };

  // "Play next": put a song right after the one that is playing.
  const addToQueue = (song: Song) => {
    const insertAfter = (list: Song[], curId: string | undefined) => {
      const without = list.filter((s) => s.id !== song.id || s.id === curId);
      const at = curId ? without.findIndex((s) => s.id === curId) : -1;
      const pos = at >= 0 ? at + 1 : without.length;
      return [...without.slice(0, pos), song, ...without.slice(pos)];
    };
    const curId = currentSongRef.current?.id;
    if (song.id === curId) return;
    const next = insertAfter(queueRef.current, curId);
    queueRef.current = next;
    queueIndexRef.current = curId ? next.findIndex((s) => s.id === curId) : queueIndexRef.current;
    setQueue(next);
    setQueueIndex(queueIndexRef.current);
    setOriginalQueue((prev) => insertAfter(prev, curId));
  };

  // Playlist management
  const createUserPlaylist = (title: string, description: string = ''): UserPlaylist => {
    const newPl: UserPlaylist = {
      id: 'pl_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      title: title.trim() || 'My Playlist',
      description: description.trim(),
      createdAt: Date.now(),
      songs: [],
    };
    setUserPlaylists((prev) => [newPl, ...prev]);
    return newPl;
  };

  const deleteUserPlaylist = (id: string) => {
    setUserPlaylists((prev) => prev.filter((p) => p.id !== id));
  };

  const addSongToUserPlaylist = (playlistId: string, song: Song) => {
    setUserPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        if (pl.songs.some((s) => s.id === song.id)) return pl;
        return { ...pl, songs: [...pl.songs, song] };
      })
    );
  };

  const removeSongFromUserPlaylist = (playlistId: string, songId: string) => {
    setUserPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        return { ...pl, songs: pl.songs.filter((s) => s.id !== songId) };
      })
    );
  };

  /**
   * Parse a YouTube URL or bare id into either a playlist listId or a
   * video id (or both, when the link is a watch URL that includes a list).
   * Used by importPlaylistFromUrl and importSongFromUrl.
   */
  const parseYouTubeUrl = (raw: string): { listId?: string; videoId?: string } => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return {};

    // Bare list id (starts with a known YouTube playlist prefix).
    if (
      /^(PL|RDCLAK5uy_|OLAK5uy_|FL|LL|UU|RD|PU|RDMM|RDCM|RDEM)/.test(trimmed) &&
      !trimmed.includes('://')
    ) {
      return { listId: trimmed };
    }

    // Bare 11-char video id (legacy short link form).
    if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
      return { videoId: trimmed };
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return {};
    }

    const host = parsed.hostname.replace(/^www\./, '');
    const list = parsed.searchParams.get('list') || undefined;
    const videoParam = parsed.searchParams.get('v') || undefined;

    if (host === 'youtu.be') {
      // youtu.be/<videoId>?list=... — path is the videoId.
      const pathId = parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
      const videoId = /^[A-Za-z0-9_-]{11}$/.test(pathId) ? pathId : (videoParam || undefined);
      return { videoId, listId: list };
    }

    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      // /watch?v=...&list=... OR /playlist?list=... OR /shorts/<id> OR /embed/<id>
      const shortsMatch = parsed.pathname.match(/^\/(?:shorts|embed|v)\/([A-Za-z0-9_-]{11})/);
      const videoId = shortsMatch?.[1] || videoParam;
      return { videoId, listId: list };
    }

    if (host.endsWith('music.youtube.com')) {
      return { videoId: videoParam, listId: list };
    }

    return {};
  };

  /**
   * Import a YouTube / YT Music playlist by URL. Accepts any of these forms:
   *   - https://www.youtube.com/playlist?list=PLxxxx
   *   - https://www.youtube.com/watch?v=VIDEO&list=PLxxxx
   *   - https://music.youtube.com/playlist?list=RDCLAK5uy_xxx
   *   - https://music.youtube.com/watch?v=VIDEO&list=RDxxxx  (auto-radio)
   *   - https://youtu.be/VIDEO?list=PLxxxx
   *   - bare list id (PLxxxx / RDCLAK5uy_xxx / OLAK5uy_xxx / RDxxxx)
   *
   * Public AND unlisted ("personal") playlists work, as do YouTube's
   * auto-generated radio mixes (RD<videoId>) — anything reachable from a
   * signed-out browser. Truly private playlists return an error.
   *
   * Returns the new UserPlaylist on success; throws on failure so the UI
   * can show the error message verbatim.
   */
  const importPlaylistFromUrl = async (
    url: string,
    customTitle?: string,
  ): Promise<UserPlaylist> => {
    const raw = (url || '').trim();
    if (!raw) throw new Error('Please paste a YouTube link first.');

    const { listId, videoId } = parseYouTubeUrl(raw);

    if (!listId) {
      // No playlist id — if the link is a single video, suggest the
      // "import single song" flow instead of failing opaquely.
      if (videoId) {
        throw new Error(
          'That link is a single video, not a playlist. Use "Import song" to play it.',
        );
      }
      throw new Error('No playlist id found in that link — look for the ?list= part.');
    }

    let res: Response;
    try {
      res = await fetch(`/api/yt-playlist/${encodeURIComponent(listId)}`);
    } catch (err) {
      console.error('YouTube playlist import network error:', err);
      throw new Error('Network error reaching the playlist service. Try again.');
    }

    if (!res.ok) {
      let message = 'Couldn\'t open this playlist.';
      try {
        const body = await res.json();
        if (body?.error) message = body.error;
      } catch {
        /* ignore parse errors */
      }
      throw new Error(message);
    }

    const data = await res.json();
    const songs: Song[] = Array.isArray(data.songs) ? data.songs : [];
    if (songs.length === 0) {
      throw new Error('This playlist is empty or has no playable tracks.');
    }

    const title = (customTitle?.trim() || data.title || 'Imported Playlist').slice(0, 100);
    const description = data.subtitle
      ? `From YouTube · ${data.subtitle}`.slice(0, 240)
      : 'Imported from a YouTube link.';

    const newPl: UserPlaylist = {
      id: 'yt_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      title,
      description,
      createdAt: Date.now(),
      songs,
    };

    setUserPlaylists((prev) => [newPl, ...prev]);
    return newPl;
  };

  /**
   * Import a single YouTube song by URL. Accepts any of these forms:
   *   - https://www.youtube.com/watch?v=VIDEO
   *   - https://youtu.be/VIDEO
   *   - https://www.youtube.com/shorts/VIDEO
   *   - https://music.youtube.com/watch?v=VIDEO
   *   - bare 11-char video id
   *
   * Returns the resolved Song (which carries the alt_ sentinel so the
   * existing alt playback engine can stream it). Callers should
   * immediately start playing it via playSong() — see LibraryView for
   * the canonical usage. Throws on failure so the UI can show the error.
   */
  const importSongFromUrl = async (url: string): Promise<Song> => {
    const raw = (url || '').trim();
    if (!raw) throw new Error('Please paste a YouTube video link first.');

    const { videoId, listId } = parseYouTubeUrl(raw);

    if (!videoId) {
      if (listId) {
        throw new Error(
          'That link is a playlist, not a single video. Use "Import playlist" instead.',
        );
      }
      throw new Error('No video id found in that link — look for the ?v= part.');
    }

    let res: Response;
    try {
      res = await fetch(`/api/yt-song/${encodeURIComponent(videoId)}`);
    } catch (err) {
      console.error('YouTube song import network error:', err);
      throw new Error('Network error reaching the song service. Try again.');
    }

    if (!res.ok) {
      let message = 'Couldn\'t open this video.';
      try {
        const body = await res.json();
        if (body?.error) message = body.error;
      } catch {
        /* ignore parse errors */
      }
      throw new Error(message);
    }

    const song: Song = await res.json();
    if (!song || !song.id) {
      throw new Error('That video could not be loaded. Try a different link.');
    }

    // Add to history so the user sees it there too, then return for the
    // caller to play.
    setHistory((prev) => {
      const filtered = prev.filter((s) => s.id !== song.id);
      return [song, ...filtered].slice(0, 50);
    });

    return song;
  };

  return (
    <PlayerContext.Provider
      value={{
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
        likedSongs,
        userPlaylists,
        history,
        showLyrics,
        showPopupPlayer,
        popupTab,
        isLoadingSong,
        radioStatus,
        radioSeed,

        playSong,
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
        addToQueue,
        playFromQueue,
        refreshRadio,
        removeFromQueue,
        moveInQueue,
        setShowLyrics,
        setShowPopupPlayer,
        getAudioElement: () => audioRef.current,
        setPopupTab,
        createUserPlaylist,
        deleteUserPlaylist,
        addSongToUserPlaylist,
        removeSongFromUserPlaylist,
        importPlaylistFromUrl,
        importSongFromUrl,
      }}
    >
      {children}
    </PlayerContext.Provider>
  );
};

export const usePlayer = (): PlayerContextType => {
  const context = useContext(PlayerContext);
  if (!context) {
    throw new Error('usePlayer must be used within a PlayerProvider');
  }
  return context;
};

