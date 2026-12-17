import { useEffect, useState } from "react";

export default function SpotifyNowPlaying() {
  const [track, setTrack] = useState(null);

  useEffect(() => {
    let cancelled = false;

    const loadTrack = async () => {
      try {
        const response = await fetch("/api/spotify", { cache: "no-store" });

        if (!response.ok) {
          throw new Error(`Spotify request failed with status ${response.status}`);
        }

        const data = await response.json();
        if (!cancelled) {
          setTrack(data.track || null);
        }
      } catch (error) {
        console.error("Unable to load Spotify track:", error);
        if (!cancelled) setTrack(null);
      }
    };

    loadTrack();
    const interval = setInterval(loadTrack, 15_000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  if (!track) {
    return null;
  }

  return (
    <div className="now-playing-box">
      <span className="section-divider"></span>
      <p className="now-playing-label">
        CURRENTLY LISTENING ON SPOTIFY
      </p>
      <div className="now-playing-content">
        <div className="now-playing-track">
          {track.image && (
            <img
              className="now-playing-art"
              src={track.image}
              alt={`Album artwork for ${track.album}`}
            />
          )}
          <div className="now-playing-details">
            <strong className="now-playing-title">
              {track.name}
            </strong>
            <span className="now-playing-artist">{track.artist}</span>
            <span className="now-playing-album">{track.album}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
