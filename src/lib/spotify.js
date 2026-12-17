const REQUEST_TIMEOUT_MS = 5_000;
let cachedToken;
let pendingToken;

export function isSpotifyConfigured(credentials) {
  return [credentials.SPOTIFY_CLIENT_ID, credentials.SPOTIFY_CLIENT_SECRET,
    credentials.SPOTIFY_REFRESH_TOKEN].every((value) => typeof value === "string" && value.trim());
}

export class SpotifyConfigurationError extends Error {
  constructor(credentials) {
    super("Spotify credentials are not configured");
    this.code = "spotify_not_configured";
    this.missing = ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET", "SPOTIFY_REFRESH_TOKEN"]
      .filter((name) => typeof credentials[name] !== "string" || !credentials[name].trim());
  }
}

async function getAccessToken(credentials, forceRefresh = false) {
  const key = JSON.stringify([credentials.SPOTIFY_CLIENT_ID,
    credentials.SPOTIFY_CLIENT_SECRET, credentials.SPOTIFY_REFRESH_TOKEN]);
  if (!forceRefresh && cachedToken?.key === key && cachedToken.expiresAt > Date.now()) {
    return cachedToken.token;
  }
  if (pendingToken?.key === key) return pendingToken.promise;

  const promise = (async () => {
    const response = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${credentials.SPOTIFY_CLIENT_ID}:${credentials.SPOTIFY_CLIENT_SECRET}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: credentials.SPOTIFY_REFRESH_TOKEN,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Spotify token request failed: HTTP ${response.status}`);
    const data = await response.json();
    if (typeof data.access_token !== "string" || !data.access_token ||
        typeof data.expires_in !== "number" || data.expires_in <= 0) {
      throw new Error("Spotify returned an invalid access token");
    }
    cachedToken = {
      key, token: data.access_token,
      expiresAt: Date.now() + Math.max(0, data.expires_in - 60) * 1000,
    };
    return data.access_token;
  })();
  pendingToken = { key, promise };
  try {
    return await promise;
  } finally {
    if (pendingToken?.promise === promise) pendingToken = undefined;
  }
}

export async function getSpotifyTrack(credentials) {
  if (!isSpotifyConfigured(credentials)) throw new SpotifyConfigurationError(credentials);

  const loadPlayback = async (forceRefresh = false) => {
    const token = await getAccessToken(credentials, forceRefresh);
    return fetch("https://api.spotify.com/v1/me/player/currently-playing", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  };
  let response = await loadPlayback();
  if (response.status === 401) response = await loadPlayback(true);
  if (response.status === 204) return null;
  if (!response.ok) throw new Error(`Spotify playback request failed: HTTP ${response.status}`);

  const data = await response.json();
  // Ads, episodes, paused playback, and private sessions have no public track.
  if (!data.is_playing || data.currently_playing_type !== "track" || !data.item) return null;
  const track = data.item;
  if (typeof track.name !== "string" || !Array.isArray(track.artists)) {
    throw new Error("Spotify returned an invalid track");
  }
  return {
    artist: track.artists.map((artist) => artist.name).filter(Boolean).join(", ") || "Unknown artist",
    album: track.album?.name || "Unknown album",
    name: track.name,
    image: track.album?.images?.[0]?.url || "",
    url: track.external_urls?.spotify || "",
    nowPlaying: true,
  };
}
