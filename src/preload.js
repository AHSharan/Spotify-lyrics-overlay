// Bridges the actual server port and the click-through toggle into the renderer.
const { contextBridge, ipcRenderer } = require('electron');

// main.js passes these via additionalArguments. The port may have fallen back from
// 8888 to 8889/8890.
function argument(name, fallback) {
  const arg = process.argv.find(function (a) {
    return a.startsWith('--' + name + '=');
  });
  return arg ? arg.split('=')[1] : fallback;
}

contextBridge.exposeInMainWorld('env', {
  API_ORIGIN: 'http://127.0.0.1:' + argument('api-port', '8888'),
  FULL_HEIGHT: Number(argument('full-height', '420')),
  FIRST_RUN: argument('first-run', 'false') === 'true',
  IS_MAC: process.platform === 'darwin'
});

contextBridge.exposeInMainWorld('overlay', {
  toggleClickThrough: function () {
    return ipcRenderer.invoke('toggle-click-through');
  },
  drag: function (active) {
    ipcRenderer.send('drag', Boolean(active));
  },
  // Ends with drag(false), like moving does.
  resize: function (edge) {
    ipcRenderer.send('resize', edge);
  },
  setLayout: function (view, compact) {
    ipcRenderer.send('set-layout', view, compact);
  },
  // Fixed destination, chosen in main — the renderer cannot pass a URL through.
  openDashboard: function () {
    return ipcRenderer.invoke('open-dashboard');
  },
  openPermissions: function () {
    return ipcRenderer.invoke('open-permissions');
  },
  openUpdate: function () {
    return ipcRenderer.invoke('open-update');
  },
  // Main builds the address from these, for the same reason.
  openSong: function (song) {
    return ipcRenderer.invoke('open-song', song);
  },
  // The lyrics were pushed shut or pulled open by their edge.
  onLyricsPulled: function (callback) {
    ipcRenderer.on('lyrics-pulled', function (_event, hidden) {
      callback(hidden);
    });
  },
  onFullHeightChanged: function (callback) {
    ipcRenderer.on('full-height-changed', function (_event, height) {
      callback(height);
    });
  },
  onClickThroughChanged: function (callback) {
    ipcRenderer.on('click-through-changed', function (_event, enabled) {
      callback(enabled);
    });
  }
});
