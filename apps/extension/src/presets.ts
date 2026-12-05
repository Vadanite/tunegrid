import { parseSpotifyUrl, splitLinks } from '@tunegrid/sources';

/** A saved link (playlist, album, artist, profile, Apple Music…) under a name you can click to switch it on or off. */
export interface Preset {
  id: string;
  name: string;
  url: string;
}

/** the same playlist pasted two ways (intl- prefix, ?si= tracking, embed link…) is one preset */
export function canonicalUrl(url: string): string {
  const u = url.trim();
  const p = parseSpotifyUrl(u);
  if (p) return `https://open.spotify.com/${p.kind}/${p.id}`;
  return u.replace(/#.*$/, '').replace(/\/+$/, '');
}

/** every link in free text (one per line or mixed), as it would be saved */
export function linksIn(text: string): string[] {
  const { apple, spotify } = splitLinks(text);
  return [...new Set([...spotify, ...apple].map(canonicalUrl))];
}

/** shown when the real name cannot be looked up: "Spotify playlist 37i9dQ…" */
export function fallbackName(url: string): string {
  const p = parseSpotifyUrl(url);
  if (p) {
    const what = p.kind === 'user' ? 'profile' : p.kind;
    return `Spotify ${what} ${p.id.length > 8 ? p.id.slice(0, 6) + '…' : p.id}`;
  }
  return /music\.apple\.com/i.test(url) ? 'Apple Music link' : 'Saved link';
}

export interface NameLookups {
  /** the playlist / album / artist name from Spotify's public embed, or null */
  embedName(url: string): Promise<string | null>;
  /** the profile's display name, or null */
  profileName(userId: string): Promise<string | null>;
}

/** the name you typed, else the profile / playlist name from Spotify, else a readable fallback */
export async function presetName(url: string, typed: string | undefined, look: NameLookups): Promise<string> {
  const t = (typed ?? '').trim();
  if (t) return t;
  const p = parseSpotifyUrl(url);
  try {
    const n = p ? (p.kind === 'user' ? await look.profileName(p.id) : await look.embedName(url)) : null;
    if (n && n.trim()) return n.trim();
  } catch {
    /* offline, private or the server is not running: use the fallback */
  }
  return fallbackName(url);
}

const uid = () => Math.random().toString(36).slice(2, 10);

/** add a preset; a link that is already saved is not added twice (its name is kept) */
export function addPreset(list: readonly Preset[], url: string, name: string): { list: Preset[]; added: Preset | null } {
  const c = canonicalUrl(url);
  if (list.some((p) => canonicalUrl(p.url) === c)) return { list: [...list], added: null };
  const added = { id: uid(), name, url: c };
  return { list: [...list, added], added };
}
export const renamePreset = (list: readonly Preset[], id: string, name: string): Preset[] => list.map((p) => (p.id === id && name.trim() ? { ...p, name: name.trim() } : p));
export const removePreset = (list: readonly Preset[], id: string): Preset[] => list.filter((p) => p.id !== id);
export const toggleActive = (active: readonly string[], id: string): string[] => (active.includes(id) ? active.filter((x) => x !== id) : [...active, id]);

/** the pasted links plus every switched-on preset, each link once (this is what Generate and "read in full" use) */
export function effectiveLinks(o: { embedUrls: string; presets?: readonly Preset[]; activePresets?: readonly string[] }): string {
  const seen = new Set<string>();
  const out: string[] = [];
  const take = (line: string) => {
    const t = line.trim();
    if (!t) return;
    const c = canonicalUrl(t);
    if (/^https?:|^spotify:/i.test(t) && seen.has(c)) return;
    seen.add(c);
    out.push(t);
  };
  o.embedUrls.split(/\r?\n/).forEach(take);
  for (const p of o.presets ?? []) if (o.activePresets?.includes(p.id)) take(p.url);
  return out.join('\n');
}
