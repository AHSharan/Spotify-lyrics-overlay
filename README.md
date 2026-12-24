# Spotify Lyrics Overlay

Live lyrics for Spotify, floating over your editor, your browser or anything else.
Free and open source: no ads, no tracking, nothing to
buy.

**[Download for Windows](https://github.com/AHSharan/Spotify-lyrics-overlay/releases/latest)**,
open it, play a song. No account or setup needed.

![The overlay following a song line by line, jumping to a clicked line, changing colour with the next song, and in compact mode](docs/demo.gif)

- Lyrics follow the song line by line; click a line to jump there
- Colours come from the album cover, or pick your own; use any font on your computer
- Compact mode: three lines and the player on one small card; make it wider, or
  taller for more lines
- Click-through mode, so it never gets in the way of your work
- Plain JavaScript and Electron, no framework, easy to change

![Two songs with their own colours, and the settings](docs/looks.png)

## Install

1. Download the installer from
   [Releases](https://github.com/AHSharan/Spotify-lyrics-overlay/releases/latest)
   and open it. It installs for your user only and starts by itself.
2. Play something in the Spotify desktop app.

Windows may warn about an unknown publisher, because the installer is not signed:
**More info → Run anyway**. If you would rather not, [run it from
source](#run-from-source).

When a newer version is out, the overlay says so once, with a **Download** button
that opens the Releases page. Settings keep a link to it. Nothing is downloaded or
installed by itself. Versions 1.3.0 and older do not tell you, so check Releases
yourself if you have one of those.

### Connect Spotify (optional, better)

Without an account, the overlay reads what the Spotify app on this PC is playing
from Windows. Connected, it also follows your phone, the web player and podcasts.

Spotify makes everyone bring their own Client ID for this, which takes a couple of
minutes, once:

1. In the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard),
   choose **Create app**. Any name and description will do.
2. Under **Redirect URIs**, add exactly `http://127.0.0.1:8888/callback`.
   `localhost`, or a slash at the end, will be rejected.
3. Tick **Web API**, save, and copy the **Client ID**. There is no secret to copy.
4. In the overlay, open settings, choose **Connect**, paste it, and approve access
   in the browser tab that opens.

Pasted the wrong one? Settings have a **Change your Client ID** link until you are
connected.

## Controls

| Control | What it does |
| --- | --- |
| Click a lyric line | Jump the song to that line |
| Right-click a lyric line | Mark it as the one being sung, if the lyrics are out of step |
| Click the cover | Open the song in Spotify |
| Drag the progress bar | Jump anywhere in the song |
| Scroll the lyrics | Read ahead; they return to the song after 4 seconds |
| Drag the left or right side in Compact | Make it wider or narrower; the width is remembered |
| Drag the top edge in Compact | Make it taller, for more lyric lines, or shorter; the height is remembered. An upper corner changes both |
| Drag anywhere else | Move the window; it snaps to screen edges and remembers its place |
| Previous, play/pause, next | Control Spotify |
| Sliders button | Open settings; click anywhere outside them, or press <kbd>Esc</kbd>, to close |
| × | Close |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> | Toggle click-through, so clicks pass to whatever is underneath; the lock button also turns it off |

The buttons appear when the pointer is over the overlay. With a connected account,
Spotify only accepts jumping, pausing and skipping from Premium users; the overlay
then tries the Spotify app on this PC instead.

## Settings

| Setting | Choices |
| --- | --- |
| Layout | **Full**, or **Compact**: the last, current and next line above the player, or more if you make it taller |
| Theme | **Album** (coloured by the current cover), **Dark**, **Light**, **Color** (any colour you pick with the slider) |
| Background | **Solid**, **Sheer**, **Ghost** — only the panel fades, never the text. In Compact, **Ghost** looks like clear glass |
| Font | **Sans**, **Serif**, **Mono**, **Hand**, or **Other**: any font installed on your computer. For the lyrics only |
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

Node 22.12 or newer. `npm start` is all you need — the server runs inside the
Electron process, so there is no second terminal.

`npm test` runs the unit tests. To skip pasting a Client ID while developing, copy
`.env.example` to `.env` and set `SPOTIPY_CLIENT_ID`.

Building the Windows installer is covered in [BUILDING.md](BUILDING.md).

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

**Windows only, for now.** Reading from the Spotify app uses Windows' own media
controls. With a connected account the rest should work on macOS and Linux, but
that is untested, so no builds are published.

## How it works

Electron main process starts an Express server on `127.0.0.1:8888` (falling
back to 8889 or 8890 if that port is busy), then opens the overlay window. The
server gets the current song from a connected Spotify account (PKCE OAuth), or from
Windows through a small PowerShell script when there is none, and looks up lyrics on
LRCLIB, then Lyrics.ovh, caching them to disk. What each of them receives is in
[PRIVACY.md](PRIVACY.md).

Your Client ID, refresh token, window position, and cached lyrics all live in
your user data folder — `%APPDATA%\electron-spotify-lyrics` on Windows — never
in the install directory or the repo.

```
├── main.js           # Electron main process, window, IPC
├── preload.js        # contextBridge: API port, layout, dragging, click-through
├── server.js         # Express: PKCE auth, playback, controls, lyrics cache
├── media.js          # Backup source: what Windows says Spotify is playing
├── media.ps1         # The script media.js runs to ask Windows
├── lyrics.js         # Lyrics lookup and timestamp parsing
├── updates.js        # Asks GitHub whether a newer version is out
├── renderer.html     # UI markup
├── renderer.js       # Polling, lyric sync, settings, first-run setup
├── styles.css        # Styles
├── test/             # Unit tests
├── PRIVACY.md        # What leaves your computer
├── docs/             # README pictures
└── build/            # Icon resources for electron-builder
```

## Contributing

Pull requests are welcome. For anything substantial, open an issue first.

## License

MIT — see [LICENSE](LICENSE).

## Acknowledgments

Not made, endorsed or supported by Spotify; its name and logo belong to Spotify AB.
Song details and covers come from Spotify, timed lyrics from
[LRCLIB](https://lrclib.net), and plain ones from [Lyrics.ovh](https://lyrics.ovh).
