import { getSpotifyTrack, isSpotifyConfigured, SpotifyConfigurationError } from "../../src/lib/spotify.js";

const CACHE_TTL_SECONDS = 15;

export async function onRequestGet({ request, env }) {
  // Check before the cache so missing secrets cannot look like inactive playback.
  if (!isSpotifyConfigured(env)) {
    const error = new SpotifyConfigurationError(env);
    return Response.json(
      { error: error.code, missing: error.missing },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
  const cache = caches.default;
  const cacheKey = new Request(new URL("/api/spotify", request.url), request);
  try {
    const cachedResponse = await cache.match(cacheKey);
    if (cachedResponse) {
      return cachedResponse;
    }
  } catch (error) {
    console.warn("Spotify cache read failed:", error);
  }

  try {
    const response = Response.json(
      { track: await getSpotifyTrack(env) },
      {
        headers: {
          "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}`,
        },
      }
    );

    try {
      await cache.put(cacheKey, response.clone());
    } catch (error) {
      console.warn("Spotify cache write failed:", error);
    }
    return response;
  } catch (error) {
    console.error(error);

    return Response.json(
      { error: "Unable to load Spotify playback" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
