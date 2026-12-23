# Spotify Lyrics Overlay

Live lyrics for Spotify, floating over your editor, your browser or anything else.
Free and open source: no ads, no tracking, nothing to
buy.

**[Download for Windows or Mac](https://github.com/AHSharan/Spotify-lyrics-overlay/releases/latest)**,
open it, play a song. No account needed. The Mac version is new and in beta.

![The overlay following a song line by line, jumping to a clicked line, changing colour with the next song, and in compact mode](docs/demo.gif)

- Lyrics follow the song line by line; click a line to jump there
- Colours come from the album cover, or pick your own; four fonts
- Compact mode: three lines and the player on one small card, as wide as you like
- Click-through mode, so it never gets in the way of your work
- Plain JavaScript and Electron, no framework, easy to change

![Two songs with their own colours, and the settings](docs/looks.png)

## Install

Both downloads are under
[Releases](https://github.com/AHSharan/Spotify-lyrics-overlay/releases/latest).
Neither is signed with a paid certificate, so your system warns you the first time.
If you would rather not click past that, [run it from source](#run-from-source).

### Windows

1. Open the `.exe`. It installs for your user only and starts by itself. If Windows
   warns about an unknown publisher, choose **More info → Run anyway**.
2. Play something in the Spotify desktop app.

### Mac (beta)

1. Open the `.dmg` and drag the app into **Applications**. It runs on Apple silicon
   and Intel.
2. Open the app. macOS will block it the first time: go to **System Settings →
   Privacy & Security**, scroll down and choose **Open Anyway**.
3. Play something in the Spotify desktop app, and choose **Allow** when macOS asks
   whether the overlay may control Spotify. That is how it sees the current song.

The overlay has no Dock icon; close it with its ×. If something is off, please open an
[issue](https://github.com/AHSharan/Spotify-lyrics-overlay/issues) with your macOS version.

### Connect Spotify (optional, better)

Without an account, the overlay sees what the Spotify app on this computer is
playing. Connected, it also follows your phone, the web player and podcasts.

Spotify makes everyone bring their own Client ID for this, which takes a couple of
minutes, once:

1. In the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard),
   choose **Create app**. Any name and description will do.
2. Under **Redirect URIs**, add exactly `http://127.0.0.1:8888/callback`.
   `localhost`, or a slash at the end, will be rejected.
3. Tick **Web API**, save, and copy the **Client ID**. There is no secret to copy.
4. In the overlay, open settings, choose **Connect**, paste it, and approve access
   in the browser tab that opens.

## Controls

| Control | What it does |
| --- | --- |
| Click a lyric line | Jump the song to that line |
| Right-click a lyric line | Mark it as the one being sung, if the lyrics are out of step |
| Click the cover | Open the song in Spotify |
| Drag the progress bar | Jump anywhere in the song |
| Scroll the lyrics | Read ahead; they return to the song after 4 seconds |
| Drag the left or right side in Compact | Make it wider or narrower; the width is remembered |
| Drag anywhere else | Move the window; it snaps to screen edges and remembers its place |
| Previous, play/pause, next | Control Spotify |
| Sliders button | Open settings; click anywhere outside them, or press <kbd>Esc</kbd>, to close |
| × | Close |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> (<kbd>⌘</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> on a Mac) | Toggle click-through, so clicks pass to whatever is underneath; the lock button also turns it off |

The buttons appear when the pointer is over the overlay. With a connected account,
Spotify only accepts jumping, pausing and skipping from Premium users; the overlay
then tries the Spotify app on this computer instead.

## Settings

| Setting | Choices |
| --- | --- |
| Layout | **Full**, or **Compact**: the last, current and next line above the player |
| Theme | **Album** (coloured by the current cover), **Dark**, **Light**, **Color** (any colour you pick with the slider) |
| Background | **Solid**, **Sheer**, **Ghost** — only the panel fades, never the text |
| Font | **Sans**, **Serif**, **Mono**, **Hand**, for the lyrics |
| Text size | **S**, **M**, **L** |
| Position | **Left**, **Center** |

Refresh, connecting Spotify and click-through are in the same panel.

The overlay collapses to a slim bar when nothing is playing or no lyrics were
found.

## Run from source

```bash
git clone https://github.com/AHSharan/Spotify-lyrics-overlay.git
cd Spotify-lyrics-overlay
npm ci
npm start
```

Node 18 or newer. `npm start` is all you need — the server runs inside the
Electron process, so there is no second terminal.

`npm test` runs the unit tests. To skip pasting a Client ID while developing, copy
`.env.example` to `.env` and set `SPOTIPY_CLIENT_ID`.

Building the Windows and Mac downloads is covered in [BUILDING.md](BUILDING.md).

## Known limitations

**Some songs only have approximate timing.** Timed lyrics come from LRCLIB. When
it has none for a song, the app falls back to plain text and spreads the lines
evenly across the track, which drifts on long intros and instrumental breaks.
The overlay says "Approximate timing" when that happens. Right-clicking the
line that is actually being sung re-anchors it for the rest of the song.

**Connecting needs your own Client ID.** Spotify limits an app like this to a
handful of users, so one shared ID cannot serve everyone. Since 2026 Spotify also
asks for a Premium account to create one. See
[Spotify's announcement](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security).

**Connected with 1.1.0?** Jumping, pausing and skipping use a permission that older
logins did not ask for. The overlay offers to connect again when it is needed.

**Not every song has lyrics.** Remixes, live versions and anything obscure are
often missing. The overlay collapses to its slim bar when a track comes back
empty.

**The Mac version is in beta.** Every build is opened on a Mac automatically, but it
has had little use with real music so far.

**No Linux download.** With a connected account it should work from source, but that
is untested.

## How it works

Electron main process starts an Express server on `127.0.0.1:8888` (falling
back to 8889 or 8890 if that port is busy), then opens the overlay window. The
server gets the current song from a connected Spotify account (PKCE OAuth). When there
is none, a small script asks this computer instead: PowerShell on Windows, `osascript`
on a Mac. It looks up lyrics on LRCLIB, then Lyrics.ovh, caching them to disk. What each of them receives is in
[PRIVACY.md](PRIVACY.md).

Your Client ID, refresh token, window position, and cached lyrics all live in
your user data folder, never in the install directory or the repo:
`%APPDATA%\electron-spotify-lyrics` on Windows,
`~/Library/Application Support/electron-spotify-lyrics` on a Mac.

```
├── src/
│   ├── main.js              # Electron main process, window, IPC
│   ├── preload.js           # contextBridge: API port, layout, dragging, click-through
│   ├── server.js            # Express: PKCE auth, playback, controls, lyrics cache
│   ├── lyrics.js            # Lyrics lookup and timestamp parsing
│   ├── media/
│   │   ├── index.js         # What Spotify plays on this computer, same for both systems
│   │   ├── windows.ps1      # Asks Windows
│   │   └── mac.js           # Asks the Spotify app on a Mac
│   ├── renderer.html        # UI markup
│   ├── renderer.js          # Polling, lyric sync, settings, first-run setup
│   └── styles.css           # Styles
├── test/                    # Unit tests, and a check that opens the built Mac app
├── build/                   # Icons
├── docs/                    # README pictures
├── electron-builder.yml     # How the two downloads are made
└── .github/workflows/       # Tests and builds both, and publishes releases
```

## Contributing

Pull requests are welcome. For anything substantial, open an issue first.

## License

MIT — see [LICENSE](LICENSE).

## Acknowledgments

Not made, endorsed or supported by Spotify; its name and logo belong to Spotify AB.
Song details and covers come from Spotify, timed lyrics from
[LRCLIB](https://lrclib.net), and plain ones from [Lyrics.ovh](https://lyrics.ovh).
