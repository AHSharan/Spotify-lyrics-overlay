# Contributing

Thanks for having a look. Small fixes can go straight to a pull request. For anything
big, open an issue first, so nobody does work that cannot be merged.

## Setup

```bash
git clone https://github.com/AHSharan/Spotify-lyrics-overlay.git
cd Spotify-lyrics-overlay
npm ci
npm start
```

You need Node 22.12 or newer. The server runs inside the Electron process, so there is
no second terminal. If the installed overlay is open, close it first: only one can run
at a time.

To skip pasting a Client ID while developing, copy `.env.example` to `.env` and set
`SPOTIPY_CLIENT_ID`.

Run `npm test` before opening a pull request. The tests need no account and no
internet. [BUILDING.md](BUILDING.md) covers the installer.

## How it works

The Electron main process starts an Express server on `127.0.0.1:8888` (or 8889 or 8890
if that port is busy), then opens the overlay window. The window asks the server for
everything. Every request carries a key made at startup, so other programs and websites
cannot use the server.

The current song comes from a connected Spotify account (PKCE OAuth), or from Windows
through a small PowerShell script when there is none. Lyrics come from LRCLIB, then
Lyrics.ovh, and are cached on disk. What each of them receives is in
[PRIVACY.md](PRIVACY.md).

Settings, the sign-in, the window's place and saved lyrics live in
`%APPDATA%\electron-spotify-lyrics`, never in the install folder or the repo.

```
├── main.js           # Electron main process: window, moving, resizing, shortcuts
├── preload.js        # What the page may ask of the main process
├── server.js         # Express: sign-in, playback, controls, lyrics cache
├── media.js          # Backup source: what Windows says Spotify is playing
├── media.ps1         # The script media.js runs to ask Windows
├── lyrics.js         # Lyrics lookup and timestamp parsing
├── updates.js        # Asks GitHub whether a newer version is out
├── renderer.html     # The page
├── renderer.js       # Polling, lyric sync, settings, first-run setup
├── styles.css        # Styles
├── test/             # Unit tests
├── docs/             # README pictures
└── build/            # Icon for the installer
```
