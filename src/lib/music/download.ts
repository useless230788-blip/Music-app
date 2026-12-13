import type { Song } from "./types";

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || "track";
}

export async function downloadSongFile(song: Pick<Song, "id" | "title">): Promise<void> {
  if (!song?.id) throw new Error("Missing song");
  const filename = sanitizeFilename(song.title);
  const url = `/api/download?id=${encodeURIComponent(song.id)}&filename=${encodeURIComponent(filename)}`;
  const res = await fetch(url);
  if (!res.ok) {
    const message = await res.text().catch(() => "");
    throw new Error(message || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = `${filename}.mp3`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 4000);
}
