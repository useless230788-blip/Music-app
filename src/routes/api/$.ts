import { createFileRoute } from "@tanstack/react-router";
import { corsPreflight, handleMusicApi } from "@/lib/music/api";

export const Route = createFileRoute("/api/$")({
  server: {
    handlers: {
      GET: async ({ request }) => handleMusicApi(request),
      OPTIONS: async () => corsPreflight(),
    },
  },
});
