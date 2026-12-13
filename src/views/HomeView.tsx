import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  TrendingUp,
  Disc,
  Radio,
  Users,
  Play,
  ListPlus,
  Loader2,
  ChevronRight,
  Flame,
  Music,
} from 'lucide-react';
import { HomeData, Song, Album, Playlist, Artist } from '@/lib/music/types';
import { musicFetch } from '@/lib/music/client';
import { SongCard, AlbumCard, PlaylistCard, ArtistCard } from '@/components/music/Cards';
import { SongRow } from '@/components/music/SongRow';
import { usePlayer } from '@/context/player-context';
import { buildHomeFeed, FeedSection } from '@/lib/music/embeat-recommender';

interface HomeViewProps {
  onSelectAlbum: (albumId: string) => void;
  onSelectPlaylist: (playlistId: string) => void;
  onSelectArtist: (artistId: string) => void;
  onAddToPlaylist: (song: Song) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onSelectAlbum,
  onSelectPlaylist,
  onSelectArtist,
  onAddToPlaylist,
}) => {
  const { playSong, addToQueue, likedSongs, history } = usePlayer();
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [retryKey, setRetryKey] = useState(0);

  // Personalised "For You" sections (built from listening history, likes,
  // skips, replays, artists, genres & languages). Loads independently so it
  // never blocks or changes the existing home content.
  const [feed, setFeed] = useState<FeedSection[]>([]);

  useEffect(() => {
    let isMounted = true;
    buildHomeFeed(likedSongs, history)
      .then((sections) => {
        if (isMounted) setFeed(sections);
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
    // Rebuild when the library changes size or the page is retried; not on every play.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryKey, likedSongs.length]);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);

    musicFetch<HomeData>(`/api/home`)
      .then((homeData) => {
        if (isMounted) {
          setData(homeData);
        }
      })
      .catch((err) => {
        if (isMounted) setError(err.message || 'Error loading content');
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [retryKey]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <Loader2 className="w-10 h-10 animate-spin text-accent" />
        <p className="text-sm font-medium text-gray-400 animate-pulse">
          Curating the freshest tracks for you...
        </p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-4 text-center px-4">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-400 flex items-center justify-center border border-rose-500/20">
          <TrendingUp className="w-6 h-6" />
        </div>
        <h3 className="text-lg font-bold text-white">Could not load music</h3>
        <p className="text-xs text-gray-400 max-w-md">{error || 'Network error'}</p>
        <button
          onClick={() => setRetryKey((k) => k + 1)}
          className="px-4 py-2 rounded-full bg-accent text-accent-fg text-xs font-bold hover:bg-accent/90 transition-all shadow-lg shadow-accent/20"
        >
          Try Again
        </button>
      </div>
    );
  }

  // Find featured items for hero banner
  const heroItem = data.trending.find((item) => item.type === 'song' || item.type === 'album') || data.trending[0];
  const featuredSongs = data.trending.filter((item): item is Song => item.type === 'song');
  const featuredAlbums = data.trending.filter((item): item is Album => item.type === 'album').concat(data.albums);

  return (
    <div className="space-y-10 pb-16 animate-in fade-in duration-300">
      {/* Hero Spotlight Banner */}
      {heroItem && (
        <section
          id="hero-spotlight"
          className="relative rounded-3xl overflow-hidden bg-gradient-to-r from-surface via-surface-2 to-surface border border-white/10 p-6 sm:p-10 shadow-2xl"
        >
          {/* Ambient Glow */}
          <div
            className="absolute -right-20 -top-20 w-96 h-96 bg-accent/15 rounded-full blur-3xl pointer-events-none"
          />

          <div className="relative z-10 flex flex-col md:flex-row items-center gap-6 sm:gap-10">
            <div className="relative w-44 h-44 sm:w-56 sm:h-56 rounded-2xl overflow-hidden shadow-2xl shrink-0 border border-white/10 group">
              <img
                src={heroItem.image}
                alt={heroItem.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
              />
              <div className="absolute top-2 left-2 px-2.5 py-0.5 rounded-full bg-accent text-black text-[10px] font-bold uppercase tracking-wider shadow-md">
                Featured
              </div>
            </div>

            <div className="flex flex-col items-center md:items-start text-center md:text-left flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-accent flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 fill-current" /> Trending on Elite
                </span>
                {heroItem.language && (
                  <span className="text-[11px] font-medium text-gray-300 bg-white/5 border border-white/5 px-2 py-0.5 rounded-full">
                    {heroItem.language}
                  </span>
                )}
              </div>

              <h1 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight line-clamp-2">
                {heroItem.title}
              </h1>

              <p className="text-sm text-gray-300 mt-2 line-clamp-2">
                {heroItem.subtitle || (heroItem as any).primary_artists || 'Top trending music'}
              </p>

              <div className="flex flex-wrap items-center gap-3 mt-6">
                {heroItem.type === 'song' ? (
                  <button
                    onClick={() => playSong(heroItem as Song, featuredSongs)}
                    className="flex items-center gap-2 px-6 py-3 rounded-full bg-accent hover:bg-accent/90 text-black text-xs sm:text-sm font-bold shadow-lg shadow-accent/25 hover:scale-105 active:scale-95 transition-all"
                  >
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                    Play Now
                  </button>
                ) : (
                  <button
                    onClick={() => onSelectAlbum(heroItem.id)}
                    className="flex items-center gap-2 px-6 py-3 rounded-full bg-accent hover:bg-accent/90 text-black text-xs sm:text-sm font-bold shadow-lg shadow-accent/25 hover:scale-105 active:scale-95 transition-all"
                  >
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                    View Album
                  </button>
                )}

                {heroItem.type === 'song' && (
                  <button
                    onClick={() => addToQueue(heroItem as Song)}
                    className="flex items-center gap-2 px-4 py-3 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs sm:text-sm font-semibold transition-all hover:border-white/20"
                  >
                    <ListPlus className="w-4 h-4" />
                    Play Next
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Personalised sections */}
      {feed.map((section) => (
        <section key={`feed-${section.id}`} id={`feed-${section.id}`} className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent">
                {section.kind === 'picks' ? (
                  <Sparkles className="w-4 h-4" />
                ) : section.kind === 'artist' ? (
                  <Users className="w-4 h-4" />
                ) : section.kind === 'discover' ? (
                  <Disc className="w-4 h-4" />
                ) : (
                  <Music className="w-4 h-4" />
                )}
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">{section.title}</h2>
                <p className="text-xs text-gray-400">{section.subtitle}</p>
              </div>
            </div>
            <button
              onClick={() => playSong(section.songs[0], section.songs)}
              className="flex items-center gap-1.5 text-xs font-semibold text-accent hover:text-accent/80 transition-colors"
            >
              Play All <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {section.songs.slice(0, 8).map((song, idx) => (
              <SongRow
                key={`feed-${section.id}-${song.id}-${idx}`}
                song={song}
                index={idx}
                queueContext={section.songs}
                onAlbumClick={onSelectAlbum}
                onArtistClick={(artistName) => onSelectArtist(artistName)}
                onAddToPlaylist={onAddToPlaylist}
              />
            ))}
          </div>
        </section>
      ))}

      {/* Trending Tracks Section */}
      {featuredSongs.length > 0 && (
        <section id="trending-tracks-section" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent">
                <Flame className="w-4 h-4 fill-current" />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Trending Songs</h2>
                <p className="text-xs text-gray-400">The hottest tracks streaming right now</p>
              </div>
            </div>
            <button
              onClick={() => playSong(featuredSongs[0], featuredSongs)}
              className="flex items-center gap-1.5 text-xs font-semibold text-accent hover:text-accent/80 transition-colors"
            >
              Play All <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {featuredSongs.slice(0, 10).map((song, idx) => (
              <SongRow
                key={`trending-song-${song.id}-${idx}`}
                song={song}
                index={idx}
                queueContext={featuredSongs}
                onAlbumClick={onSelectAlbum}
                onArtistClick={(artistName) => onSelectArtist(artistName)}
                onAddToPlaylist={onAddToPlaylist}
              />
            ))}
          </div>
        </section>
      )}

      {/* Top Charts / Official Playlists */}
      {data.charts && data.charts.length > 0 && (
        <section id="top-charts-section" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Top Charts & Top 50</h2>
                <p className="text-xs text-gray-400">Daily updated official Elite charts</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
            {data.charts.slice(0, 12).map((chart) => (
              <PlaylistCard
                key={`chart-${chart.id}`}
                playlist={chart}
                onClick={() => onSelectPlaylist(chart.id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* New Album Releases */}
      {featuredAlbums && featuredAlbums.length > 0 && (
        <section id="new-albums-section" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent">
                <Disc className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">New Albums & Singles</h2>
                <p className="text-xs text-gray-400">Latest releases from top labels and artists</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
            {featuredAlbums.slice(0, 12).map((album) => (
              <AlbumCard
                key={`album-${album.id}`}
                album={album}
                onClick={() => onSelectAlbum(album.id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Curated Editorial Playlists */}
      {data.playlists && data.playlists.length > 0 && (
        <section id="featured-playlists-section" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent">
                <Radio className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Curated Playlists</h2>
                <p className="text-xs text-gray-400">Handcrafted selections for every mood</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
            {data.playlists.slice(0, 12).map((pl) => (
              <PlaylistCard
                key={`pl-${pl.id}`}
                playlist={pl}
                onClick={() => onSelectPlaylist(pl.id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Top Artists Row */}
      {data.artists && data.artists.length > 0 && (
        <section id="top-artists-section" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Featured Artists</h2>
                <p className="text-xs text-gray-400">Explore your favorite singers & composers</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {data.artists.slice(0, 6).map((art) => (
              <ArtistCard
                key={`art-${art.id}`}
                artist={art}
                onClick={() => onSelectArtist(art.id || art.name)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
