/**
 * Pure DOM parsing for the Spotify page reader (`entrypoints/spotify.content.ts`). Kept apart from the scrolling loop so the
 * selectors can be tested against a hand-written fixture: they break silently when Spotify changes its markup.
 */
export interface GrabbedTrack {
  title: string;
  artists: string[];
  album?: string;
}

/** a song row as rendered, with the row number Spotify shows in front of it */
export interface NumberedRow {
  n: string;
  t: GrabbedTrack;
}

/** the heading that starts the "Recommended songs" block (own playlists show one under the list), if any */
export const recommendedHeading = (doc: ParentNode): Element | null =>
  [...doc.querySelectorAll('h1,h2,h3,[role="heading"]')].find((h) => /^\s*recommended/i.test(h.textContent ?? '') && !h.closest('nav')) ?? null;

/** the playlist's own song rows currently rendered in `doc`, restricted to `grid` when given */
export function rowsNow(doc: ParentNode, grid: Element | null): NumberedRow[] {
  const out: NumberedRow[] = [];
  const rec = recommendedHeading(doc);
  for (const r of doc.querySelectorAll<HTMLElement>('[data-testid="tracklist-row"]')) {
    if (grid && !grid.contains(r)) continue; // not the playlist's own list (e.g. the recommended-songs list)
    if (rec && rec.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) continue; // below the "Recommended" heading
    if (!/^\d+$/.test((r.innerText.split('\n')[0] ?? '').trim())) continue; // the playlist's own rows are numbered; recommendations are not
    const title = r.querySelector<HTMLElement>('a[data-testid="internal-track-link"]')?.innerText?.trim();
    const artists = [...r.querySelectorAll<HTMLElement>('a[href*="/artist/"]')].map((a) => a.innerText.trim()).filter(Boolean);
    if (!title || !artists.length) continue;
    const album = r.querySelector<HTMLElement>('a[href*="/album/"]')?.innerText?.trim();
    out.push({ n: (r.innerText.split('\n')[0] ?? '').trim(), t: { title, artists, album: album || undefined } });
  }
  return out;
}

/** key under which a rendered row is collected while scrolling: the same row seen twice is stored once */
export const rowKey = ({ n, t }: NumberedRow): string => `${n}|${t.title}|${t.artists[0]}`;

/** the collected rows in the order Spotify numbers them, with repeats of the same song (title + first artist) collapsed */
export function orderAndDedupe(seen: Map<string, GrabbedTrack>): GrabbedTrack[] {
  const ordered = [...seen.entries()].sort((a, b) => Number(a[0].split('|')[0]) - Number(b[0].split('|')[0])).map((e) => e[1]);
  const unique: GrabbedTrack[] = [];
  const keys = new Set<string>();
  for (const t of ordered) {
    const k = `${t.title.toLowerCase()}|${t.artists[0].toLowerCase()}`;
    if (!keys.has(k)) (keys.add(k), unique.push(t));
  }
  return unique;
}

/**
 * How many songs the open list has, when the page says so: the header's "150 songs" (any thousands separator), else the grid's
 * `aria-rowcount` less its column-header row. Null when neither is there.
 */
export function listTotal(doc: ParentNode, grid: Element | null): number | null {
  for (const s of doc.querySelectorAll('[data-testid="entity-header"] span')) {
    const m = (s.textContent ?? '').trim().match(/^(\d[\d,.\s]*)\s+songs?\b/i);
    if (m) return Number(m[1].replace(/[,.\s]/g, ''));
  }
  const rc = Number(grid?.getAttribute('aria-rowcount'));
  if (!grid || !Number.isFinite(rc) || rc <= 0) return null;
  return grid.querySelector('[role="columnheader"]') ? rc - 1 : rc;
}

/**
 * The public playlists a profile's playlists page (open.spotify.com/user/<id>/playlists) shows: playlist links inside <main>, in
 * page order, each once. The sidebar ("Your Library") is outside <main> and is ignored.
 */
export function profilePlaylistIds(doc: ParentNode): string[] {
  const main = doc.querySelector('main');
  if (!main) return [];
  const ids: string[] = [];
  for (const a of main.querySelectorAll('a[href*="/playlist/"]')) {
    if (a.closest('nav')) continue;
    const id = a.getAttribute('href')?.match(/\/playlist\/([A-Za-z0-9]{22})/)?.[1];
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}
