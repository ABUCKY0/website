import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { getSpotifyTrack, SpotifyConfigurationError } from "../../lib/spotify.js";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  // Production requests are handled by functions/api/spotify.js on Cloudflare
  // Pages. Do not fetch or bake personal playback into the static build.
  if (!import.meta.env.DEV) {
    return Response.json({ error: "Live Spotify playback requires the Cloudflare Pages Function" },
      { status: 503, headers });
  }

  try {
    const varsPath = fileURLToPath(new URL("../../../.dev.vars", import.meta.url));
    const devVars = existsSync(varsPath) ? parseEnv(readFileSync(varsPath, "utf8")) : {};
    const credentials = Object.fromEntries(
      ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET", "SPOTIFY_REFRESH_TOKEN"]
        .map((name) => [name, process.env[name] || import.meta.env[name] || devVars[name]])
    );
    return Response.json({ track: await getSpotifyTrack(credentials) }, { headers });
  } catch (error) {
    if (error instanceof SpotifyConfigurationError) {
      return Response.json({ error: error.code, missing: error.missing }, { status: 503, headers });
    }
    console.error("Unable to load Spotify playback:", error);
    return Response.json({ error: "Unable to load Spotify playback" }, { status: 502, headers });
  }
}
