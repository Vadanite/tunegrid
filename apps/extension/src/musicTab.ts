/**
 * The Music tab's first screen (P3): one input — "Paste a Spotify link", or "Use the Spotify tab I'm on" when the tab you're
 * looking at is a Spotify playlist, album or Liked Songs — then Generate. Everything else sits under "More sources".
 */

export type SpotifyTabKind = 'playlist' | 'album' | 'liked';

/** what the active tab is, if it is a Spotify list the page reader can read */
export function spotifyTabKind(url: string | undefined): SpotifyTabKind | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.hostname !== 'open.spotify.com') return null;
  const path = u.pathname.replace(/^\/intl-[a-z]+/, '');
  if (/^\/playlist\/[A-Za-z0-9]+/.test(path)) return 'playlist';
  if (/^\/album\/[A-Za-z0-9]+/.test(path)) return 'album';
  if (/^\/collection\/tracks/.test(path)) return 'liked';
  return null;
}

/** the button for the active Spotify tab: "Use the Spotify playlist I'm on: Road Trip" */
export function tabButtonLabel(kind: SpotifyTabKind, title: string | undefined): string {
  const name = (title ?? '').replace(/\s*\|\s*Spotify.*$/i, '').replace(/\s*[-–]\s*(playlist|album) by .*$/i, '').trim();
  const what = kind === 'liked' ? 'your Liked Songs' : `the Spotify ${kind} I'm on`;
  return kind === 'liked' || !name ? `Use ${what}` : `Use ${what}: ${name}`;
}

/** "More sources" opens by itself when you already use one of them, so nothing you set up is hidden */
export function moreSourcesOpen(o: { owner: string; lastfmUser: string; lastfmKey: string; pasted: string; serverUrl: string; defaultServerUrl: string }): boolean {
  return (o.owner.trim() !== '' && o.owner.trim() !== 'me') || !!o.lastfmUser.trim() || !!o.lastfmKey.trim() || !!o.pasted.trim() || (o.serverUrl.trim() !== '' && o.serverUrl.trim() !== o.defaultServerUrl);
}
