# Privacy

Spotify Lyrics Overlay has no server, no accounts of its own, no analytics and no
ads. Its developer never receives anything about you or what you play.

## What leaves your computer

| Goes to | What | When |
| --- | --- | --- |
| [LRCLIB](https://lrclib.net) | Song title, artist and length | A song starts and its lyrics are not saved yet |
| [Lyrics.ovh](https://lyrics.ovh) | Song title and artist | LRCLIB has no lyrics for it |
| Spotify | Your sign-in, requests for the current song and its cover, and the buttons you press | Only if you connect an account |
| Spotify's image server | A request for the current cover | On a Mac, also without an account |
| GitHub | A request for the newest version number, nothing about you or your music | At most once a day while the app runs; if it fails, it is tried again sooner |

As with any website, these services also see your IP address.

## What stays on your computer

Your Client ID, Spotify sign-in, settings, window position and size, saved lyrics and
the last update check are kept in `%APPDATA%\electron-spotify-lyrics` on Windows, or
`~/Library/Application Support/electron-spotify-lyrics` on a Mac. Without a connected
account, the current song is read from Windows, or from the Spotify app on a Mac, and
no Spotify sign-in is involved.

Choosing **Other** as the font reads the names of your installed fonts, to list them.
They are not sent anywhere.

## Disconnecting and deleting

- **Disconnect** in the overlay's settings deletes your saved Spotify sign-in.
- To withdraw access on Spotify's side too, remove the app at
  [spotify.com/account/apps](https://www.spotify.com/account/apps).
- Deleting the folder above removes everything else.

Questions? Open an [issue](https://github.com/AHSharan/Spotify-lyrics-overlay/issues).
