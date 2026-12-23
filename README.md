# Spotify Lyrics Overlay

A compact always-on-top desktop overlay showing what Spotify is playing, with
lyrics that follow the song line by line and colours taken from the album cover.

## Screenshots

<img width="420" height="630" alt="image" src="https://github.com/user-attachments/assets/0020c40d-a996-4347-98ab-5e833b6bdb9f" />
<img width="2549" height="1532" alt="image" src="https://github.com/user-attachments/assets/2bd2af7c-3820-498e-91bb-e46eda4698f8" />

## Install

1. Download the installer from [Releases](https://github.com/AHSharan/Spotify-lyrics-overlay/releases)
   and run it. It installs per-user, so no admin rights are needed.

   Windows SmartScreen will warn you, because the build is unsigned — **More
   info → Run anyway**.

2. Launch the app. It asks for a Spotify **Client ID** once. To get one:

   1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard)
      and log in.
   2. **Create app**. Any name and description will do.
   3. Under **Redirect URIs**, add exactly:

      ```
      http://127.0.0.1:8888/callback
      ```

      Character for character. `localhost` instead of `127.0.0.1`, or a
      trailing slash, will be rejected at login.
   4. Tick **Web API**, save, then copy the **Client ID** from the app's
      settings page. There is no client secret to copy — this app uses PKCE.

3. Paste the Client ID into the overlay and hit **Save**.

4. Click **Log In to Spotify**. Authorise in the browser tab that opens, and you
   are done — the session is remembered, so this is a one-time step.

Start playing something on any Spotify client and lyrics will appear.

## Controls

| Control | What it does |
| --- | --- |
| Click a lyric line | Jump the song to that line (needs Spotify Premium) |
| Right-click a lyric line | Mark it as the one being sung, if the lyrics are out of step |
| Drag the progress bar | Jump anywhere in the song (needs Spotify Premium) |
| Scroll the lyrics | Read ahead; they return to the song after 4 seconds |
| Drag anywhere else | Move the window; it snaps to screen edges and remembers its place |
| Previous, play/pause, next | Control Spotify (needs Spotify Premium) |
| Sliders button | Open settings; click anywhere outside them, or press <kbd>Esc</kbd>, to close |
| × | Close |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> | Toggle click-through, so clicks pass to whatever is underneath; the lock button also turns it off |

The buttons appear when the pointer is over the overlay.

## Settings

| Setting | Choices |
| --- | --- |
| Layout | **Full**, or **Compact**: the last, current and next line floating over a slim bar |
| Theme | **Album** (coloured by the current cover), **Dark**, **Light** |
| Background | **Solid**, **Sheer**, **Ghost** — only the panel fades, never the text |
| Text size | **S**, **M**, **L** |
| Position | **Left**, **Center** |

Refresh, log in or out and click-through are in the same panel.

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

Optionally, copy `.env.example` to `.env` and set `SPOTIPY_CLIENT_ID` to
pre-fill the first-run screen. It is a convenience, not a requirement.

`npm test` runs the lyrics lookup tests.

Building the Windows installer is covered in [BUILDING.md](BUILDING.md).

## Known limitations

**Some songs only have approximate timing.** Timed lyrics come from LRCLIB. When
it has none for a song, the app falls back to plain text and spreads the lines
evenly across the track, which drifts on long intros and instrumental breaks.
The overlay says "Approximate timing" when that happens. Right-clicking the
line that is actually being sung re-anchors it for the rest of the song.

**Upgrading from 1.1.0 needs one more login.** Jumping within a song uses a
Spotify permission that older logins did not ask for. The overlay offers to log
in again the first time you click a line.

**You need your own Client ID.** A Spotify app starts in development mode,
which only serves users on an allowlist the app owner maintains, capped at 25.
Extending it requires a quota extension request to Spotify. That is why setup
asks you to create your own app rather than shipping a shared one — and it is
a Spotify policy, not something the app can work around.

**Not every song has lyrics.** Remixes, live versions and anything obscure are
often missing. The overlay collapses to its slim bar when a track comes back
empty.

**Windows only, for now.** The build config and the installer target Windows.
The code has nothing Windows-specific in it, but macOS and Linux builds are
untested, so they are not published.

## How it works

Electron main process starts an Express server on `127.0.0.1:8888` (falling
back to 8889 or 8890 if that port is busy), then opens the overlay window. The
server handles the PKCE OAuth exchange, proxies the Spotify playback endpoint,
and looks up lyrics on LRCLIB, then Lyrics.ovh, caching them to disk. Those two
services receive the song title and artist, and LRCLIB also the song length.

Your Client ID, refresh token, window position, and cached lyrics all live in
your user data folder — `%APPDATA%\electron-spotify-lyrics` on Windows — never
in the install directory or the repo.

```
├── main.js           # Electron main process, window, IPC
├── preload.js        # contextBridge: API port, layout, dragging, click-through
├── server.js         # Express: PKCE auth, playback proxy, lyrics cache
├── lyrics.js         # Lyrics lookup and timestamp parsing
├── renderer.html     # UI markup
├── renderer.js       # Polling, lyric sync, settings, first-run setup
├── styles.css        # Styles
├── test/             # Lyrics lookup tests
└── build/            # Icon resources for electron-builder
```

## Contributing

Pull requests are welcome. For anything substantial, open an issue first.

## License

MIT — see [LICENSE](LICENSE).

## Acknowledgments

Spotify Web API for playback data, [LRCLIB](https://lrclib.net) for timed lyrics
and [Lyrics.ovh](https://lyrics.ovh) for plain ones.
