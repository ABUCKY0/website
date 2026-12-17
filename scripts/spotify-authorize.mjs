import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

export const REDIRECT_URI = "http://127.0.0.1:8888/callback";

export async function tokenExchangeError(response) {
  // Report known error codes, never raw provider responses that might echo secrets.
  const data = await response.json().catch(() => ({}));
  const explanations = {
    invalid_client: "Spotify rejected SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET. Copy the current ID and secret from the SAME Spotify app into .dev.vars, restart this command, and open its new authorization link.",
    invalid_grant: "The authorization code is expired, already used, or does not match this app and callback. Restart npm run spotify:authorize and open its new link; do not refresh the callback page.",
    invalid_request: "Spotify rejected the token request parameters. Restart npm run spotify:authorize and use its new authorization link.",
    unsupported_grant_type: "Spotify rejected the authorization grant type.",
  };
  const code = typeof data?.error === "string" && Object.hasOwn(explanations, data.error)
    ? data.error : null;
  return `Spotify token exchange failed (HTTP ${response.status}${code ? `, ${code}` : ""}). ${code ? explanations[code] : "Spotify returned an unrecognized token error. No credentials were changed."}`;
}

export function createAuthorizationFlow({ credentials, varsPath, fetchImpl = fetch }) {
  const state = randomBytes(32).toString("hex");
  const authorizationUrl = new URL("https://accounts.spotify.com/authorize");
  authorizationUrl.search = new URLSearchParams({
    client_id: credentials.SPOTIFY_CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    scope: "user-read-currently-playing",
    state,
    show_dialog: "true",
  }).toString();

  const flow = {
    authorizationUrl: authorizationUrl.href,
    completed: false,
    async handleCallback(url) {
      const headers = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer" };
      const reply = (message, status) => new Response(message, { status, headers });
      if (url.pathname !== "/callback") return reply("Not found", 404);
      const returnedState = Buffer.from(url.searchParams.get("state") || "");
      const expectedState = Buffer.from(state);
      if (returnedState.length !== expectedState.length || !timingSafeEqual(returnedState, expectedState)) {
        return reply("Invalid OAuth state. Use the authorization link from your terminal.", 400);
      }
      if (flow.completed) return reply("This authorization has already been used.", 409);
      const code = url.searchParams.get("code");
      if (url.searchParams.has("error") || !code) {
        flow.completed = true;
        return reply("Spotify authorization was not granted. Run npm run spotify:authorize to try again.", 400);
      }
      flow.completed = true;
      try {
        const response = await fetchImpl("https://accounts.spotify.com/api/token", {
          method: "POST",
          headers: {
            Authorization: `Basic ${btoa(`${credentials.SPOTIFY_CLIENT_ID}:${credentials.SPOTIFY_CLIENT_SECRET}`)}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) {
          return reply(await tokenExchangeError(response), 502);
        }
        const tokens = await response.json();
        if (typeof tokens.refresh_token !== "string" || !tokens.refresh_token.trim()) {
          return reply("Spotify did not return a refresh token. Run authorization again.", 502);
        }
        if (!tokens.scope?.split(" ").includes("user-read-currently-playing")) {
          return reply("Spotify did not grant the playback permission. Run authorization again.", 502);
        }
        // Read again after authorization so other local edits are preserved.
        const currentVars = existsSync(varsPath) ? readFileSync(varsPath, "utf8") : "";
        const remainingVars = currentVars.replace(/^(?:export\s+)?SPOTIFY_REFRESH_TOKEN\s*=.*(?:\r?\n|$)/gm, "");
        const separator = remainingVars && !remainingVars.endsWith("\n") ? "\n" : "";
        writeFileSync(varsPath,
          `${remainingVars}${separator}SPOTIFY_REFRESH_TOKEN=${JSON.stringify(tokens.refresh_token)}\n`,
          { mode: 0o600 });
        return reply("Spotify authorized. The refresh token is saved in .dev.vars. You can close this tab. Copy SPOTIFY_REFRESH_TOKEN into your Cloudflare Pages secrets to enable production playback.", 200);
      } catch {
        return reply("Authorization failed during the token exchange or while saving .dev.vars. Check your network and file permissions, then try again.", 500);
      }
    },
  };
  return flow;
}

async function main() {
  if (process.argv.includes("--help")) {
    console.log(`Add ${REDIRECT_URI} to your Spotify app's Redirect URIs.\nPut SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .dev.vars, then run npm run spotify:authorize.\nOpen the printed link and authorize your account. The refresh token is saved to .dev.vars without being printed.`);
    return;
  }
  const varsPath = fileURLToPath(new URL("../.dev.vars", import.meta.url));
  const devVars = existsSync(varsPath) ? parseEnv(readFileSync(varsPath, "utf8")) : {};
  const credentials = {
    SPOTIFY_CLIENT_ID: process.env.SPOTIFY_CLIENT_ID || devVars.SPOTIFY_CLIENT_ID,
    SPOTIFY_CLIENT_SECRET: process.env.SPOTIFY_CLIENT_SECRET || devVars.SPOTIFY_CLIENT_SECRET,
  };
  if (!credentials.SPOTIFY_CLIENT_ID?.trim() || !credentials.SPOTIFY_CLIENT_SECRET?.trim()) {
    throw new Error("Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .dev.vars first.");
  }
  const flow = createAuthorizationFlow({ credentials, varsPath });
  const server = createServer(async (request, response) => {
    const result = request.method === "GET"
      ? await flow.handleCallback(new URL(request.url, REDIRECT_URI))
      : new Response("Method not allowed", { status: 405 });
    const message = await result.text();
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(message);
    if (flow.completed) {
      console.log(result.ok ? "Spotify authorized. Refresh token saved in .dev.vars; add it to Cloudflare Pages secrets." : message);
      process.exitCode = result.ok ? 0 : 1;
      clearTimeout(timeout);
      server.close();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(8888, "127.0.0.1", resolve);
  });
  const timeout = setTimeout(() => {
    console.error("Spotify authorization timed out. Run npm run spotify:authorize to try again.");
    process.exitCode = 1;
    server.close();
    server.closeAllConnections();
  }, 10 * 60 * 1000);
  console.log(`Register this exact Redirect URI in your Spotify app: ${REDIRECT_URI}\n\nOpen this link to authorize your Spotify account:\n${flow.authorizationUrl}\n\nWaiting for Spotify to redirect back (Ctrl+C to cancel)...`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.code === "EADDRINUSE" ? "Port 8888 is in use. Stop the other process and try again." : error.message);
    process.exitCode = 1;
  });
}
