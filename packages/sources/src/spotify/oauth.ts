import type { Fetcher } from '../util';

/** Auth Code + PKCE for Spotify (no client secret). Works in browsers (WebCrypto) and Node 20+. */
export const SPOTIFY_SCOPES =
  'user-top-read user-library-read user-read-recently-played playlist-read-private playlist-read-collaborative';

const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export function randomVerifier(): string {
  const a = new Uint8Array(48);
  crypto.getRandomValues(a);
  return b64url(a);
}

export async function challengeFor(verifier: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(d);
}

export async function buildAuthUrl(opts: { clientId: string; redirectUri: string; state: string; verifier: string }): Promise<string> {
  const q = new URLSearchParams({
    client_id: opts.clientId,
    response_type: 'code',
    redirect_uri: opts.redirectUri,
    scope: SPOTIFY_SCOPES,
    state: opts.state,
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(opts.verifier),
  });
  return 'https://accounts.spotify.com/authorize?' + q;
}

export interface SpotifyTokens {
  accessToken: string;
  refreshToken?: string;
  /** epoch ms */
  expiresAt: number;
}

async function tokenRequest(f: Fetcher, body: URLSearchParams): Promise<SpotifyTokens> {
  const r = await f('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Spotify token error: ${j.error_description ?? j.error ?? r.status}`);
  return { accessToken: j.access_token, refreshToken: j.refresh_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 - 30000 };
}

export const exchangeCode = (f: Fetcher, o: { clientId: string; redirectUri: string; code: string; verifier: string }) =>
  tokenRequest(f, new URLSearchParams({ grant_type: 'authorization_code', code: o.code, redirect_uri: o.redirectUri, client_id: o.clientId, code_verifier: o.verifier }));

export async function refreshTokens(f: Fetcher, o: { clientId: string; refreshToken: string }): Promise<SpotifyTokens> {
  const t = await tokenRequest(f, new URLSearchParams({ grant_type: 'refresh_token', refresh_token: o.refreshToken, client_id: o.clientId }));
  return { ...t, refreshToken: t.refreshToken ?? o.refreshToken };
}
