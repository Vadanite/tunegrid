import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DIFFICULTY_PRESETS,
  MASK_PRESETS,
  THEME_GRAMMAR_HELP,
  canExportToCrosstune,
  describeLevel,
  preflight,
  randomSeed,
  rememberSongs,
  rerollClip,
  rerollClue,
  toCrosstuneState,
  withSymbols,
  type AnswerKind,
  type EnrichedTrack,
  type Entry,
  type LayoutKind,
  type MaskPreset,
  type Puzzle,
  type Track,
  type LeakFlag,
} from '@tunegrid/core';
import {
  DEFAULT_MAX_PLAYLISTS,
  fullReadSummary,
  ingest,
  makePuzzle,
  mergeGrabs,
  rankForEnrichment,
  readLinksInFull,
  runEnrich,
  profileResolverFor,
  type Settings,
  type SourceConfig,
} from '../../src/pipeline';
import { chromeTabs, pagesLine } from '../../src/readPages';
import { EtaTracker, fetchEmbed, UNMATCHED_HELP, formatEta, matchEstimate, sourceRowText, sourceRows, mergeUnmatched, unmatchedText, type UnmatchedSong } from '@tunegrid/sources';
import { LOAD_STEPS, type LoadStatus, type PanelToBg } from '../../src/messages';
import { readSummary } from '../../src/readList';
import { JOB_KEY, KEEP_OPEN_HINT, interruptedNote, type JobKind } from '../../src/jobMarker';
import { NEEDS_PUZZLE, generateBlocker, loadBlocker, rerollBlocker, restoreBlocker } from '../../src/disabledReasons';
import { moreSourcesOpen, spotifyTabKind, tabButtonLabel, type SpotifyTabKind } from '../../src/musicTab';
import { generateButton } from '../../src/generateButton';
import { NumberField } from '../../src/NumberField';
import { maskClue } from '../../src/spoilerFree';
import { clipErrorText } from '../../src/clipError';
import { failedGenerateText } from '../../src/keepPuzzle';
import { PUZZLE_KEY, restorablePuzzle } from '../../src/savedPuzzle';
import { mergeStored } from '../../src/storedSettings';
import { prepareState, uncheckedClips } from '../../src/naming';
import { asFlags } from '../../src/made';
import { addPreset, effectiveLinks, linksIn, presetName, removePreset, renamePreset, toggleActive, type NameLookups } from '../../src/presets';
import type { GrabResult } from '../spotify.content';


const hasChrome = typeof chrome !== 'undefined' && !!chrome.storage?.local;
async function load<T>(key: string, fallback: T): Promise<T> {
  try {
    if (hasChrome) return ((await chrome.storage.local.get(key))[key] as T) ?? fallback;
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
async function save(key: string, v: unknown) {
  try {
    if (hasChrome) await chrome.storage.local.set({ [key]: v });
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

const DEFAULT_SOURCES: SourceConfig = {
  owner: 'me',
  embedUrls: '',
  presets: [],
  activePresets: [],
  grabs: [],
  lastfm: { user: '', kind: 'top' },
  pasted: '',
};
const DEFAULT_SETTINGS: Settings = { lastfmKey: '', enrichLimit: 40, serverUrl: 'http://localhost:8787', hideSongs: false, allowUnverified: false };

interface Opts {
  theme: string;
  strictness: 'strict' | 'loose';
  width: number;
  height: number;
  layout: LayoutKind;
  mask: MaskPreset;
  difficulty: number;
  kinds: AnswerKind[];
  maxWords: number;
  seed: number;
  /** the user typed this seed: keep it when the panel opens again (otherwise every session starts from a new one) */
  seedPinned?: boolean;
}
const DEFAULT_OPTS: Opts = {
  theme: '', strictness: 'loose', width: 13, height: 13, layout: 'freeform', mask: 'circle', difficulty: 5, kinds: ['TITLE', 'ARTIST', 'LYRIC', 'CATEGORY'], maxWords: 28, seed: 1,
};
const ALL_KINDS: AnswerKind[] =['TITLE', 'ARTIST', 'LYRIC', 'CATEGORY', 'ALBUM'];
const KIND_NAMES: Record<AnswerKind, string> = { TITLE: 'Titles', ARTIST: 'Artists', LYRIC: 'Lyric words', CATEGORY: 'Categories', ALBUM: 'Album titles (off by default)' };

export function App() {
  const [sources, setSources] = useState<SourceConfig>(DEFAULT_SOURCES);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [opts, setOpts] = useState<Opts>(DEFAULT_OPTS);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<'music' | 'puzzle' | 'preview' | 'send'>('music');
  const [leaks, setLeaks] = useState<LeakFlag[]>([]);
  // flags made from Crosstune's puzzle page arrive through storage
  useEffect(() => {
    const on = (ch: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && ch.tunegrid_leaks) setLeaks(asFlags(ch.tunegrid_leaks.newValue));
    };
    try {
      chrome.storage?.onChanged?.addListener(on);
    } catch {
      /* not in the extension (tests / preview) */
    }
    return () => {
      try {
        chrome.storage?.onChanged?.removeListener(on);
      } catch {
        /* ignore */
      }
    };
  }, []);
  /** songs Apple Music could not match, kept until they match or are cleared, so they can be checked and fixed (R2) */
  const [unmatched, setUnmatched] = useState<UnmatchedSong[]>([]);
  /** songs used by the last puzzles, most recent first: the next puzzle picks them last */
  const [recent, setRecent] = useState<string[]>([]);
  const [loadStatus, setLoadStatus] = useState<LoadStatus | null>(null);
  const [grabbing, setGrabbing] = useState<string | null>(null);
  const [grabMsg, setGrabMsg] = useState<string | null>(null);
  /** the Spotify list in the tab you're looking at, for "Use the Spotify tab I'm on" (P3) */
  const [spotifyTab, setSpotifyTab] = useState<{ kind: SpotifyTabKind; title?: string } | null>(null);
  const [moreOpenState, setMoreOpenState] = useState<boolean | null>(null);
  useEffect(() => {
    if (!hasChrome || !chrome.tabs) return;
    const look = async () => {
      const [t] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
      const kind = spotifyTabKind(t?.url);
      setSpotifyTab(kind ? { kind, title: t?.title } : null);
    };
    void look();
    const onAct = () => void look();
    const onUpd = (_id: number, info: { url?: string; title?: string; status?: string }) => { if (info.url || info.title || info.status === 'complete') void look(); };
    chrome.tabs.onActivated.addListener(onAct);
    chrome.tabs.onUpdated.addListener(onUpd);
    return () => { chrome.tabs.onActivated.removeListener(onAct); chrome.tabs.onUpdated.removeListener(onUpd); };
  }, []);
  /** "Read every playlist in full": progress text while it runs, and the way to cancel it */
  const [reading, setReading] = useState<string | null>(null);
  const readAbort = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** why the last Load into Crosstune / Restore failed: cleared when one of them works (E7) */
  const [actionError, setActionError] = useState<string | null>(null);
  const [enriched, setEnriched] = useState<EnrichedTrack[]>([]);
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [hasBackup, setHasBackup] = useState(false);
  const [rerollN, setRerollN] = useState(1);
  const lastIngest = useRef<{ key: string; tracks: Track[] } | null>(null);
  /** songs in the library as last read (null until the first Generate): "Tracks to match" is only an upper limit (P8) */
  const [librarySize, setLibrarySize] = useState<number | null>(null);
  /** the library as last read, for the per-source rows on the Music tab (H5) */
  const [library, setLibrary] = useState<Track[]>([]);

  useEffect(() => {
    (async () => {
      setSources(mergeStored(await load<unknown>('tunegrid_sources', null), DEFAULT_SOURCES));
      { const old = await load<unknown[]>('tunegrid_leaks', []); setLeaks(old.filter((x): x is LeakFlag => typeof x === 'object' && x !== null)); } // older versions stored whole-song blocks: dropped
      setRecent((await load<unknown[]>('tunegrid_recent', [])).filter((x): x is string => typeof x === 'string'));
      setUnmatched(await load<UnmatchedSong[]>('tunegrid_unmatched', []));
      // the last puzzle, with its rerolls, so closing the panel doesn't lose it (E6)
      const saved = restorablePuzzle(await load<unknown>(PUZZLE_KEY, null)); // checked field by field: a damaged one is ignored (F6)
      if (saved) setPuzzle(saved);
      // a job left running when the panel was closed stopped with it: say so once (P9a)
      const stopped = interruptedNote(await load<unknown>(JOB_KEY, null), Date.now());
      if (stopped) { setError(stopped); await save(JOB_KEY, null); }
      // saved objects get every field the panel reads: one saved by an older version may lack some (F7)
      setSettings(mergeStored(await load<unknown>('tunegrid_settings', null), DEFAULT_SETTINGS));
      const savedOpts = await load<unknown>('tunegrid_opts', null);
      let o = savedOpts ? mergeStored(savedOpts, DEFAULT_OPTS) : null;
      // one-time migration: album titles used to be on by default; now they are filtered out unless you opt in
      if (o && !(await load('tunegrid_albums_v2', false))) {
        o = { ...o, kinds: o.kinds.filter((k) => k !== 'ALBUM') };
        await save('tunegrid_albums_v2', true);
      }
      // a new session starts from a new seed (the saved one would rebuild the last puzzle), unless you typed that seed yourself
      setOpts(o ? { ...o, seed: o.seedPinned && o.seed ? o.seed : randomSeed() } : (p) => ({ ...p, seed: randomSeed() }));
      setLoaded(true);
      if (hasChrome) {
        chrome.runtime.sendMessage({ type: 'GET_BACKUP' } satisfies PanelToBg).then((r) => setHasBackup(!!r?.has), () => {});
      }
    })();
  }, []);
  // progress of "Load into Crosstune editor" (sent by the background and the crosstune.io page script)
  useEffect(() => {
    if (!hasChrome) return;
    const on = (m: LoadStatus) => m?.type === 'LOAD_STATUS' && setLoadStatus(m);
    chrome.runtime.onMessage.addListener(on);
    return () => chrome.runtime.onMessage.removeListener(on);
  }, []);
  useEffect(() => { if (loaded) save('tunegrid_sources', sources); }, [sources, loaded]);
  useEffect(() => { if (loaded) save('tunegrid_settings', settings); }, [settings, loaded]);
  useEffect(() => { if (loaded) save('tunegrid_opts', opts); }, [opts, loaded]);
  // only a finished puzzle is saved: while a new one is built (puzzle cleared), the saved one stays (E6)
  useEffect(() => { if (loaded && puzzle) save(PUZZLE_KEY, puzzle); }, [puzzle, loaded]);

  const addLog = (m: string) => setLog((l) => [...l.slice(-6), m]);
  /** marks a job as running while it runs, so a panel closed mid-job can say so when reopened (P9a) */
  const jobStarted = (kind: JobKind) => void save(JOB_KEY, { kind, startedAt: Date.now() });
  const jobEnded = () => void save(JOB_KEY, null);
  const set = <K extends keyof Opts>(k: K, v: Opts[K]) => setOpts((o) => ({ ...o, [k]: v }));

  // ---- saved presets: a link under a name, switched on/off with one click (several at once) ----
  const [presetUrl, setPresetUrl] = useState('');
  const [presetNameText, setPresetNameText] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [addingPreset, setAddingPreset] = useState(false);
  const [editingPreset, setEditingPreset] = useState<{ id: string; name: string } | null>(null);
  const presets = sources.presets ?? [];
  const activePresets = sources.activePresets ?? [];
  const nameLookups: NameLookups = {
    embedName: async (u) => (await fetchEmbed((url, init) => fetch(url, init), u, 'me')).name,
    profileName: async (id) => (await profileResolverFor(settings)(id)).name,
  };
  /** save links as presets (new ones are switched on); the name is what you typed, else the profile / playlist name from Spotify */
  async function savePresets(urls: string[], typed?: string) {
    if (!urls.length) return;
    setSavingPreset(true);
    try {
      let list = presets;
      const added: string[] = [];
      for (const url of urls) {
        const r = addPreset(list, url, await presetName(url, urls.length === 1 ? typed : undefined, nameLookups));
        list = r.list;
        if (r.added) added.push(r.added.id);
      }
      setSources((p) => ({ ...p, presets: list, activePresets: [...new Set([...(p.activePresets ?? []), ...added])] }));
    } finally {
      setSavingPreset(false);
    }
  }

  /** read every playlist of the links above in full: the extension opens each playlist page itself, reads it and comes back */
  async function readAllLinks() {
    setGrabMsg(null);
    if (!hasChrome) return setGrabMsg('This only works inside the installed extension.');
    const ctrl = new AbortController();
    readAbort.current = ctrl;
    setReading('Finding the playlists…');
    jobStarted('read');
    try {
      const tabs = chromeTabs();
      const r = await readLinksInFull(effectiveLinks(sources), {
        resolveProfile: profileResolverFor(settings, tabs),
        tabs,
        maxPlaylists: settings.maxPlaylists ?? DEFAULT_MAX_PLAYLISTS,
        signal: ctrl.signal,
        onProgress: (pr) => setReading(`Reading ${pagesLine(pr)}…`),
      });
      if (r.reads.length) setSources((prev) => ({ ...prev, grabs: mergeGrabs(prev.grabs ?? [], r.reads) }));
      setGrabMsg(fullReadSummary(r).join('\n'));
    } catch (e) {
      setGrabMsg((e as Error).message);
    } finally {
      readAbort.current = null;
      setReading(null);
      jobEnded();
    }
  }

  /** read every song of the Spotify playlist / album / Liked Songs page open in this window (scrolls the list for you) */
  async function grabFromTab() {
    setGrabMsg(null);
    if (!hasChrome) return setGrabMsg('This only works inside the installed extension.');
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.startsWith('https://open.spotify.com/')) return setGrabMsg('Open a Spotify playlist, album or Liked Songs page in this window first (the tab you are looking at), then press the button.');
    setGrabbing('Reading… 0 songs');
    const onMsg = (m: { type?: string; count?: number; total?: number | null }) =>
      m?.type === 'GRAB_PROGRESS' && setGrabbing(m.total ? `Reading… ${m.count} of ${m.total} songs` : `Reading… ${m.count} songs`);
    chrome.runtime.onMessage.addListener(onMsg);
    try {
      const r: GrabResult | null = await chrome.tabs.sendMessage(tab.id, { type: 'GRAB_TRACKS' }).catch(() => null);
      if (!r) setGrabMsg('Could not reach the Spotify page. Reload that Spotify tab once (it was opened before the extension was installed or reloaded), then try again.');
      else if (!r.ok || !r.name || !r.tracks) setGrabMsg(r.error ?? 'Nothing was read.');
      else {
        const { name, tracks } = r;
        // same page read again → replaces its earlier read; a different page is ADDED (even if the two share a title)
        setSources((p) => ({ ...p, grabs: [...(p.grabs ?? []).filter((g) => (r.id ? g.id !== r.id : g.name !== name)), { id: r.id, name, tracks }] }));
        const summary = readSummary({ name, songs: tracks.length, read: r.read ?? tracks.length, total: r.total ?? null, complete: !r.partial, reason: r.reason ?? 'all' });
        setGrabMsg(`${summary} Use it again anytime: it is remembered, and a link to this playlist now uses the full read.`);
      }
    } finally {
      chrome.runtime.onMessage.removeListener(onMsg);
      setGrabbing(null);
    }
  }

  /** the user heard the answer in this clip or read it in this hint: that window of the preview and that exact clue are not used again
   *  (the song itself stays available for other clips and answers) */
  const flagKey = (e: Entry) => `${e.audio.trackKey}|${e.clip.startSec}|${e.answer}|${e.clue.text}`;
  function flagLeak(e: Entry) {
    const f: LeakFlag = { trackKey: e.audio.trackKey, start: e.clip.startSec, end: e.clip.startSec + e.clip.durationSec, answer: e.answer, clue: e.clue.text };
    const next = [...leaks.filter((x) => `${x.trackKey}|${x.start}|${x.answer}|${x.clue}` !== flagKey(e)), f];
    setLeaks(next);
    void save('tunegrid_leaks', next);
  }

  /** Cancel for Generate: stops matching promptly; everything matched so far stays cached (P7) */
  const genAbort = useRef<AbortController | null>(null);

  async function onGenerate(newSeed = false) {
    const ctrl = new AbortController();
    genAbort.current = ctrl;
    // the puzzle you had (with its rerolls) comes back if this one fails or is cancelled (E5)
    const previous = puzzle;
    setError(null);
    setActionError(null);
    setPuzzle(null);
    setLog([]);
    jobStarted('generate');
    try {
      const seed = newSeed ? randomSeed() : opts.seed;
      if (newSeed) setOpts((o) => ({ ...o, seed, seedPinned: false }));
      setBusy('Reading your music…');
      setProgress(0.02);
      const key = JSON.stringify(sources) + settings.lastfmKey;
      let tracks = lastIngest.current?.key === key ? lastIngest.current.tracks : null;
      if (!tracks) {
        const r = await ingest(sources, settings, addLog, hasChrome ? chromeTabs() : undefined);
        r.notes.forEach(addLog);
        tracks = r.tracks;
        lastIngest.current = { key, tracks };
        setLibrarySize(tracks.length);
        setLibrary(tracks);
      }
      if (!tracks.length) throw new Error('No tracks found. Add a public playlist link, read a Spotify page (Music tab), give a Last.fm user, or paste "Artist - Title" lines.');
      const ranked = rankForEnrichment(tracks, opts.theme, seed, recent);
      setBusy(`Matching ${Math.min(ranked.length, settings.enrichLimit)} tracks on Apple Music, fetching lyrics, aligning previews…`);
      const eta = new EtaTracker();
      const res = await runEnrich(ranked, settings.enrichLimit, (p) => {
        const weight = { itunes: [0, 0.6], lyrics: [0.6, 0.8], align: [0.8, 1] }[p.phase];
        setProgress(weight[0] + (weight[1] - weight[0]) * (p.done / Math.max(1, p.total)));
        setBusy(`${p.phase === 'itunes' ? 'Apple Music match' : p.phase === 'lyrics' ? 'Lyrics' : 'Aligning previews'} ${p.done}/${p.total}${p.skipped ? ` (+${p.skipped} not on Apple Music)` : ''}${p.message && !settings.hideSongs ? ' — ' + p.message : ''} · about ${formatEta(eta.update(p))} left`);
      }, ctrl.signal);
      setEnriched(res.tracks);
      const nextUnmatched = mergeUnmatched(unmatched, res.unmatched, new Set(res.tracks.map((t) => t.key)));
      setUnmatched(nextUnmatched);
      void save('tunegrid_unmatched', nextUnmatched);
      addLog(`${res.tracks.length} tracks ready.`);
      if (res.dropped.length) addLog(`NOMATCH\u0001${res.dropped.length}\u0001${res.dropped.join(' | ')}`);
      setBusy('Placing words…');
      const p = await makePuzzle(res.tracks, {
        seed, theme: opts.theme, strictness: opts.strictness, width: opts.width, height: opts.height, layout: opts.layout, maskPreset: opts.mask,
        difficulty: opts.difficulty, kinds: opts.kinds, includeAlbums: opts.kinds.includes('ALBUM'), allowUnverified: settings.allowUnverified, leakFlags: leaks, recentTracks: recent, maxWords: opts.maxWords, maxSize: 15,
      });
      setPuzzle(p);
      const nextRecent = rememberSongs(recent, p);
      setRecent(nextRecent);
      void save('tunegrid_recent', nextRecent);
      setSel(null);
      setTab('preview');
    } catch (e) {
      const msg = (e as Error).message;
      if (previous) {
        setPuzzle(previous);
        if (newSeed) setOpts((o) => ({ ...o, seed: previous.seed, seedPinned: false }));
      }
      if (ctrl.signal.aborted) {
        setError(failedGenerateText('Cancelled. The songs matched so far are saved, so the next Generate starts where this one stopped.', !!previous));
        return;
      }
      // the one way out besides more songs, which only the extension offers
      setError(failedGenerateText(/could not be proven safe/.test(msg) && !settings.allowUnverified ? `${msg} Or tick "Allow clips I can't verify" on the Puzzle tab: those clips are marked “check by ear” and may contain the answer.` : msg, !!previous));
    } finally {
      setBusy(null);
      setProgress(0);
      jobEnded();
    }
  }

  const issues = useMemo(() => (puzzle ? preflight(puzzle) : []), [puzzle]);
  const moreOpen = moreOpenState ?? moreSourcesOpen({ owner: sources.owner, lastfmUser: sources.lastfm.user, lastfmKey: settings.lastfmKey, pasted: sources.pasted, serverUrl: settings.serverUrl, defaultServerUrl: DEFAULT_SETTINGS.serverUrl });
  // why a control is disabled, shown beside it (H4b)
  const loadWhyNot = puzzle ? loadBlocker({ issues: issues.length, width: puzzle.width, height: puzzle.height, inExtension: hasChrome, working: loadStatus?.state === 'working' }) : null;
  const restoreWhyNot = restoreBlocker({ hasBackup, inExtension: hasChrome });
  const generateWhyNot = generateBlocker({ busy: !!busy, kinds: opts.kinds.length });
  const rerollWhyNot = rerollBlocker({ matchedSongs: enriched.length });
  // a seed you typed is used, not replaced by a random one (E1)
  const genButton = generateButton({ hasPuzzle: !!puzzle, seed: opts.seed, seedPinned: opts.seedPinned });

  async function loadIntoCrosstune() {
    if (!puzzle) return;
    setLoadStatus({ type: 'LOAD_STATUS', step: 1, of: 5, state: 'working', text: 'Checking the puzzle and building the draft…' });
    const { state, autoOpen, autoCreate, autoCreateBlocked } = await prepareState(puzzle);
    if (autoCreateBlocked) setActionError(autoCreateBlocked);
    const r = await chrome.runtime.sendMessage({ type: 'LOAD_PUZZLE', state, autoOpen, autoCreate, notice: autoCreateBlocked ?? undefined } satisfies PanelToBg).catch(() => null);
    if (!r?.ok) {
      setActionError(r?.error ?? 'Could not open Crosstune.');
      setLoadStatus({ type: 'LOAD_STATUS', step: 2, of: 5, state: 'error', text: r?.error ?? 'Could not open Crosstune.' });
    } else {
      setActionError(null);
      setHasBackup(true);
    }
  }
  async function restoreDraft() {
    const r = await chrome.runtime.sendMessage({ type: 'RESTORE_DRAFT' } satisfies PanelToBg).catch(() => null);
    setActionError(r?.ok ? null : (r?.error ?? 'Nothing to restore.'));
  }
  function downloadJson() {
    if (!puzzle) return;
    const blob = new Blob([JSON.stringify(canExportToCrosstune(puzzle) ? toCrosstuneState(puzzle) : puzzle, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tunegrid-${puzzle.seed}.json`;
    a.click();
  }

  return (
    <div className="app">
      <header className="appbar">
        <svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true"><rect width="64" height="64" rx="14" fill="var(--logo-bg)" /><g fill="var(--logo-fg)"><rect x="10" y="10" width="14" height="14" rx="3" /><rect x="26" y="10" width="14" height="14" rx="3" opacity=".55" /><rect x="42" y="26" width="12" height="14" rx="3" /><rect x="10" y="26" width="14" height="14" rx="3" opacity=".55" /></g><circle cx="46" cy="46" r="9" fill="var(--logo-accent)" /><circle cx="46" cy="46" r="3" fill="var(--logo-bg)" /></svg>
        <div className="brand"><b>Tunegrid</b><span>music crosswords for Crosstune</span></div>
        {puzzle && <span className="pill">{puzzle.entries.length} words · {puzzle.width}×{puzzle.height}</span>}
      </header>
      <nav className="tabs" role="tablist">
        {([['music', '♫', 'Music'], ['puzzle', '⚙', 'Puzzle'], ['preview', '▦', 'Preview'], ['send', '➤', 'Send']] as const).map(([k, ic, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} disabled={(k === 'preview' || k === 'send') && !puzzle} title={(k === 'preview' || k === 'send') && !puzzle ? NEEDS_PUZZLE : undefined}>
            <i>{ic}</i>{label}{k === 'preview' && puzzle ? <em>{puzzle.entries.length}</em> : null}
          </button>
        ))}
      </nav>
      <div className="tabbody">
        {tab === 'music' && (
          <>
              <section>
                <h2>Your music</h2>
                {/* first screen (P3): one input, then Generate — the tab you're on, or a pasted link; the rest under "More sources" */}
                {spotifyTab && (
                  <>
                    <button className="primary" disabled={!!grabbing || !!reading} onClick={grabFromTab}>{grabbing ?? tabButtonLabel(spotifyTab.kind, spotifyTab.title)}</button>
                    <p className="hint">Reads every song of that list from the page itself (any length), then press Generate.</p>
                  </>
                )}
                <label>Saved presets</label>
                {presets.length === 0 ? (
                  <p className="hint">Save playlists or profiles here under a name, then click them to switch them on or off. Switch on as many as you like — they are all used when you press Generate.</p>
                ) : (
                  <div className="presets">
                    {presets.map((p) => (
                      <div key={p.id} className="preset">
                        {editingPreset?.id === p.id ? (
                          <>
                            <input type="text" autoFocus value={editingPreset.name} onChange={(e) => setEditingPreset({ id: p.id, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { setSources((s0) => ({ ...s0, presets: renamePreset(s0.presets ?? [], p.id, editingPreset.name) })); setEditingPreset(null); } if (e.key === 'Escape') setEditingPreset(null); }} />
                            <button className="small" onClick={() => { setSources((s0) => ({ ...s0, presets: renamePreset(s0.presets ?? [], p.id, editingPreset.name) })); setEditingPreset(null); }}>OK</button>
                          </>
                        ) : (
                          <>
                            <button className={'preset-btn' + (activePresets.includes(p.id) ? ' on' : '')} aria-pressed={activePresets.includes(p.id)} title={p.url} onClick={() => setSources((s0) => ({ ...s0, activePresets: toggleActive(s0.activePresets ?? [], p.id) }))}>{activePresets.includes(p.id) ? '✓ ' : ''}{p.name}</button>
                            <button className="small" title="Rename" aria-label={'Rename ' + p.name} onClick={() => setEditingPreset({ id: p.id, name: p.name })}>✎</button>
                            <button className="small" title="Remove" aria-label={'Remove ' + p.name} onClick={() => setSources((s0) => ({ ...s0, presets: removePreset(s0.presets ?? [], p.id), activePresets: (s0.activePresets ?? []).filter((x) => x !== p.id) }))}>×</button>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {presets.length > 0 && (
                  <p className="hint">{activePresets.filter((id) => presets.some((p) => p.id === id)).length} of {presets.length} switched on. <button className="small" onClick={() => setSources((s0) => ({ ...s0, activePresets: presets.map((p) => p.id) }))}>all</button> <button className="small" onClick={() => setSources((s0) => ({ ...s0, activePresets: [] }))}>none</button></p>
                )}
                {!addingPreset ? (
                  <button className="small" onClick={() => setAddingPreset(true)}>+ Add a preset</button>
                ) : (
                  <>
                    <div className="row">
                      <input type="text" autoFocus placeholder="Playlist or profile link to save" value={presetUrl} onChange={(e) => setPresetUrl(e.target.value)} />
                      <input type="text" placeholder="Name (optional)" value={presetNameText} onChange={(e) => setPresetNameText(e.target.value)} />
                    </div>
                    <div className="row">
                      <button className="fit" disabled={savingPreset || linksIn(presetUrl).length === 0} onClick={async () => { await savePresets(linksIn(presetUrl), presetNameText); setPresetUrl(''); setPresetNameText(''); setAddingPreset(false); }}>{savingPreset ? 'Saving…' : 'Save preset'}</button>
                      <button className="fit" onClick={() => { setAddingPreset(false); setPresetUrl(''); setPresetNameText(''); }}>Cancel</button>
                    </div>
                    <p className="hint">No name? It uses the profile or playlist name from Spotify.</p>
                  </>
                )}
                {linksIn(sources.embedUrls).length > 0 && (
                  <button className="small" disabled={savingPreset} onClick={async () => { await savePresets(linksIn(sources.embedUrls)); setSources((s0) => ({ ...s0, embedUrls: '' })); }}>☆ Save the link{linksIn(sources.embedUrls).length === 1 ? '' : 's'} pasted below as preset{linksIn(sources.embedUrls).length === 1 ? '' : 's'}</button>
                )}
                <label>{spotifyTab ? 'Or paste a Spotify link' : 'Paste a Spotify link'}</label>
                <textarea placeholder={'https://open.spotify.com/playlist/…'} value={sources.embedUrls} onChange={(e) => setSources({ ...sources, embedUrls: e.target.value })} />
                <p className="hint">A Spotify playlist, album, artist or public profile link, or an Apple Music playlist link (every song) — no login. Then press Generate. More links: one per line.</p>
                {effectiveLinks(sources).trim() && (
                  <>
                <div className="row">
                  <button disabled={!!reading || !!grabbing} onClick={readAllLinks}>{reading ?? 'Read every playlist in these links in full'}</button>
                  {reading && <button className="small fit" onClick={() => readAbort.current?.abort()}>Cancel</button>}
                  {reading && <p className="hint">{KEEP_OPEN_HINT}</p>}
                </div>
                    <p className="hint">Spotify links give the first 100 songs of each playlist; this reads every song.</p>
                  </>
                )}
        {grabMsg && <p className="note" style={{ whiteSpace: 'pre-line' }}>{grabMsg}</p>}
        {library.length > 0 && (
          <ul className="source-rows">
            {sourceRows(library, enriched.length ? new Set(enriched.map((t) => t.key)) : null, unmatched).map((r) => (
              <li key={r.name} className={r.cut ? 'warn' : ''}>{sourceRowText(r)}</li>
            ))}
          </ul>
        )}
        {unmatched.length > 0 && (
          <details className="unmatched">
            <summary>{unmatched.length} song{unmatched.length === 1 ? '' : 's'} not found on Apple Music (not used)</summary>
            <ul>
              {unmatched.map((u) => (
                <li key={u.key}>{u.artist} — {u.title /* never an answer (not matched), so the spoiler-free setting does not hide it */}{u.from ? <span className="muted"> · {u.from}</span> : null}{u.reason === 'error' ? <span className="muted"> · lookup failed, try again</span> : null}</li>
              ))}
            </ul>
            <p className="hint">{UNMATCHED_HELP}</p>
            <div className="row">
              <button className="small" onClick={() => void navigator.clipboard?.writeText(unmatchedText(unmatched))}>Copy the list</button>
              <button className="small" onClick={() => { setUnmatched([]); void save('tunegrid_unmatched', []); }}>Clear</button>
            </div>
          </details>
        )}
        {(sources.grabs ?? []).map((g) => (
          <div key={g.id ?? g.name} className="chips"><span className="chip">{g.name} · {g.tracks.length} songs</span><button className="small" onClick={() => setSources((p) => ({ ...p, grabs: (p.grabs ?? []).filter((x) => (g.id ? x.id !== g.id : x.name !== g.name)) }))}>remove</button></div>
        ))}

                <details className="more-sources" open={moreOpen} onToggle={(e) => setMoreOpenState((e.target as HTMLDetailsElement).open)}>
                  <summary>More sources — Liked Songs and other pages, Last.fm, a song list or CSV, your name</summary>
                <p className="hint">Paste any of these, one per line — no login, no account: a Spotify playlist, album, artist or <b>public profile</b> link (a profile reads that person's public playlists: the extension opens their profile page in a tab for a moment), or an <b>Apple Music playlist, album or song link</b> (a shared playlist gives every song; copy it from music.apple.com — exact, never mismatched). Spotify gives the first 100 tracks of each playlist; for a bigger one use <b>Read every playlist in full</b> below. <b>Even split:</b> every link or profile gets an equal share of the puzzle, and inside a profile every playlist gets an equal share.</p>
                <div className="row">
                  <div><label>Playlists per profile</label><NumberField min={1} max={50} fallback={DEFAULT_MAX_PLAYLISTS} value={settings.maxPlaylists ?? DEFAULT_MAX_PLAYLISTS} onCommit={(n) => setSettings((st) => ({ ...st, maxPlaylists: n }))} /></div>
                </div>
                <p className="hint">Opens each playlist's Spotify page in a tab of its own, reads every song (not just 100), closes it and comes back here. Keep this window in front while it reads. A profile link uses its first {settings.maxPlaylists ?? DEFAULT_MAX_PLAYLISTS} public playlists.</p>
{!spotifyTab && (
                  <>
                <label>Whole Spotify page <span className="chip">any length</span></label>
        <button disabled={!!grabbing || !!reading} onClick={grabFromTab}>{grabbing ?? 'Read all songs from the Spotify page open in this tab'}</button>
        <p className="hint">Open a Spotify playlist, album or your Liked Songs in this browser (logged in is fine), then press this: it scrolls the list and reads every row, so it is not limited to 100 songs. Each list gets an equal share of the puzzle.</p>
                  </>
                )}
                <label>Name (for “From … top tracks”)</label>
                <input type="text" value={sources.owner} onChange={(e) => setSources({ ...sources, owner: e.target.value })} />

        <label>Tunegrid server <span className="chip">optional</span></label>
        <input type="text" value={settings.serverUrl} onChange={(e) => setSettings({ ...settings, serverUrl: e.target.value.trim() })} />
        <p className="hint">Only a fallback for profile links: the extension reads a profile's playlists from its page itself, and asks the Tunegrid website (<code>pnpm dev</code>, address above) only if that fails. Playlist, album and Apple Music links never need it.</p>

        <label>Last.fm</label>
                <div className="row">
                  <input type="text" placeholder="username" value={sources.lastfm.user} onChange={(e) => setSources({ ...sources, lastfm: { ...sources.lastfm, user: e.target.value } })} />
                  <select className="fit" value={sources.lastfm.kind} onChange={(e) => setSources({ ...sources, lastfm: { ...sources.lastfm, kind: e.target.value as 'top' } })}>
                    <option value="top">top tracks</option><option value="loved">loved</option><option value="recent">recent</option>
                  </select>
                </div>
                <input type="password" placeholder="Last.fm API key" value={settings.lastfmKey} onChange={(e) => setSettings({ ...settings, lastfmKey: e.target.value.trim() })} style={{ marginTop: 4 }} />

                <label>Paste a song list or CSV</label>
                <textarea placeholder={'Artist - Title\nTitle by Artist\n…or a CSV with Track Name / Artist Name(s)'} value={sources.pasted} onChange={(e) => setSources({ ...sources, pasted: e.target.value })} />
                <input type="file" accept=".csv,.txt" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setSources({ ...sources, pasted: await f.text() }); }} />
        <p className="hint"><b>Accepted formats</b> (one per line): <code>Title by Artist</code> · <code>Artist - Title</code> · a CSV with Track Name / Artist Name(s) columns · Apple Music playlist / album / song links. Several artists: <code>Title by Artist 1, Artist 2</code>. <b>More than 100 songs:</b> use a CSV from Exportify, or Spotify's own <i>Account → Privacy → Download your data</i> files (Playlist1.json / YourLibrary.json — paste or upload them here; each playlist gets an equal share). A line that is just <i>"Title artist"</i> with no <code>by</code> or <code>-</code> cannot be read — it will be listed as skipped.</p>
                </details>
              </section>


          </>
        )}
        {tab === 'puzzle' && (
          <>
              <section>
                <h2>Puzzle settings</h2>
                <label>Theme <span className="chip">free text + filters</span></label>
                <input type="text" placeholder='night drive   ·   artist:"Adele"   ·   decade:90s -sad' value={opts.theme} onChange={(e) => set('theme', e.target.value)} />
                <p className="hint" title={THEME_GRAMMAR_HELP.join('\n')}>{THEME_GRAMMAR_HELP.slice(0, 3).join(' · ')}</p>
                <div className="row">
                  <label className="inline fit"><input type="radio" checked={opts.strictness === 'loose'} onChange={() => set('strictness', 'loose')} />Loose</label>
                  <label className="inline fit"><input type="radio" checked={opts.strictness === 'strict'} onChange={() => set('strictness', 'strict')} />Strict</label>
                </div>

                <label>Difficulty — {describeLevel(opts.difficulty)}</label>
                <div className="slider">
                  <input type="range" min={1} max={10} value={opts.difficulty} onChange={(e) => set('difficulty', Number(e.target.value))} />
                  <b>{opts.difficulty}</b>
                </div>
                <div className="presets">
                  {Object.entries(DIFFICULTY_PRESETS).map(([n, v]) => <button key={n} className="small" onClick={() => set('difficulty', v)}>{n}</button>)}
                </div>

                <div className="row">
                  <div><label>Width</label><NumberField min={4} max={15} fallback={13} value={opts.width} onCommit={(n) => set('width', n)} /></div>
                  <div><label>Height</label><NumberField min={4} max={15} fallback={13} value={opts.height} onCommit={(n) => set('height', n)} /></div>
                  <div><label>Max words</label><NumberField min={4} max={80} fallback={28} value={opts.maxWords} onCommit={(n) => set('maxWords', n)} /></div>
                </div>
                <p className="hint">Crosstune's editor allows 4–15 per side.</p>

                <label>Layout</label>
                <select value={opts.layout} onChange={(e) => set('layout', e.target.value as LayoutKind)}>
                  <option value="freeform">Freeform (Crosstune style)</option>
                  <option value="compact">Compact (dense)</option>
                  <option value="symmetric">Symmetric</option>
                  <option value="shaped">Shaped</option>
                  <option value="blocked">Blocked (needs a big library)</option>
                  <option value="barred">Barred (experimental)</option>
                </select>
                {opts.layout === 'shaped' && (
                  <select value={opts.mask} onChange={(e) => set('mask', e.target.value as MaskPreset)} style={{ marginTop: 4 }}>
                    {MASK_PRESETS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                )}

                <label className="inline"><input type="checkbox" checked={settings.hideSongs} onChange={(e) => setSettings({ ...settings, hideSongs: e.target.checked })} />Spoiler-free preview: hide song names and answers (shown as “song #1”…)</label>

        <label className="inline"><input type="checkbox" checked={settings.allowUnverified} onChange={(e) => setSettings({ ...settings, allowUnverified: e.target.checked })} />Allow clips I can't verify (from the song itself, marked “check by ear”) — more songs, but a clip may contain the answer</label>

        {recent.length > 0 && (
          <p className="hint">↻ Songs from your last puzzles are picked last, so a new puzzle uses other songs when your music has enough. <button className="small" onClick={() => { setRecent([]); void save('tunegrid_recent', []); }}>forget them</button></p>
        )}
        {leaks.length > 0 && (
          <p className="hint">🚩 {leaks.length} clip/hint{leaks.length === 1 ? '' : 's'} flagged as giving an answer away: those moments and wordings won’t be used again (the songs still are). <button className="small" onClick={() => { setLeaks([]); void save('tunegrid_leaks', []); }}>unblock all</button></p>
        )}

        <label>Answers</label>
                <div className="chips">
                  {ALL_KINDS.map((k) => (
                    <label className="inline" key={k}>
                      <input type="checkbox" checked={opts.kinds.includes(k)} onChange={(e) => set('kinds', e.target.checked ? [...opts.kinds, k] : opts.kinds.filter((x) => x !== k))} />
                      {KIND_NAMES[k]}
                    </label>
                  ))}
                </div>

                <div className="row">
                  <div><label>Seed</label><input type="number" value={opts.seed} onChange={(e) => setOpts((o) => ({ ...o, seed: Number(e.target.value) >>> 0, seedPinned: true }))} /></div>
                  <div className="fit"><label>&nbsp;</label><button onClick={() => setOpts((o) => ({ ...o, seed: randomSeed(), seedPinned: false }))} title="New random seed">🎲</button></div>
                  <div><label>Tracks to match</label><NumberField min={10} max={1000} fallback={40} value={settings.enrichLimit} onCommit={(n) => setSettings((st) => ({ ...st, enrichLimit: n }))} /></div>
                </div>
                <p className={settings.enrichLimit > 60 ? 'hint warn' : 'hint'}>Songs are picked at random from your whole library (theme matches first). Matching on Apple Music is limited to ~18 songs a minute, so <b>{matchEstimate(settings.enrichLimit, librarySize).label} ≈ {formatEta(matchEstimate(settings.enrichLimit, librarySize).seconds)} the first time</b>{settings.enrichLimit > 60 ? ' — higher numbers are noticeably slower' : ''}; songs you have already used are instant (cached). Same music + settings + seed = same puzzle.</p>

              </section>

          </>
        )}
        {tab === 'preview' && (puzzle ? (
          <>
              {puzzle && (
                <PuzzleView
                  leaks={leaks}
                  onFlag={flagLeak}
                  hide={settings.hideSongs}
                  setHide={(v) => setSettings({ ...settings, hideSongs: v })}
                  puzzle={puzzle}
                  sel={sel}
                  setSel={setSel}
                  issues={issues.length}
                  onReroll={(id, what) => {
                    const n = rerollN;
                    setRerollN(n + 1);
                    setPuzzle((p) => (p ? (what === 'clue' ? rerollClue(p, id, enriched, n) : rerollClip(p, id, enriched, n)) : p));
                  }}
                  onAgain={() => onGenerate(true)}
                  rerollWhyNot={rerollWhyNot}
                />
              )}


          </>
        ) : <p className="empty">Generate a puzzle first — then you can listen to every clip here.</p>)}
        {tab === 'send' && (puzzle ? (
          <>
              {puzzle && (
                <section>
                  <h2>Send to Crosstune</h2>
                  <label>Puzzle name</label>
                  <input type="text" placeholder="Automatic: “Tunegrid 1”, “Tunegrid 2”…" value={settings.puzzleName ?? ''} onChange={(e) => setSettings({ ...settings, puzzleName: e.target.value })} />
                  <label className="inline"><input type="checkbox" checked={settings.autoOpenEditor !== false} onChange={(e) => setSettings({ ...settings, autoOpenEditor: e.target.checked })} />Open the editor automatically after loading (you review, then press Create)</label>
                  <label className="inline"><input type="checkbox" checked={settings.autoCreate === true} onChange={(e) => setSettings({ ...settings, autoCreate: e.target.checked })} />Also press “Create Puzzle” for me under that name</label>
                  {settings.autoCreate === true && puzzle && uncheckedClips(puzzle) > 0 && (
                    <div className="err">
                      <p className="note">This puzzle has {uncheckedClips(puzzle)} clip{uncheckedClips(puzzle) === 1 ? '' : 's'} marked “check by ear” (Tunegrid could not prove they avoid the answer), so it will NOT press Create for you.</p>
                      <label className="inline"><input type="checkbox" checked={settings.autoCreateUnverified === true} onChange={(e) => setSettings({ ...settings, autoCreateUnverified: e.target.checked })} />Create anyway (I accept that those clips may give an answer away)</label>
                    </div>
                  )}
                  {settings.autoCreate === true && <p className="hint warn">⚠ This saves the puzzle to your Crosstune profile without you reviewing it first. You must be logged in to Crosstune. It never ticks “submit to be featured”, and it won’t auto-create a puzzle that has clips marked “check by ear”.</p>}
                  {issues.length > 0 && (
                    <div className="err">
                      {issues.slice(0, 5).map((i, k) => <p className="note" key={k}>⚠ {settings.hideSongs ? i.message.replace(/(Clue for|Entry missing from grid:|Grid contains an unplanned word:|No Apple Music track for|Answer) [^:]*/i, '$1 …') : i.message}</p>)}
                      <p className="note">Fix these (reroll the clue/clip, or generate again) before loading.</p>
                    </div>
                  )}
                  <button className="primary" disabled={issues.length > 0 || !canExportToCrosstune(puzzle) || !hasChrome || loadStatus?.state === 'working'} title={loadWhyNot ?? undefined} onClick={loadIntoCrosstune}>{loadStatus?.state === 'working' ? 'Loading into Crosstune…' : 'Load into Crosstune editor'}</button>
                  {loadWhyNot && <p className="hint" role="status">{loadWhyNot}</p>}
          {loadStatus && (
            <div className="loadsteps" aria-live="polite">
              <div className="progress"><div style={{ width: `${(loadStatus.state === 'done' ? 5 : loadStatus.step - (loadStatus.state === 'error' ? 1 : 0.5)) * 20}%` }} /></div>
              <ol>
                {LOAD_STEPS.map((label, i) => (
                  <li key={label} className={i + 1 < loadStatus.step || loadStatus.state === 'done' ? 'ok' : i + 1 === loadStatus.step ? (loadStatus.state === 'error' ? 'bad' : 'now') : ''}>{i + 1 < loadStatus.step || loadStatus.state === 'done' ? '✓' : i + 1 === loadStatus.step ? (loadStatus.state === 'error' ? '✕' : '…') : '○'} {label}</li>
                ))}
              </ol>
              <p className={loadStatus.state === 'error' ? 'note err' : 'note'}>{loadStatus.text}</p>
            </div>
          )}
                  <p className="hint">Opens crosstune.io/create with this draft. Review it there, log in and click <i>Create &amp; Get Share Link</i> yourself — this extension never publishes.</p>
                  <div className="row" style={{ marginTop: 6 }}>
                    <button onClick={downloadJson}>Download JSON</button>
                    <button disabled={!!restoreWhyNot} title={restoreWhyNot ?? undefined} onClick={restoreDraft}>Restore my previous draft</button>
                  </div>
                  {restoreWhyNot && <p className="hint">{restoreWhyNot}</p>}
                </section>
              )}

          </>
        ) : <p className="empty">Generate a puzzle first.</p>)}
      </div>
      <footer className="dock">
        {busy && (<><div className="progress"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div><p className="note">{busy}</p><p className="hint">{KEEP_OPEN_HINT}</p></>)}
        {error && <p className="err note">{error} <button className="small" aria-label="Dismiss this message" title="Dismiss" onClick={() => setError(null)}>×</button></p>}
        {actionError && <p className="err note">{actionError} <button className="small" aria-label="Dismiss this message" title="Dismiss" onClick={() => setActionError(null)}>×</button></p>}
        {!busy && log.slice(-3).map((l, i) => <p className="hint" key={i}>{renderLog(l, settings.hideSongs)}</p>)}
        {generateWhyNot && <p className="hint" role="status">{generateWhyNot}</p>}
        <div className="row">
          <button className="primary" disabled={!!busy || !!generateWhyNot} title={generateWhyNot ?? undefined} onClick={() => onGenerate(genButton.newSeed)}>{busy ? 'Working…' : genButton.label}</button>
          {busy && <button className="fit" onClick={() => genAbort.current?.abort()}>Cancel</button>}
        </div>
      </footer>
    </div>
  );
}

export function PuzzleView({ puzzle, sel, setSel, issues, onReroll, onAgain, hide, setHide, leaks, onFlag, rerollWhyNot = null }: { leaks: LeakFlag[]; onFlag: (e: Entry) => void; hide: boolean; setHide: (v: boolean) => void; puzzle: Puzzle; sel: string | null; setSel: (id: string | null) => void; issues: number; onReroll: (id: string, what: 'clue' | 'clip') => void; onAgain: () => void; rerollWhyNot?: string | null }) {
  const isFlagged = (e: Entry) => leaks.some((x) => x.trackKey === e.audio.trackKey && x.start === e.clip.startSec && x.answer === e.answer && x.clue === e.clue.text);
  const selEntry = puzzle.entries.find((e) => e.id === sel);
  const selCells = new Set<string>();
  if (selEntry) for (let i = 0; i < selEntry.answer.length; i++) selCells.add(selEntry.dir === 'ACROSS' ? `${selEntry.row},${selEntry.col + i}` : `${selEntry.row + i},${selEntry.col}`);
  const nums = new Map(puzzle.entries.map((e) => [`${e.row},${e.col}`, e.number]));
  const pre = new Set(puzzle.prefilled);
  const [showLettersRaw, setShowLetters] = useState(true);
  const showLetters = showLettersRaw && !hide; // spoiler-free mode never shows the solution
  // song #n: the same audio song always gets the same number, in order of first appearance
  const songNo = new Map<string, number>();
  for (const e of puzzle.entries) if (!songNo.has(e.audio.trackKey)) songNo.set(e.audio.trackKey, songNo.size + 1);
  // spoiler-free: clue texts name songs and artists too, masked with the same song numbers (E3)
  const maskSongs = [...new Map(puzzle.entries.map((e) => [e.audio.trackKey, { title: e.audio.title, artist: e.audio.artist, no: songNo.get(e.audio.trackKey)! }])).values()];
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  /** entry id → why its clip didn't play (E4) */
  const [clipErr, setClipErr] = useState<Record<string, string>>({});
  const failed = (id: string, err: unknown) => {
    setPlaying((p) => (p === id ? null : p));
    setClipErr((m) => ({ ...m, [id]: clipErrorText(err) }));
  };

  const token = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  function stopAll() {
    window.clearInterval(timer.current);
    audio.current?.pause();
  }
  // One clip at a time. A token makes every older click's pending listeners/timers harmless, which is what used to cut
  // clips short. We also wait for the seek to finish before measuring the window.
  function play(e: Entry) {
    const my = ++token.current;
    const a = (audio.current ??= new Audio());
    stopAll();
    setPlaying(e.id);
    setClipErr((m) => { const n = { ...m }; delete n[e.id]; return n; });
    a.onerror = () => token.current === my && failed(e.id, a.error);
    const start = e.clip.startSec;
    const end = start + e.clip.durationSec;
    const run = () => {
      if (token.current !== my) return;
      let started = false;
      const go = () => {
        if (started || token.current !== my) return;
        started = true;
        a.play().then(
          () => {
            timer.current = window.setInterval(() => {
              if (token.current !== my) return window.clearInterval(timer.current);
              if (a.currentTime >= end - 0.03 || a.ended) {
                stopAll();
                setPlaying((p) => (p === e.id ? null : p));
              }
            }, 40);
          },
          (err) => token.current === my && failed(e.id, err),
        );
      };
      if (Math.abs(a.currentTime - start) < 0.05) return go();
      a.addEventListener('seeked', go, { once: true });
      window.setTimeout(go, 2500); // some servers answer seeks slowly: start anyway
      a.currentTime = start;
    };
    if (a.src !== e.audio.previewUrl) {
      a.src = e.audio.previewUrl;
      a.addEventListener('loadedmetadata', run, { once: true });
      a.load();
    } else run();
  }

  return (
    <section>
      <h2>Preview — {puzzle.entries.length} words · {puzzle.width}×{puzzle.height}</h2>
      <div className="stat">
        <span>layout: {puzzle.layoutUsed ? `${puzzle.layoutUsed} (fallback)` : puzzle.layout}</span>
        <span>difficulty target {puzzle.difficulty.target} → estimated {puzzle.difficulty.estimated}</span>
        <span>seed {puzzle.seed}</span>
      </div>
      {puzzle.warnings.map((w, i) => <p className="note warn" key={i}>⚠ {hide ? w.replace(/"[^"]*"/g, 'an answer') : w}</p>)}
      {rerollWhyNot && <p className="hint" role="status">{rerollWhyNot}</p>}
      <label className="inline"><input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />Spoiler-free: hide song names and answers (songs shown as “song #1”…)</label>
      <label className="inline"><input type="checkbox" checked={showLetters} disabled={hide} onChange={(e) => setShowLetters(e.target.checked)} />Show solution letters</label>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${puzzle.width}, minmax(14px, 1fr))`, width: '100%' }}>
        {withSymbols(puzzle).cells.flatMap((row, r) =>
          row.map((ch, c) => {
            const k = `${r},${c}`;
            return (
              <div key={k} className={`cell ${ch ? '' : 'void'} ${selCells.has(k) ? 'sel' : ''} ${pre.has(k) ? 'pre' : ''}`}>
                {nums.has(k) && <span className="n">{nums.get(k)}</span>}
                {ch && (showLetters || pre.has(k)) ? ch : ''}
              </div>
            );
          }),
        )}
      </div>
      {issues > 0 && <p className="err note">{issues} pre-flight issue(s) — see below.</p>}
      <div>
        {puzzle.entries.map((e) => (
          <div key={e.id} className={`entry ${sel === e.id ? 'sel' : ''}`} onClick={() => setSel(e.id)}>
            <div className="row">
              <span className="ans fit">{e.number}{e.dir === 'ACROSS' ? 'A' : 'D'} · {showLetters ? e.answer : '•'.repeat(e.answer.length)} <span className="hint">({e.enumeration.join(',')})</span></span>
              <span className="fit"><button className="small play" onClick={(ev) => { ev.stopPropagation(); play(e); }}>{playing === e.id ? '♪ …' : `▶ ${e.clip.durationSec}s`}</button></span>
            </div>
            <div className="clue">{hide ? maskClue(e.clue.text, maskSongs) : e.clue.text}</div>
            <div className="chips">
              <span className="chip">{e.kind.toLowerCase()}</span>
              <span className="chip">{e.clip.kind.replace(/_/g, ' ').toLowerCase()}</span>
              <span className="chip" title="confidence that the clip avoids the answer">safe {Math.round(e.clip.safeConfidence * 100)}%</span>
              {e.clip.swapped && <span className="chip warn" title={hide ? undefined : e.clip.note}>audio: other song by the artist</span>}
              {e.clip.note?.startsWith('UNSAFE') && <span className="chip err">check by ear!</span>}
              <span className="chip">≈{e.estDifficulty.toFixed(1)}</span>
              <button className="small" disabled={!!rerollWhyNot} title={rerollWhyNot ?? undefined} onClick={(ev) => { ev.stopPropagation(); onReroll(e.id, 'clue'); }}>🔀 clue</button>
              <button className="small" disabled={!!rerollWhyNot} title={rerollWhyNot ?? undefined} onClick={(ev) => { ev.stopPropagation(); onReroll(e.id, 'clip'); }}>🎧 clip</button>
              <button className="small" disabled={isFlagged(e)} title="The audio or the clue gives the answer away: this part of the song and this wording won't be used again" onClick={(ev) => { ev.stopPropagation(); onFlag(e); }}>{isFlagged(e) ? '🚩 flagged' : '⚐ flag: gives it away'}</button>
            </div>
            {clipErr[e.id] && <p className="err note" role="alert">{clipErr[e.id]}</p>}
            <div className="hint">audio: {hide ? `song #${songNo.get(e.audio.trackKey)}` : `${e.audio.title} — ${e.audio.artist}`} · {e.clip.startSec}s–{e.clip.startSec + e.clip.durationSec}s</div>
          </div>
        ))}
      </div>
      <button style={{ marginTop: 8 }} onClick={onAgain}>🎲 Generate again with a new seed</button>
    </section>
  );
}

function renderLog(l: string, hide: boolean): string {
  // notes that quote the user's own song lines ("Could not read 2 line(s) …: Problems iann dior | …")
  if (hide && l.startsWith('Could not read')) return l.replace(/: .*$/, ': (lines hidden)');
  if (!l.startsWith('NOMATCH\u0001')) return l;
  const [, n, names] = l.split('\u0001');
  return hide ? `${n} song${n === '1' ? '' : 's'} had no Apple Music match (names hidden)` : `No Apple Music match (skipped): ${names}`;
}
