import React, { useState, useEffect } from 'react';
import {
  Play,
  Shuffle,
  Loader2,
  Users,
  Music2,
  Disc,
  Radio,
  ArrowLeft,
  Check,
} from 'lucide-react';
import { Artist, Song, Album, Playlist } from '@/lib/music/types';
import { SongRow } from '@/components/music/SongRow';
import { AlbumCard, PlaylistCard, ArtistCard } from '@/components/music/Cards';
import { usePlayer } from '@/context/player-context';

interface ArtistViewProps {
  artistIdOrName: string;
  onBack: () => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectPlaylist: (playlistId: string) => void;
  onSelectArtist: (artistId: string) => void;
  onAddToPlaylist: (song: Song) => void;
}

export const ArtistView: React.FC<ArtistViewProps> = ({
  artistIdOrName,
  onBack,
  onSelectAlbum,
  onSelectPlaylist,
  onSelectArtist,
  onAddToPlaylist,
}) => {
  const { playSong } = usePlayer();
  const [artist, setArtist] = useState<Artist | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFollowing, setIsFollowing] = useState(false);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);

    fetch(`/api/artist/${encodeURIComponent(artistIdOrName)}`)
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load artist details');
        return res.json();
      })
      .then((data: Record<string, any>) => {
        if (isMounted) {
          const nested = data?.artist && typeof data.artist === 'object' ? data.artist : data;
          setArtist({
            ...nested,
            ...data,
            name: nested.name || data.name,
            image: nested.image || data.image,
            subtitle: nested.subtitle || data.subtitle,
            fan_count: data.fan_count ?? nested.fan_count,
            dominant_language: nested.dominant_language || data.dominant_language,
            top_songs: data.topSongs || data.top_songs || nested.top_songs || [],
            top_albums: data.topAlbums || data.top_albums || nested.top_albums || [],
            dedicated_playlists:
              data.playlists || data.dedicated_playlists || nested.dedicated_playlists || [],
            similar_artists:
              data.similarArtists || data.similar_artists || nested.similar_artists || [],
          });
        }
      })
      .catch((err) => {
        if (isMounted) setError(err.message);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [artistIdOrName]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3 text-gray-400">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
        <p className="text-xs">Loading artist profile & discography...</p>
      </div>
    );
  }

  if (error || !artist) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[40vh] gap-3 text-center">
        <Users className="w-10 h-10 text-rose-500" />
        <p className="text-sm text-gray-200">Could not find artist profile.</p>
        <button
          onClick={onBack}
          className="px-4 py-1.5 rounded-full bg-white/10 text-xs text-white hover:bg-white/15"
        >
          Back
        </button>
      </div>
    );
  }

  const topSongs = artist.top_songs || [];
  const topAlbums = artist.top_albums || [];
  const dedicatedPlaylists = artist.dedicated_playlists || [];
  const similarArtists = artist.similar_artists || [];

  const handlePlayTopSongs = () => {
    if (topSongs.length > 0) {
      playSong(topSongs[0], topSongs);
    }
  };

  return (
    <div className="space-y-10 pb-16 animate-in fade-in duration-300">
      {/* Back Button */}
      <button
        onClick={onBack}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-gray-300 hover:text-white transition-colors min-h-9"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back
      </button>

      {/* Artist Hero Banner */}
      <div className="relative flex flex-col md:flex-row items-center gap-6 sm:gap-8 p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-surface via-surface-2 to-surface border border-white/10 backdrop-blur-xl overflow-hidden shadow-2xl">
        <div className="relative w-40 h-40 sm:w-48 sm:h-48 rounded-full overflow-hidden shadow-2xl shrink-0 bg-white/5 ring-4 ring-white/10">
          <img
            src={artist.image}
            alt={artist.name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>

        <div className="flex flex-col items-center md:items-start text-center md:text-left flex-1 min-w-0">
          <span className="text-xs uppercase font-bold tracking-wider text-accent mb-1 flex items-center gap-1">
            <Users className="w-3.5 h-3.5" /> Verified Artist
          </span>
          <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight">
            {artist.name}
          </h1>

          {artist.subtitle && (
            <p className="text-sm text-gray-300 mt-2">{artist.subtitle}</p>
          )}

          <div className="flex items-center gap-3 text-xs text-gray-400 mt-3 font-medium">
            {artist.fan_count && (
              <span className="flex items-center gap-1">
                <Users className="w-3.5 h-3.5" /> {Number(artist.fan_count).toLocaleString()} Listeners
              </span>
            )}
            {artist.dominant_language && (
              <>
                <span>•</span>
                <span className="capitalize">{artist.dominant_language}</span>
              </>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-3 mt-6">
            <button
              onClick={handlePlayTopSongs}
              disabled={topSongs.length === 0}
              className="flex items-center gap-2 px-6 py-3 rounded-full bg-accent hover:bg-accent/90 text-black text-xs sm:text-sm font-bold shadow-lg shadow-accent/25 transition-all hover:scale-105 active:scale-95"
            >
              <Play className="w-4 h-4 fill-current ml-0.5" />
              Play Top Hits
            </button>

            <button
              onClick={() => setIsFollowing(!isFollowing)}
              className={`px-5 py-3 rounded-full text-xs sm:text-sm font-bold border transition-colors flex items-center gap-1.5 ${
                isFollowing
                  ? 'bg-accent/20 text-accent border-accent/40'
                  : 'bg-white/5 hover:bg-white/10 text-white border-white/10'
              }`}
            >
              {isFollowing ? (
                <>
                  <Check className="w-4 h-4" /> Following
                </>
              ) : (
                'Follow'
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Top Songs */}
      {topSongs.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Music2 className="w-5 h-5 text-accent" /> Popular Tracks
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {topSongs.slice(0, 10).map((song: Song, idx: number) => (
              <SongRow
                key={`artist-song-${song.id}-${idx}`}
                song={song}
                index={idx}
                queueContext={topSongs}
                onAlbumClick={onSelectAlbum}
                onArtistClick={onSelectArtist}
                onAddToPlaylist={onAddToPlaylist}
              />
            ))}
          </div>
        </section>
      )}

      {/* Discography Albums */}
      {topAlbums.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Disc className="w-5 h-5 text-accent" /> Discography & Albums
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {topAlbums.map((album: Album) => (
              <AlbumCard
                key={`art-album-${album.id}`}
                album={album}
                onClick={() => onSelectAlbum(album.id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Playlists */}
      {dedicatedPlaylists.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Radio className="w-5 h-5 text-accent" /> Featuring {artist.name}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {dedicatedPlaylists.map((pl: Playlist) => (
              <PlaylistCard
                key={`art-pl-${pl.id}`}
                playlist={pl}
                onClick={() => onSelectPlaylist(pl.id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Similar Artists */}
      {similarArtists.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-accent" /> Fans Also Like
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {similarArtists.map((sim: Artist) => (
              <ArtistCard
                key={`sim-${sim.id}`}
                artist={sim}
                onClick={() => onSelectArtist(sim.id || sim.name)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
