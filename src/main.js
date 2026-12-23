// Electron main process: starts the local Express server in-process, then opens the overlay.
const { app, BrowserWindow, ipcMain, shell, screen, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');

const IS_MAC = process.platform === 'darwin';

// Kept tight to the panel. Any larger and the transparent margin becomes an
// invisible click-catcher over whatever is underneath, which is worse than the
// drop shadow it would buy room for — so the panel uses a border, not a shadow.
const WINDOW_DEFAULTS = { width: 280, height: 420 };

// Sizes per view; styles.css uses the same numbers. In the compact layout the
// bar sits at the bottom and everything else opens upwards from it.
const HEIGHTS = { full: WINDOW_DEFAULTS.height, compact: 200, bar: 70 };
// The compact width can be dragged by its sides, within these limits.
const COMPACT_WIDTH = { min: 340, initial: 420, max: 900 };

let mainWindow = null;
let httpServer = null;
let clickThrough = false;

// ---------- window position persistence ----------

function windowStateFile() {
  return path.join(app.getPath('userData'), 'window.json');
}

// What is remembered is where the bar is, not the window: the window changes size
// around the bar, so its own corner moves.
let bar = null; // { x, y }, or null until it is next needed
let layout = { view: 'full', compact: false };
let compactWidth = COMPACT_WIDTH.initial;

function windowWidth() {
  return layout.compact ? compactWidth : WINDOW_DEFAULTS.width;
}

function limitWidth(width) {
  return Math.round(Math.max(COMPACT_WIDTH.min, Math.min(width, COMPACT_WIDTH.max)));
}

function loadWindowPosition() {
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
  } catch (e) {
    return;
  }

  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return;

  // Only restore if the position still lands on a connected display — monitors
  // get unplugged and a saved position can end up off-screen.
  const onScreen = screen.getAllDisplays().some(function (display) {
    const b = display.bounds;
    return (
      saved.x >= b.x &&
      saved.y >= b.y &&
      saved.x < b.x + b.width &&
      saved.y < b.y + b.height
    );
  });

  layout.compact = Boolean(saved.compact);
  if (Number.isFinite(saved.width)) compactWidth = limitWidth(saved.width);
  if (onScreen) bar = { x: saved.x, y: saved.y };
}

function saveWindowPosition() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const at = barPosition();
    fs.mkdirSync(path.dirname(windowStateFile()), { recursive: true });
    fs.writeFileSync(
      windowStateFile(),
      JSON.stringify({ x: at.x, y: at.y, compact: layout.compact, width: compactWidth }),
      'utf8'
    );
  } catch (e) {
    /* position memory is a nicety, never fatal */
  }
}

// ---------- layout ----------

function barPosition() {
  if (bar) return bar;
  const b = mainWindow.getBounds();
  bar = { x: b.x, y: layout.compact ? b.y + HEIGHTS[layout.view] - HEIGHTS.bar : b.y };
  return bar;
}

function boundsFor(at) {
  const width = windowWidth();
  const height = HEIGHTS[layout.view];
  const box = {
    x: at.x,
    y: layout.compact ? at.y + HEIGHTS.bar - height : at.y,
    width: width,
    height: height
  };
  if (layout.view === 'bar') return box;

  // Opening near a screen edge must not put settings or lyrics out of reach. The
  // bar's own position is kept, so it returns there on closing.
  const d = screen.getDisplayNearestPoint({ x: at.x, y: at.y }).bounds;
  box.x = Math.max(d.x, Math.min(box.x, d.x + d.width - width));
  box.y = Math.max(d.y, Math.min(box.y, d.y + d.height - height));
  return box;
}

function setLayout(view, compact) {
  if (!mainWindow || mainWindow.isDestroyed() || !HEIGHTS[view]) return;
  if (view === layout.view && compact === layout.compact) return;

  if (compact !== layout.compact) {
    // Switching flips the bar to the other end. Keep the window where it is.
    bar = null;
    layout.compact = compact;
  }
  const at = barPosition();
  layout.view = view;
  mainWindow.setBounds(boundsFor(at));
}

// ---------- windows ----------

function createWindow(port) {
  loadWindowPosition();

  mainWindow = new BrowserWindow(
    Object.assign({}, WINDOW_DEFAULTS, bar ? boundsFor(bar) : {}, {
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      // Windows would let any edge be dragged, cutting the panel off. Compact mode
      // has its own resizing, which the page follows; see startResize.
      resizable: false,
      minimizable: false,
      maximizable: false,
      hasShadow: !IS_MAC, // macOS would leave shadows of old lyrics behind
      acceptFirstMouse: true, // on a Mac, the first click would only focus the window
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, 'preload.js'),
        additionalArguments: ['--api-port=' + port]
      }
    })
  );

  mainWindow.loadFile(path.join(__dirname, 'renderer.html'));
  stayPinned();

  mainWindow.on('blur', endDrag);
  mainWindow.on('close', saveWindowPosition);
}

// "Show desktop" (Win+D, or a three-finger swipe down) puts every window away,
// always-on-top or not. An overlay should survive that, so put it back.
function stayPinned() {
  if (IS_MAC) {
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    return;
  }

  function pin() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.showInactive();
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.moveTop();
  }

  mainWindow.on('minimize', function () { setTimeout(pin, 50); });
  mainWindow.on('hide', function () { setTimeout(pin, 50); });

  const timer = setInterval(function () {
    if (!mainWindow || mainWindow.isDestroyed()) return clearInterval(timer);
    // Not while the pointer is on it: this would cover the overlay's own tooltips.
    const p = screen.getCursorScreenPoint();
    const b = mainWindow.getBounds();
    if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height) return;
    pin();
  }, 1000);
  mainWindow.webContents.once('did-finish-load', pin);
}

// Users never see the terminal, so startup failures have to render in the window.
function showErrorWindow(message) {
  mainWindow = new BrowserWindow(
    Object.assign({}, WINDOW_DEFAULTS, {
      frame: false,
      transparent: true,
      alwaysOnTop: true
    })
  );

  const html =
    '<html><body style="margin:0;font:13px system-ui;background:rgba(20,20,20,.94);' +
    'color:#eee;padding:18px;-webkit-app-region:drag">' +
    '<h3 style="margin:0 0 10px;color:#ff6b6b">Could not start</h3>' +
    '<p style="line-height:1.5;white-space:pre-wrap">' +
    String(message).replace(/[<>&]/g, '') +
    '</p>' +
    '<p style="opacity:.6;margin-top:14px">Close this window and try again.</p>' +
    '</body></html>';

  mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

// ---------- dragging ----------

// The page decides when a drag starts (so a plain click on a lyric still works)
// and this follows the cursor until it ends. Native drag regions are not used:
// they swallow clicks and hover, and can maximise the window at a screen edge.
const SNAP = 14;
let dragTimer = null;

function snap(value, size, start, length) {
  if (Math.abs(value - start) < SNAP) return start;
  if (Math.abs(value + size - (start + length)) < SNAP) return start + length - size;
  return value;
}

function startDrag() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  endDrag();
  const from = screen.getCursorScreenPoint();
  const b = mainWindow.getBounds();
  const width = windowWidth();
  const height = HEIGHTS[layout.view];

  dragTimer = setInterval(function () {
    const p = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(p).workArea;
    const x = snap(b.x + p.x - from.x, width, area.x, area.width);
    const y = snap(b.y + p.y - from.y, height, area.y, area.height);
    bar = { x: x, y: layout.compact ? y + height - HEIGHTS.bar : y };
    // Setting the size as well stops it creeping between screens of different scale.
    mainWindow.setBounds({ x: x, y: y, width: width, height: height });
  }, 10);
}

// Follows the cursor with one side of the compact window; the other stays put.
function startResize(side) {
  if (!mainWindow || mainWindow.isDestroyed() || !layout.compact) return;
  endDrag();
  const from = screen.getCursorScreenPoint();
  const b = mainWindow.getBounds();
  const height = HEIGHTS[layout.view];
  const startWidth = compactWidth;
  const right = b.x + startWidth;

  dragTimer = setInterval(function () {
    const p = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(p).workArea;
    const moved = side === 'left' ? from.x - p.x : p.x - from.x;
    const width = Math.min(limitWidth(startWidth + moved), area.width);
    if (width === compactWidth) return;
    compactWidth = width;
    const x = side === 'left' ? right - width : b.x;
    bar = { x: x, y: b.y + height - HEIGHTS.bar };
    mainWindow.setBounds({ x: x, y: b.y, width: width, height: height });
  }, 10);
}

function endDrag() {
  if (!dragTimer) return;
  clearInterval(dragTimer);
  dragTimer = null;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  barPosition(); // a press that never moved leaves nothing to follow

  // Wherever it was let go, keep the whole bar on a screen so it can be found again.
  const width = windowWidth();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
  bar = {
    x: Math.max(d.x, Math.min(bar.x, d.x + d.width - width)),
    y: Math.max(d.y, Math.min(bar.y, d.y + d.height - HEIGHTS.bar))
  };
  mainWindow.setBounds(boundsFor(bar));
  saveWindowPosition();
}

// ---------- click-through ----------

// The header's two buttons stay clickable, so the mouse alone can always turn
// click-through off or close the app. A window either takes clicks or it does
// not, so this switches it as the pointer enters and leaves that corner.
const UNLOCK_CORNER = { width: 76, height: 62 };
let unlockTimer = null;
let ignoringMouse = false;

function setIgnoringMouse(ignore) {
  if (ignore === ignoringMouse) return;
  ignoringMouse = ignore;
  // forward:true keeps hover events flowing to the page while clicks pass under.
  mainWindow.setIgnoreMouseEvents(ignore, { forward: true });
}

function watchUnlockCorner() {
  if (!mainWindow || mainWindow.isDestroyed()) return clearInterval(unlockTimer);
  const p = screen.getCursorScreenPoint();
  const b = mainWindow.getBounds();
  const top = layout.compact ? b.y + b.height - HEIGHTS.bar : b.y;
  const inCorner =
    p.x >= b.x + b.width - UNLOCK_CORNER.width && p.x < b.x + b.width &&
    p.y >= top && p.y < top + UNLOCK_CORNER.height;
  setIgnoringMouse(!inCorner);
}

function setClickThrough(enabled) {
  clickThrough = enabled;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  setIgnoringMouse(enabled);
  clearInterval(unlockTimer);
  if (enabled) unlockTimer = setInterval(watchUnlockCorner, 80);
  mainWindow.webContents.send('click-through-changed', enabled);
}

// ---------- lifecycle ----------

app.whenReady().then(async function () {
  if (IS_MAC) app.dock.hide(); // the installed app never shows one; this is for npm start

  try {
    const result = await require('./server.js').start({
      userDataDir: app.getPath('userData'),
      openExternal: function (url) {
        shell.openExternal(url);
      }
    });
    httpServer = result.server;
    createWindow(result.port);
  } catch (e) {
    console.error('Server failed to start:', e);
    showErrorWindow(e.message);
    return;
  }

  ipcMain.handle('toggle-click-through', function () {
    setClickThrough(!clickThrough);
    return clickThrough;
  });

  ipcMain.on('drag', function (_event, active) {
    if (active) startDrag();
    else endDrag();
  });

  ipcMain.on('resize', function (_event, side) {
    startResize(side === 'left' ? 'left' : 'right');
  });

  ipcMain.on('set-layout', function (_event, view, compact) {
    setLayout(String(view), Boolean(compact));
  });

  ipcMain.handle('open-dashboard', function () {
    shell.openExternal('https://developer.spotify.com/dashboard');
  });

  ipcMain.handle('open-song', function (_event, song) {
    if (/^[A-Za-z0-9]{22}$/.test(song.id) && ['track', 'episode'].includes(song.type)) {
      return shell.openExternal('https://open.spotify.com/' + song.type + '/' + song.id);
    }
    // Without an account, Windows does not say which song it is, so look it up in the Spotify app.
    return shell.openExternal('spotify:search:' + encodeURIComponent(String(song.search).slice(0, 200)));
  });

  // Only macOS has this one.
  ipcMain.handle('open-permissions', function () {
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation');
  });

  globalShortcut.register('CommandOrControl+Shift+L', function () {
    setClickThrough(!clickThrough);
  });
});

app.on('window-all-closed', function () {
  app.quit(); // on a Mac too: it has no Dock icon to bring the overlay back from
});

app.on('will-quit', function () {
  globalShortcut.unregisterAll();
  require('./media').stop();
  if (httpServer) httpServer.close();
});
