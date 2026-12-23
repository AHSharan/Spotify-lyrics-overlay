# Building the downloads

Both come from this one repository, set up in `electron-builder.yml`. Each has to be
built on its own system:

```bash
npm ci
npm run build:win   # on Windows: dist/Spotify-Lyrics-Overlay-Windows-<version>.exe
npm run build:mac   # on a Mac:   dist/Spotify-Lyrics-Overlay-Mac-<version>.dmg
```

You rarely need to. GitHub tests and builds both for every pull request and every
change to `main`; the files are under **Artifacts** on the run's page.

## Releasing

1. Set the new version with `npm version <version> --no-git-tag-version` and merge it.
2. Tag that commit `v<version>` and push the tag.

GitHub then publishes one release with both files. If either build fails, nothing is
published.

## Mac notes

- **Signing.** `identity: '-'` signs the app without an Apple account. Without it,
  macOS says the app is damaged and offers no way to open it. Removing the first-time
  warning altogether needs a paid Apple Developer account and notarization.
- **Permission.** macOS asks once whether the app may control Spotify. To be asked
  again: `tccutil reset AppleEvents com.ahsharan.spotify-lyrics-overlay`.
- **Checking a build.** `bash test/smoke-mac.sh` opens the app from the `.dmg` and
  checks its signature, its server and its Spotify helper.

## Windows gotchas

These are the failures that actually come up on a clean Windows machine.

### `winCodeSign` fails to extract with a symlink error

electron-builder unpacks a `winCodeSign` bundle into its cache, and that
archive contains symlinks. Creating symlinks on Windows needs a privilege
normal accounts don't have, so extraction dies with something like
`ERROR: Cannot create symbolic link`.

Fix it once, either way:

- **Enable Developer Mode** — Settings → System → For developers → Developer
  Mode. This grants symlink creation permanently, and is the option to prefer.
- **Or run the terminal as Administrator** for a single build, just long
  enough to populate the cache.

The cache lives at `%LOCALAPPDATA%\electron-builder\Cache`. If a half-extracted
bundle is already there, delete that folder before retrying.

### The build hunts for a signing certificate

An unsigned build will otherwise stop looking for one. This repo sets
`signExecutable: false` under `win`, which covers it.

Use that and **not** `signAndEditExecutable: false`. The latter also disables
*resource editing*, which is the step that writes your icon and version
metadata into the .exe — you get a working build carrying the default Electron
icon, with only a line in the build log to tell you. If you hit certificate
errors anyway, belt and braces:

```bash
CSC_IDENTITY_AUTO_DISCOVERY=false npm run build:win
```

Unsigned installers make SmartScreen show a "Windows protected your PC"
warning — **More info → Run anyway**. Getting rid of that needs a real code
signing certificate, which costs money and is out of scope here.

### Installing needs admin rights

It shouldn't. `nsis` sets `oneClick: true` and `perMachine: false`, so
the installer runs per-user without questions and opens the app when done. If you see a
UAC prompt, check those two values haven't been changed.

### The icon

`build/icon.ico` must exist and be a real multi-size ICO — electron-builder
aborts if it is missing, and Windows renders a blank icon if the file is just a
renamed PNG. The committed one carries 16/24/32/48/64/128/256 px.

To regenerate it from `build/icon.png`:

```bash
python -c "from PIL import Image; im=Image.open('build/icon.png'); im.save('build/icon.ico', sizes=[(s,s) for s in (16,24,32,48,64,128,256)])"
```

## Verifying a Windows build

`npm start` runs from source and does **not** exercise the packaged paths.
Packaging is where `__dirname` becomes a read-only `app.asar`, so always test
the real thing:

1. Run `dist/Spotify-Lyrics-Overlay-Windows-<version>.exe`.
2. Launch the installed app from the Start menu.
3. Play a song in the Spotify app and confirm lyrics appear without connecting.
4. Connect an account, close the app and open it again. Staying connected confirms
   it reads and writes `userData` rather than the install folder.

If the app opens but the window is blank, the server failed to start; it will
normally say why in the window itself.
