import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  srcDir: '.',
  manifest: {
    name: 'Tunegrid for Crosstune',
    short_name: 'Tunegrid',
    description: 'Generate Crosstune music crosswords from your Spotify / Last.fm / CSV music — deterministic, no AI. Fills the Crosstune creator draft; you review and publish.',
    version: '0.1.0',
    minimum_chrome_version: '114',
    permissions: ['storage', 'sidePanel'],
    host_permissions: [
      'https://crosstune.io/*',
      'https://open.spotify.com/*',
      'https://itunes.apple.com/*',
      // public Apple Music playlist pages, for their song list (A1: the user asked for Apple Music playlist links, 2026-11-11)
      'https://music.apple.com/*',
      'https://audio-ssl.itunes.apple.com/*',
      'https://*.mzstatic.com/*',
      'https://lrclib.net/*',
      'https://ws.audioscrobbler.com/*',
    ],
    // The Tunegrid website can hand a puzzle to this extension ("Export to Crosstune"). Add your deployed origin here.
    externally_connectable: { matches: ['http://localhost/*', 'http://127.0.0.1/*'] },
    action: { default_title: 'Open Tunegrid' },
  },
  vite: () => ({ build: { target: 'es2022' } }),
});
