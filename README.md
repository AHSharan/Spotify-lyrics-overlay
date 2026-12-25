# Spotify Lyrics Overlay

[![Latest release](https://img.shields.io/github/v/release/AHSharan/Spotify-lyrics-overlay)](https://github.com/AHSharan/Spotify-lyrics-overlay/releases/latest)
[![License: MIT](https://img.shields.io/github/license/AHSharan/Spotify-lyrics-overlay)](LICENSE)

Live Spotify lyrics in a small window that stays on top of your editor, your browser
or anything else.

### [Download for Windows or Mac](https://github.com/AHSharan/Spotify-lyrics-overlay/releases/latest)

Free and open source. No account needed, no ads, no tracking. The Mac version is in beta.

<p align="center">
  <img src="docs/demo.gif" width="420" alt="Lyrics on a pane of clear glass under a solid player. The overlay floats over code, a web page and a game, a clicked line jumps there, the card is dragged around, its colours turn from orange to purple to green with each album cover, and the lyrics are hidden to leave only the player">
</p>

- **Lyrics on glass.** The player stays solid and the lyrics float on clear glass, so you
  still see what is behind them. Want it all solid? That is one click in the settings.
- **Matches the album.** The colours come from the cover and change with every song. Or
  pick your own colour and any font on your computer.
- **Follows the song.** The lyrics move line by line. Click a line to jump there.
- **Stays out of the way.** Drag the edge of the lyrics shut to keep only the player.
  Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>
  (<kbd>⌘</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> on a Mac) and clicks go to the window
  underneath.
- **Easy to change.** Plain JavaScript and Electron, no framework.

| Glass | Album colours | Your own font and colour |
| --- | --- | --- |
| ![The compact card with a solid player, and the lyrics on clear glass above it](docs/glass.png) | ![The full window in purple, from a purple album cover](docs/full.png) | ![A green window with handwritten lyrics](docs/own.png) |

## Install

Neither download is signed with a paid certificate, so your system warns you the first
time. Both are [built from this repo by GitHub Actions](.github/workflows/build.yml), or
you can [run it from source](#run-from-source).

### Windows

1. Download the `.exe` from the
   [latest release](https://github.com/AHSharan/Spotify-lyrics-overlay/releases/latest)
   and open it. It installs for your user only and starts by itself.
2. Play a song in the Spotify desktop app.

If Windows warns about an unknown publisher, choose **More info → Run anyway**.

### Mac (beta)

1. Download the `.dmg` from the
   [latest release](https://github.com/AHSharan/Spotify-lyrics-overlay/releases/latest),
   open it and drag the app into **Applications**. It needs macOS 13 or
   newer, on Apple silicon or Intel.
2. Open the app. macOS blocks it the first time. Go to **System Settings → Privacy &
   Security**, scroll down and choose **Open Anyway**.
3. Play a song in the Spotify desktop app, and choose **Allow** when macOS asks whether
   the overlay may control Spotify. That is how it sees the song.

The overlay has no Dock icon. Close it with its ×.

### Updates

The overlay tells you when a new version is out, and leaves installing it to you.

### Connect Spotify (optional)

Without an account, the overlay shows what the Spotify app on this computer is playing.
Connected, it also follows your phone, the web player and podcasts.

<details>
<summary>How to connect, once, in a couple of minutes</summary>

<br>

Spotify limits an app like this to a handful of users, so everyone needs their own
Client ID. Since 2026 Spotify
[asks for a Premium account](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security)
to create one.

Spotify's [developer rules](https://developer.spotify.com/policy) do not allow combining
its data with song lyrics, so connecting is your own choice. The overlay works without it.

1. In the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard),
   choose **Create app**. Any name and description will do.
2. Under **Redirect URIs**, add exactly `http://127.0.0.1:8888/callback`.
   `localhost`, or a slash at the end, will be rejected.
3. Tick **Web API**, save, and copy the **Client ID**. You do not need the secret.
4. In the overlay, open settings, choose **Connect**, paste it, and approve access
   in the browser tab that opens.

Pasted the wrong one? Settings have a **Change your Client ID** link until you are
connected.

</details>

## Controls

| Do this | To |
| --- | --- |
| Click a lyric line | Jump the song to that line |
| Right-click a lyric line | Mark it as the one being sung, if the lyrics are out of step |
| Scroll the lyrics | Read ahead; they return to the song after 4 seconds |
| Click the cover | Open the song in Spotify |
| Drag the progress bar | Jump anywhere in the song |
| Drag the bottom edge in Full, or the top edge in Compact | Change the height of the lyrics. Push it all the way in to hide them, pull it back out to show them |
| Drag the sides in Compact | Change its width |
| Drag anywhere else | Move the window |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>, or <kbd>⌘</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> on a Mac | Let clicks pass through, or stop that. The lock button stops it too |

Point at the overlay to see its buttons. The sliders button opens the settings:

| Setting | Choices |
| --- | --- |
| Layout | **Full**, or **Compact**: a card with the lyrics above the player |
| Theme | **Album** (the colours of the cover), **Dark**, **Light**, or a **Color** you pick |
| Background | **Solid**, **Sheer** or **Ghost**, the starting look, which puts the lyrics on clear glass beside a solid player |
| Font | **Sans**, **Serif**, **Mono**, **Hand**, or **Other**: any font on your computer |
| Text size | **S**, **M** or **L** |
| Lyrics | **Left**, **Center**, or **Hide** to keep only the player. Dragging their edge all the way in does the same |

## Known limitations

- **Some songs only have approximate timing.** Without timed lyrics, the lines are
  spread evenly over the song, and the overlay says so. Right-click the line being
  sung to correct it.
- **Not every song has lyrics.** Remixes, live versions and lesser-known songs are often
  missing. The overlay then shrinks to a slim bar.
- **Connected without Premium**, Spotify refuses to jump, pause or skip. The overlay
  tries the Spotify app on this computer instead.
- **The Mac version is in beta.** Every build is opened on a Mac automatically, but it
  has had little use with real music so far. If something is off, open an
  [issue](https://github.com/AHSharan/Spotify-lyrics-overlay/issues) with your macOS version.
- **No Linux download.**

## Run from source

```bash
git clone https://github.com/AHSharan/Spotify-lyrics-overlay.git
cd Spotify-lyrics-overlay
npm ci
npm start
```

You need Node 22.12 or newer. [CONTRIBUTING.md](CONTRIBUTING.md) explains how the code
is laid out, and [BUILDING.md](BUILDING.md) how to make the downloads.

## Contributing

Bug reports, ideas and pull requests are welcome. For anything big, open an issue
first. If you use the overlay, a star helps other people find it.

## Privacy and license

[PRIVACY.md](PRIVACY.md) lists everything that leaves your computer. The code is under
the [MIT license](LICENSE).

Not made, endorsed or supported by Spotify; its name and logo belong to Spotify AB.
Song details and covers come from Spotify, timed lyrics from
[LRCLIB](https://lrclib.net), and plain ones from [Lyrics.ovh](https://lyrics.ovh).
The songs and covers in the pictures were made for them.
