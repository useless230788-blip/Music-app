export interface StreamQuality {
  quality: string;
  bitrate: number;
  url: string;
}

export interface Song {
  id: string;
  title: string;
  subtitle: string;
  header_desc?: string;
  type: "song";
  image: string;
  album: string;
  album_id: string;
  album_url?: string;
  duration: number;
  year?: string;
  language?: string;
  label?: string;
  singers?: string;
  starring?: string;
  primary_artists?: string;
  featured_artists?: string;
  music_directors?: string;
  has_lyrics: boolean;
  lyrics_id?: string;
  lyrics_snippet?: string;
  copyright_text?: string;
  media_url: string;
  stream_qualities: StreamQuality[];
  play_count?: number;
  explicit?: boolean;
  perma_url?: string;
  release_date?: string;
  /**
   * Present only for songs sourced from the secondary catalog. Holds the
   * upstream reference id needed to play the track back. Never rendered in
   * the UI - purely a playback implementation detail.
   */
  altId?: string;
}

export interface Album {
  id: string;
  title: string;
  subtitle: string;
  header_desc?: string;
  type: "album";
  image: string;
  language?: string;
  year?: string;
  play_count?: number;
  explicit?: boolean;
  primary_artists?: string;
  song_count: number;
  perma_url?: string;
  songs: Song[];
}

export interface Playlist {
  id: string;
  title: string;
  subtitle: string;
  header_desc?: string;
  type: "playlist";
  image: string;
  language?: string;
  play_count?: number;
  explicit?: boolean;
  fan_count?: number | string;
  follower_count?: number | string;
  song_count: number;
  firstname?: string;
  perma_url?: string;
  songs: Song[];
  description?: string;
}

export interface Artist {
  id: string;
  name: string;
  subtitle?: string;
  image: string;
  role?: string;
  perma_url?: string;
  type: "artist";
  follower_count?: number | string;
  fan_count?: number | string;
  dominant_language?: string;
  bio?: string;
  top_songs?: Song[];
  top_albums?: Album[];
  dedicated_playlists?: Playlist[];
  similar_artists?: Artist[];
}

export interface HomeData {
  trending: (Song | Album | Playlist)[];
  charts: Playlist[];
  playlists: Playlist[];
  albums: Album[];
  artists: Artist[];
  radio: Playlist[];
}

export interface SearchResults {
  topQuery?: unknown;
  songs: Song[];
  albums: Album[];
  playlists: Playlist[];
  artists: Artist[];
  total?: number;
  totalSongs?: number;
  totalAlbums?: number;
  totalPlaylists?: number;
  totalArtists?: number;
  start?: number;
  nextPage?: number;
  hasMore?: boolean;
  queries?: string[];
  correctedQuery?: string | null;
}

export interface UserPlaylist {
  id: string;
  title: string;
  description: string;
  createdAt: number;
  songs: Song[];
}

export type RepeatMode = "off" | "all" | "one";

export type QualitySetting = "320kbps" | "160kbps" | "96kbps";

export type ActiveTab =
  | "home"
  | "search"
  | "charts"
  | "library"
  | "album"
  | "playlist"
  | "artist";
