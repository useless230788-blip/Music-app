export async function musicFetch<T>(path: string): Promise<T> {
  const res = await fetch(path);
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error(
      "The music API did not respond. If you deployed this yourself, the server routes are missing — use this fixed build instead of the Google AI Studio export.",
    );
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}
