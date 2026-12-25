(async function () {
  const API = window.env.API_ORIGIN;

  const byId = function (id) { return document.getElementById(id); };
  const overlayEl = byId('overlay');
  const titleEl = byId('title');
  const subtitleEl = byId('subtitle');
  const coverEl = byId('cover');
  const timelineEl = byId('timeline');
  const seekBar = byId('seekBar');
  const elapsedEl = byId('elapsed');
  const totalEl = byId('total');
  const waveEl = byId('wave');
  const glowEl = byId('glow');
  const playBtn = byId('playBtn');
  const lyricsEl = byId('lyrics');
  const clickThroughBtn = byId('clickThroughBtn');
  const settingsBtn = byId('settingsBtn');
  const settingsEl = byId('settings');
  const unlockBtn = byId('unlockBtn');
  const accountEl = byId('account');
  const accountBtn = byId('accountBtn');

  const setupEl = byId('setup');
  const clientIdInput = byId('clientIdInput');
  const saveClientIdBtn = byId('saveClientIdBtn');
  const setupError = byId('setupError');
  const redirectUriHint = byId('redirectUriHint');
  const dashboardLink = byId('dashboardLink');

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ---------- playback / sync state ----------

  let trackKey = null; // the track whose lyrics are on screen or being fetched
  let lyricsState = 'none'; // none | loading | ready | missing | failed
  let retryLyricsAt = 0; // when 'failed', the earliest time to try again
  let lyricsLines = [];
  let lineTimes = null; // ms per line for timed lyrics, null when timing is estimated
  let activeLine = null; // index last highlighted, null to force a repaint

  let currentProgress = 0; // progress_ms as of the last poll
  let lastPollTime = 0; // Date.now() when that poll landed
  let isPlaying = false;
  let songDuration = 0;
  let lyricsDuration = 0; // the length the lyrics were looked up with
  let manualSyncOffset = 0;

  let autoScrollEnabled = true;
  let scrollInterval = null;

  // Polls land every 3s but the tick runs far more often, so interpolate between them.
  function effectiveProgress() {
    if (!isPlaying || !lastPollTime) return currentProgress;
    return Math.min(songDuration, currentProgress + (Date.now() - lastPollTime));
  }

  // ---------- first-run setup ----------

  let loggedIn = false;
  let hasClientId = false;
  let needsLogin = false; // only where this computer cannot tell us what is playing

  async function refreshConfig() {
    try {
      const r = await fetch(API + '/api/config');
      const cfg = await r.json();
      redirectUriHint.textContent = cfg.redirectUri;
      hasClientId = cfg.hasClientId;
      needsLogin = cfg.needsLogin;
      loggedIn = cfg.loggedIn;
      if (needsLogin && !hasClientId) setupEl.hidden = false;
      byId('setupWhy').hidden = needsLogin;
      byId('skipSetupBtn').hidden = needsLogin && !hasClientId;
      byId('clientIdHint').hidden = loggedIn || !hasClientId;
      accountEl.textContent = loggedIn ? 'Connected' : 'Spotify';
      accountBtn.textContent = loggedIn ? 'Disconnect' : 'Connect';
      applyLayout();
      return cfg;
    } catch (e) {
      return null;
    }
  }

  saveClientIdBtn.addEventListener('click', async function () {
    setupError.textContent = '';
    try {
      const r = await fetch(API + '/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: clientIdInput.value })
      });
      const j = await r.json();
      if (!r.ok) {
        setupError.textContent = j.error || 'Could not save that Client ID.';
        return;
      }
      hasClientId = true;
      setupEl.hidden = true;
      applyLayout();
      if (!needsLogin) logIn();
      fetchAndRender(true);
    } catch (e) {
      setupError.textContent = 'Could not reach the local server.';
    }
  });

  byId('skipSetupBtn').addEventListener('click', function () {
    setupEl.hidden = true;
    applyLayout();
  });

  clientIdInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') saveClientIdBtn.click();
  });

  dashboardLink.addEventListener('click', function (e) {
    e.preventDefault();
    window.overlay.openDashboard();
  });

  // ---------- controls ----------

  function askForClientId() {
    setupError.textContent = '';
    setupEl.hidden = false;
    applyLayout();
    clientIdInput.select();
  }

  function logIn() {
    if (!hasClientId) return askForClientId();
    fetch(API + '/login', { method: 'POST' }).catch(function () {});
  }

  byId('clientIdHint').lastElementChild.addEventListener('click', function (e) {
    e.preventDefault();
    showSettings(false);
    askForClientId();
  });

  accountBtn.addEventListener('click', async function () {
    showSettings(false);
    if (!loggedIn) {
      logIn();
      return;
    }
    await fetch(API + '/logout', { method: 'POST' }).catch(function () {});
    await refreshConfig();
    if (needsLogin) showLogin();
  });

  byId('refreshBtn').addEventListener('click', function () {
    showSettings(false);
    fetchAndRender(true);
  });

  byId('closeBtn').addEventListener('click', function () {
    window.close();
  });

  clickThroughBtn.addEventListener('click', function () {
    window.overlay.toggleClickThrough();
  });

  unlockBtn.addEventListener('click', function () {
    window.overlay.toggleClickThrough();
  });

  let clickThrough = false;
  window.overlay.onClickThroughChanged(function (enabled) {
    clickThrough = enabled;
    unlockBtn.hidden = !enabled;
    settingsBtn.hidden = enabled;
    if (enabled) {
      showSettings(false);
      showNotice('Clicks now pass through. Click the lock to undo.');
    } else {
      hideNotice();
    }
    paintStatus();
  });

  // ---------- moving the window ----------

  // Dragging works from anywhere that is not a control. It only begins after a
  // few pixels, so clicking a lyric line still jumps to it.
  const NOT_DRAGGABLE = 'input, select, label, a, code, button:not(.line)';
  let press = null;
  let moving = false;

  // The compact window can be resized by its sides, top and upper corners, the full one
  // by its bottom. Pushing the lyrics in far enough hides them; pulling brings them back.
  const EDGE = 8;
  const CORNER = 18; // more than an edge, as much of it is rounded away

  // Only where there are lyrics to pull: settings, messages and a song without any have
  // a set height.
  function canPull() {
    return Boolean(trackKey) && !minimized && settingsEl.hidden && setupEl.hidden;
  }

  function edgeAt(e) {
    if (overlayEl.dataset.layout !== 'compact') {
      return canPull() && window.innerHeight - 1 - e.clientY < EDGE ? 'bottom' : '';
    }
    const compact = overlayEl.dataset.view === 'compact';
    const fromTop = canPull() ? e.clientY : Infinity;
    // Ghost's glass is narrower than the bar, so its sides are further in. The clear
    // strip beside it belongs to the edge, as it does around any window.
    const inset = compact && e.clientY < lyricsEl.offsetHeight ? lyricsEl.offsetLeft : 0;
    const fromLeft = e.clientX - inset;
    const fromRight = window.innerWidth - 1 - inset - e.clientX;
    if (fromTop < CORNER && fromLeft < CORNER) return 'top-left';
    if (fromTop < CORNER && fromRight < CORNER) return 'top-right';
    if (fromLeft < EDGE) return 'left';
    if (fromRight < EDGE) return 'right';
    return fromTop < EDGE ? 'top' : '';
  }

  function markEdge(edge) {
    overlayEl.classList.toggle('at-edge', Boolean(edge));
    overlayEl.dataset.edge = edge;
  }

  function beginMoving(e, name) {
    moving = true;
    overlayEl.setPointerCapture(e.pointerId);
    overlayEl.classList.add(name);
  }

  overlayEl.addEventListener('pointerdown', function (e) {
    const edge = e.button === 0 && edgeAt(e);
    if (edge) {
      markEdge(edge);
      beginMoving(e, 'resizing');
      window.overlay.resize(edge);
      return;
    }
    if (e.button !== 0 || e.target.closest(NOT_DRAGGABLE)) return;
    press = { x: e.clientX, y: e.clientY };
  });

  overlayEl.addEventListener('pointermove', function (e) {
    if (!moving) markEdge(press ? '' : edgeAt(e));
    if (!press || moving || Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
    beginMoving(e, 'moving');
    window.overlay.drag(true);
  });

  function beingResized() {
    return overlayEl.classList.contains('resizing');
  }

  function stopMoving() {
    press = null;
    if (!moving) return;
    // main.js answers with the height to keep; until then, stay as it was let go.
    if (overlayEl.dataset.edge === 'bottom' && reading()) setFullHeight(window.innerHeight);
    window.overlay.drag(false);
    overlayEl.classList.remove('moving', 'resizing');
    setTimeout(function () { moving = false; }, 0); // after the click this release produces
  }
  overlayEl.addEventListener('pointerup', stopMoving);
  overlayEl.addEventListener('pointercancel', stopMoving);
  overlayEl.addEventListener('lostpointercapture', stopMoving);

  overlayEl.addEventListener('click', function (e) {
    if (moving) e.stopPropagation();
  }, true);

  window.overlay.onLyricsPulled(function (hidden) {
    if (!canPull() || hidden === lyricsHidden()) return;
    overlayEl.dataset.align = hidden ? 'hidden' : shownAlign;
    checkSetting('align');
    saveSettings();
    hideNotice();
    applyLayout();
  });

  // ---------- settings ----------

  // Each one is a data attribute on the overlay; styles.css does the rest. The
  // first choice of each is the default.
  const SETTINGS = {
    layout: ['full', 'compact'],
    theme: ['album', 'dark', 'light', 'custom'],
    opacity: ['ghost', 'solid', 'translucent'],
    font: ['sans', 'serif', 'mono', 'hand', 'other'],
    size: ['medium', 'small', 'large'],
    align: ['left', 'center', 'hidden'] // hidden leaves only the player
  };

  let shownAlign = 'left'; // where the lyrics were before they were hidden

  const LOOK = 2; // raise this when the defaults change enough to be worth showing

  // The colour of the Color theme, as an angle on the colour wheel.
  const hueEl = byId('hue');

  function setHue(value) {
    hueEl.value = value;
    overlayEl.style.setProperty('--picked', hueEl.value);
  }

  // The font behind Other: any that is installed on this computer. If it is
  // uninstalled later, styles.css falls back to Sans.
  const NOT_FOR_TEXT = /wingdings|webdings|marlett|symbol|emoji|icons|mdl2|mt extra|ms outlook|dingbats|ornaments|braille/i;
  const fontPicker = byId('fontPicker');
  const fontSearch = byId('fontSearch');
  const fontList = byId('fontList');
  let otherFont = '';
  let installedFonts = [];

  function setOtherFont(name) {
    otherFont = name;
    overlayEl.style.setProperty('--other-font', name ? JSON.stringify(name) : 'system-ui');
    byId('pickedFont').textContent = name || 'Choose…';
  }

  function listFonts() {
    const wanted = fontSearch.value.trim().toLowerCase();
    const found = installedFonts.filter(function (name) { return name.toLowerCase().includes(wanted); });
    fontList.replaceChildren.apply(fontList, found.map(function (name) {
      const option = new Option(name, name, false, name === otherFont);
      option.style.fontFamily = JSON.stringify(name);
      return option;
    }));
    fontList.hidden = !found.length;
    byId('fontStatus').textContent = found.length ? '' : 'No font with that name.';
  }

  async function showFontPicker(open) {
    fontPicker.hidden = !open;
    if (!open) return;
    fontSearch.value = '';
    fontSearch.focus();
    if (installedFonts.length) listFonts();
    else byId('fontStatus').textContent = 'Looking for your fonts…';
    try {
      const faces = await window.queryLocalFonts();
      installedFonts = Array.from(new Set(faces.map(function (face) { return face.family; })))
        .filter(function (name) { return !NOT_FOR_TEXT.test(name); })
        .sort(function (a, b) { return a.localeCompare(b); });
      listFonts();
    } catch (e) {
      byId('fontStatus').textContent = 'Your fonts could not be read.';
    }
  }

  function pickFont(name) {
    setOtherFont(name);
    saveSettings();
    recentre();
  }

  function closeFontPicker() {
    showFontPicker(false);
    byId('pickFontBtn').focus();
  }

  byId('pickFontBtn').addEventListener('click', function () { showFontPicker(true); });
  fontSearch.addEventListener('input', listFonts);
  fontList.addEventListener('change', function () { pickFont(fontList.value); });
  fontList.addEventListener('click', function (e) {
    if (e.target.tagName === 'OPTION') closeFontPicker();
  });
  fontPicker.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      e.stopPropagation(); // back to settings, rather than out of them
      closeFontPicker();
    } else if (e.key === 'ArrowDown' && e.target === fontSearch) {
      fontList.focus();
    } else if (e.key === 'Enter' && fontList.options.length) {
      if (e.target === fontSearch) pickFont(fontList.options[0].value);
      closeFontPicker();
    }
  });

  function checkSetting(name) {
    settingsEl.querySelector(
      'input[name="' + name + '"][value="' + overlayEl.dataset[name] + '"]'
    ).checked = true;
  }

  function loadSettings() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem('overlay-settings')) || {};
      // The look was redesigned, so older choices start over; only the layout carries on.
      if (saved.look !== LOOK) saved = { layout: saved.layout };
    } catch (e) {
      /* unreadable or blocked storage: use the defaults */
    }
    // Ghost is only the start for new people. It used to be Solid, and whoever has been
    // using the overlay without ever choosing keeps that.
    if (!saved.opacity && !window.env.FIRST_RUN) saved.opacity = 'solid';
    Object.keys(SETTINGS).forEach(function (name) {
      const known = SETTINGS[name];
      overlayEl.dataset[name] = known.includes(saved[name]) ? saved[name] : known[0];
      checkSetting(name);
    });
    const align = overlayEl.dataset.align === 'hidden' ? saved.shownAlign : overlayEl.dataset.align;
    shownAlign = align === 'center' ? 'center' : 'left';
    setHue(Number.isFinite(saved.hue) ? saved.hue : 300);
    setOtherFont(typeof saved.otherFont === 'string' ? saved.otherFont : '');
    saveSettings(); // so a later start does not decide again
  }

  function saveSettings() {
    if (overlayEl.dataset.align !== 'hidden') shownAlign = overlayEl.dataset.align;
    const all = { look: LOOK, hue: Number(hueEl.value), otherFont: otherFont, shownAlign: shownAlign };
    Object.keys(SETTINGS).forEach(function (name) { all[name] = overlayEl.dataset[name]; });
    try {
      localStorage.setItem('overlay-settings', JSON.stringify(all));
    } catch (err) {
      /* applies until the app closes */
    }
  }

  hueEl.addEventListener('input', function () {
    setHue(hueEl.value);
    paintStatus();
  });
  hueEl.addEventListener('change', saveSettings);

  settingsEl.addEventListener('change', function (e) {
    if (!SETTINGS[e.target.name]) return;
    overlayEl.dataset[e.target.name] = e.target.value;
    saveSettings();
    if (e.target.name === 'align') hideNotice(); // it may have been meant for over the lyrics
    if (e.target.name === 'layout' || e.target.name === 'align') applyLayout();
    paintStatus();
    recentre(); // font, text size and layout move every line
    if (e.target.value === 'other' && !otherFont) showFontPicker(true);
  });

  function showSettings(open) {
    settingsEl.hidden = !open;
    showFontPicker(false);
    settingsBtn.setAttribute('aria-expanded', String(open));
    applyLayout();
  }

  settingsBtn.addEventListener('click', function () {
    if (settingsEl.hidden) refreshConfig(); // decides whether Log out applies
    showSettings(settingsEl.hidden);
  });

  // Clicking away closes settings: on another window, or on the song at the top.
  window.addEventListener('blur', function () {
    if (!settingsEl.hidden) showSettings(false);
  });
  overlayEl.addEventListener('click', function (e) {
    if (settingsEl.hidden || e.target.closest('#settings, .controls, .timeline')) return;
    showSettings(false);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !settingsEl.hidden) {
      showSettings(false);
      settingsBtn.focus();
    }
  });

  // ---------- header ----------

  let subtitle = '';
  let subtitleNote = ''; // why there are no lyrics, when there are none

  function setHeader(title, sub) {
    titleEl.textContent = title;
    titleEl.title = title;
    subtitle = sub || '';
    subtitleNote = '';
    paintStatus();
  }

  // Picks the cover's most prominent colour. Lightness is ignored on purpose:
  // the stylesheet fixes it, which is what keeps the text readable.
  function coverColour(img) {
    const n = 24;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, n, n);
    const px = ctx.getImageData(0, 0, n, n).data;

    const buckets = Array.from({ length: 18 }, function () { return { weight: 0, a: 0, b: 0 }; });
    for (let i = 0; i < px.length; i += 4) {
      const lab = toOklab(px[i], px[i + 1], px[i + 2]);
      const chroma = Math.hypot(lab.a, lab.b);
      if (chroma < 0.03 || lab.L < 0.15) continue; // greys and near-blacks have no useful hue
      const turn = (Math.atan2(lab.b, lab.a) / (2 * Math.PI) + 1) % 1;
      const bucket = buckets[Math.floor(turn * 18) % 18];
      bucket.weight += chroma;
      bucket.a += lab.a * chroma;
      bucket.b += lab.b * chroma;
    }

    const top = buckets.reduce(function (x, y) { return y.weight > x.weight ? y : x; });
    if (top.weight < n * n * 0.004) return { hue: 280, chroma: 0.008 }; // black and white cover
    const a = top.a / top.weight;
    const b = top.b / top.weight;
    return {
      hue: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
      chroma: Math.min(0.08, Math.hypot(a, b) * 0.55)
    };
  }

  function toOklab(r, g, b) {
    const f = function (v) {
      v /= 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    r = f(r); g = f(g); b = f(b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return {
      L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    };
  }

  function setTint(colour) {
    const angle = colour.hue * Math.PI / 180;
    document.documentElement.style.setProperty('--tint-a', (colour.chroma * Math.cos(angle)).toFixed(5));
    document.documentElement.style.setProperty('--tint-b', (colour.chroma * Math.sin(angle)).toFixed(5));
  }

  const NO_TINT = { hue: 280, chroma: 0.008 };
  coverEl.crossOrigin = 'anonymous'; // lets the canvas read the pixels

  coverEl.addEventListener('load', function () {
    coverEl.hidden = false;
    glowEl.src = coverEl.src;
    glowEl.hidden = false;
    try {
      setTint(coverColour(coverEl));
    } catch (e) {
      setTint(NO_TINT);
    }
  });
  coverEl.addEventListener('error', function () {
    coverEl.hidden = glowEl.hidden = true;
    setTint(NO_TINT);
  });

  // Spotify asks for a way back to the song wherever its name and cover are shown.
  let songLink = null;
  const openSongEl = byId('openSong');

  function setSongLink(song) {
    songLink = song;
    if (song) {
      openSongEl.setAttribute('role', 'link');
      openSongEl.tabIndex = 0;
      openSongEl.title = 'Open in Spotify';
      openSongEl.setAttribute('aria-label', 'Open in Spotify');
    } else {
      ['role', 'tabindex', 'title', 'aria-label'].forEach(function (name) { openSongEl.removeAttribute(name); });
    }
    overlayEl.classList.toggle('has-song', Boolean(song));
  }

  openSongEl.addEventListener('click', function () {
    if (songLink) window.overlay.openSong(songLink);
  });
  openSongEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') openSongEl.click();
  });

  function setCover(url) {
    if (url === (coverEl.getAttribute('src') || null)) return;
    if (url) {
      coverEl.src = url;
      return;
    }
    coverEl.removeAttribute('src');
    coverEl.hidden = glowEl.hidden = true;
    setTint(NO_TINT);
  }

  // Spotify lists covers largest first; the middle one is sharp enough here.
  function coverUrl(item) {
    const images = (item.album && item.album.images) || item.images || [];
    const pick = images.filter(function (i) { return !i.width || i.width >= 128; }).pop() || images[0];
    return pick ? pick.url : null;
  }

  // ---------- timeline ----------

  function clock(ms) {
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function paintTimeline() {
    if (!songDuration) return;
    const at = effectiveProgress();
    if (!dragging) {
      seekBar.value = at;
    }
    const text = clock(dragging ? Number(seekBar.value) : at);
    if (elapsedEl.textContent !== text) elapsedEl.textContent = text;
  }

  // The played part of the bar is a wave that flows while music plays, lies flat
  // when it pauses, and swells under the pointer. Every value follows its target
  // on a spring, which is what makes a drag or a jump feel fluid.
  const wave = { at: spring(0, 420, 36), swell: spring(0, 480, 26), height: spring(0, 240, 20), phase: 0 };
  const WAVE_LENGTH = 24;
  let waveFrame = null;
  let waveTime = 0;
  let waveInk = null;
  let waveInkAge = 0;

  function spring(value, stiffness, damping) {
    return { value: value, target: value, speed: 0, stiffness: stiffness, damping: damping };
  }

  function settle(s, dt) {
    // Small fixed steps, so a slow frame cannot make a spring explode.
    for (let left = dt; left > 0; left -= 0.008) {
      const step = Math.min(left, 0.008);
      s.speed += ((s.target - s.value) * s.stiffness - s.speed * s.damping) * step;
      s.value += s.speed * step;
    }
  }

  function resting(s, tolerance) {
    return Math.abs(s.target - s.value) < tolerance && Math.abs(s.speed) < tolerance;
  }

  function wakeWave() {
    if (waveFrame === null && !timelineEl.hidden) waveFrame = requestAnimationFrame(drawWave);
  }

  function drawWave(now) {
    waveFrame = null;
    const width = waveEl.clientWidth;
    const height = waveEl.clientHeight;
    if (!width || !songDuration || timelineEl.hidden) return;

    const touched = dragging || seekBar.matches(':hover, :focus-visible');
    // 30 frames a second is plenty for a slow drift; a hand on the bar gets them all.
    if (!touched && now - waveTime < 30) {
      waveFrame = requestAnimationFrame(drawWave);
      return;
    }
    const dt = Math.min(0.05, (now - waveTime) / 1000);
    waveTime = now;

    const position = dragging ? Number(seekBar.value) : effectiveProgress();
    wave.at.target = (position / songDuration) * width;
    wave.swell.target = touched ? 1 : 0;
    const calm = reducedMotion.matches;
    wave.height.target = calm ? 0 : dragging ? 3.4 : isPlaying ? (touched ? 2.8 : 2) : 0;
    settle(wave.at, dt);
    settle(wave.swell, dt);
    settle(wave.height, dt);
    if (calm) wave.at.value = wave.at.target;
    // A quick drag throws the wave higher, and it settles as the hand slows.
    const throwUp = calm ? 0 : Math.min(3, Math.abs(wave.at.speed) / 260);
    wave.phase += dt * (isPlaying ? 16 : 0) + (wave.at.speed * dt) / 6;

    const scale = window.devicePixelRatio || 1;
    if (waveEl.width !== Math.round(width * scale) || waveEl.height !== Math.round(height * scale)) {
      waveEl.width = Math.round(width * scale);
      waveEl.height = Math.round(height * scale);
    }
    if (!waveInk || (waveInkAge += 1) > 10) {
      const style = getComputedStyle(waveEl);
      waveInk = { played: style.color, rest: style.outlineColor };
      waveInkAge = 0;
    }

    const ctx = waveEl.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width + 1, height + 1); // the canvas can round up by a pixel
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const middle = height / 2;
    const swell = Math.max(0, wave.swell.value);
    const thick = 3 + swell * 1.6;
    const inset = thick / 2;
    const head = Math.max(inset + 1, Math.min(width - inset - 1, wave.at.value));
    // The canvas is lower in compact, so the highest throws stop at its edge.
    const amplitude = Math.min(middle - inset - 0.5, Math.max(0, wave.height.value) + throwUp);

    if (head + 7 < width - inset) {
      ctx.strokeStyle = waveInk.rest;
      ctx.lineWidth = thick;
      ctx.beginPath();
      ctx.moveTo(head + 7, middle);
      ctx.lineTo(width - inset, middle);
      ctx.stroke();
    }

    ctx.strokeStyle = waveInk.played;
    ctx.lineWidth = thick;
    ctx.beginPath();
    for (let x = inset; x < head - 5; x += 1.5) {
      // Taper towards both ends so the wave grows out of the line.
      const ease = Math.min(1, (x - inset) / 14, (head - 5 - x) / 14);
      const y = middle + Math.sin(((x - wave.phase) / WAVE_LENGTH) * 2 * Math.PI) * amplitude * ease;
      if (x === inset) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    const reach = 4.5 + swell * 3;
    ctx.lineWidth = 3.5 + swell;
    ctx.beginPath();
    ctx.moveTo(head, middle - reach);
    ctx.lineTo(head, middle + reach);
    ctx.stroke();

    const still =
      !isPlaying && !touched &&
      resting(wave.at, 0.2) && resting(wave.swell, 0.01) && resting(wave.height, 0.02);
    if (!still) waveFrame = requestAnimationFrame(drawWave);
  }

  window.addEventListener('resize', wakeWave);
  window.addEventListener('resize', function () {
    // Room for more lines, or fewer.
    if (overlayEl.dataset.view === 'compact' || beingResized()) recentre();
  });
  // The middle of the lyrics is only known once the panel has finished growing.
  overlayEl.addEventListener('transitionend', function (e) {
    if (e.target === overlayEl && e.propertyName === 'height') recentre();
  });
  ['pointerenter', 'pointerleave', 'focus', 'blur'].forEach(function (name) {
    seekBar.addEventListener(name, wakeWave);
  });

  function paintStatus() {
    // Keeps every button in view. With one already showing, another appearing on
    // hover would push it out from under the pointer.
    overlayEl.classList.toggle('all-buttons', !trackKey || clickThrough || !settingsEl.hidden);
    overlayEl.classList.toggle('can-pull', canPull());
    if (trackKey) {
      const label = isPlaying ? 'Pause' : 'Play';
      if (playBtn.title !== label) {
        playBtn.title = label;
        playBtn.setAttribute('aria-label', label);
        byId('playIcon').setAttribute('href', isPlaying ? '#i-pause' : '#i-play');
      }
    }
    const estimated = lyricsState === 'ready' && !lineTimes;
    const aboutLyrics = lyricsHidden() ? '' : estimated ? 'Approximate timing' : subtitleNote;
    const line = [aboutLyrics, subtitle].filter(Boolean).join(' · ');
    if (subtitleEl.textContent !== line) subtitleEl.textContent = subtitleEl.title = line;
    wakeWave();
  }

  // ---------- controlling Spotify ----------

  let dragging = false;
  let holdPositionUntil = 0; // Spotify reports the old position for a moment after a jump

  const PROBLEMS = {
    login: 'Controlling playback needs one more Spotify permission.',
    premium: 'Spotify only lets Premium accounts control playback.',
    device: 'Spotify lost track of your player. Press play there, then try again.',
    spotify: 'Spotify did not accept that. Try again.'
  };

  // Resolves to true if Spotify accepted; otherwise explains why not.
  async function sendCommand(path, body) {
    let reason = 'spotify';
    try {
      const r = await fetch(API + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (r.ok) return true;
      reason = (await r.json()).reason;
    } catch (e) {
      /* the local server did not answer: the general message fits */
    }
    showNotice(PROBLEMS[reason] || PROBLEMS.spotify, reason === 'login' && CONNECT);
    return false;
  }

  let holdPlayingUntil = 0; // as holdPositionUntil, for play and pause

  playBtn.addEventListener('click', async function () {
    const at = effectiveProgress();
    const key = trackKey;
    setPlaying(!isPlaying, at);
    holdPlayingUntil = holdPositionUntil = Date.now() + 8000;
    const accepted = await sendCommand('/api/player', { action: isPlaying ? 'play' : 'pause' });
    holdPlayingUntil = holdPositionUntil = accepted ? Date.now() + 1500 : 0;
    if (!accepted && key === trackKey) setPlaying(!isPlaying, effectiveProgress());
  });

  function setPlaying(playing, at) {
    currentProgress = at;
    lastPollTime = Date.now();
    isPlaying = playing;
    if (playing) startAutoScroll();
    else stopAutoScroll();
    paintStatus();
  }

  async function skip(action) {
    if (!(await sendCommand('/api/player', { action: action }))) return;
    holdPlayingUntil = holdPositionUntil = 0;
    // Spotify takes a moment to change songs; ask soon instead of waiting for the next poll.
    [120, 450, 1100].forEach(function (delay) {
      setTimeout(function () { fetchAndRender(false); }, delay);
    });
  }
  byId('nextBtn').addEventListener('click', function () { skip('next'); });
  byId('prevBtn').addEventListener('click', function () { skip('previous'); });

  async function seekTo(ms) {
    if (!songDuration) return;
    const from = effectiveProgress();
    const key = trackKey;
    const target = Math.round(Math.max(0, Math.min(songDuration - 500, ms)));
    movePlayhead(target);
    holdPositionUntil = Date.now() + 8000;

    if (await sendCommand('/api/seek', { position_ms: target })) {
      holdPositionUntil = Date.now() + 1500;
      return;
    }
    holdPositionUntil = 0;
    if (key === trackKey) movePlayhead(from);
  }

  function movePlayhead(ms) {
    currentProgress = ms;
    lastPollTime = Date.now();
    autoScrollEnabled = true;
    tick();
    wakeWave();
  }

  seekBar.addEventListener('input', function () {
    dragging = true;
    paintTimeline();
    wakeWave();
  });
  seekBar.addEventListener('change', function () {
    dragging = false;
    seekTo(Number(seekBar.value));
  });

  let noticeTimer = null;
  let noticeAction = null;
  const CONNECT = { label: 'Connect', action: logIn };

  function showNotice(text, button) {
    byId('noticeText').textContent = text;
    byId('noticeBtn').hidden = !button;
    byId('noticeBtn').textContent = button ? button.label : '';
    noticeAction = button ? button.action : null;
    byId('notice').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(hideNotice, button ? 12000 : 6000);
  }
  function hideNotice() {
    byId('notice').hidden = true;
  }
  byId('noticeBtn').addEventListener('click', function () {
    hideNotice();
    noticeAction();
  });

  // ---------- updates ----------

  let update = null; // the newer version, once there is one
  let announced = null;

  async function checkForUpdate() {
    try {
      update = (await (await fetch(API + '/api/update')).json()).version;
    } catch (e) {
      return;
    }
    const hint = byId('updateHint');
    hint.hidden = !update;
    hint.firstElementChild.textContent = 'Version ' + update + ' is out.';
  }

  // Said once for each version, when there are lyrics to say it over. Settings keep
  // saying it.
  function announceUpdate() {
    if (!update || lyricsState !== 'ready' || !settingsEl.hidden || !setupEl.hidden) return;
    if (lyricsHidden()) return; // it would cover the player
    if (clickThrough || !byId('notice').hidden || announced === update) return;
    announced = update;
    try {
      if (localStorage.getItem('update-announced') === update) return;
      localStorage.setItem('update-announced', update);
    } catch (e) {
      /* it will be said again next time */
    }
    showNotice('Version ' + update + ' is out.', { label: 'Download', action: window.overlay.openUpdate });
  }

  byId('updateHint').querySelector('a').addEventListener('click', function (e) {
    e.preventDefault();
    window.overlay.openUpdate();
  });

  // ---------- data ----------

  function showLogin() {
    forgetTrack();
    setHeader('Spotify Lyrics', 'Not connected');
    const button = document.createElement('button');
    button.className = 'main-btn';
    button.textContent = 'Connect Spotify';
    button.addEventListener('click', logIn);
    showMessage('Your browser will open to approve access.', button);
    setMinimized(false);
  }

  // Resolves to the playback state, or null after showing why there is none.
  async function fetchCurrent() {
    let r;
    try {
      r = await fetch(API + '/api/current');
      if (r.ok && r.status !== 204) return { data: await r.json() };
    } catch (e) {
      return { problem: 'offline' };
    }
    if (r.status === 428) return { problem: 'setup' };
    if (r.status === 401) return { problem: 'login' };
    if (r.status === 204) return { problem: 'idle' };
    if (r.status === 423) return { problem: 'blocked' };
    return { problem: 'spotify' };
  }

  function showProblem(problem) {
    // This runs on every poll, so leave a screen that is already right alone:
    // rebuilding it would drop keyboard focus from its button.
    if (problem === shownProblem) return;

    if (problem === 'login') {
      showLogin();
    } else {
      forgetTrack();
      if (problem === 'idle') {
        setHeader('Nothing playing', 'Play something on Spotify');
        showMessage('');
      } else if (problem === 'setup') {
        setHeader('Spotify Lyrics', 'One-time setup');
        showMessage('');
        refreshConfig();
      } else if (problem === 'blocked') {
        setHeader('Spotify Lyrics', 'Needs your permission');
        const button = document.createElement('button');
        button.className = 'main-btn';
        button.textContent = 'Open System Settings';
        button.addEventListener('click', window.overlay.openPermissions);
        showMessage('To see the current song, turn on Spotify for this app under Automation.', button);
      } else if (problem === 'spotify') {
        setHeader('Spotify Lyrics', 'Spotify is not responding');
        showMessage('Spotify could not be reached. Trying again every few seconds.');
      } else {
        setHeader('Spotify Lyrics', 'Stopped');
        showMessage('Something went wrong inside the app. Close it and open it again.');
      }
      // Only an idle player collapses; the rest need room for their message.
      setMinimized(problem === 'idle');
    }
    shownProblem = problem;
  }

  // Resolves to { lyrics }, { missing: true } or { failed: true }. Only 'failed'
  // is worth another try; asking again for a song that has no lyrics is not.
  async function fetchLyrics(item) {
    const params = new URLSearchParams({ track: item.name, duration_ms: item.duration_ms || 0 });
    item.artists.forEach(function (a) { params.append('artist', a.name); });
    try {
      const r = await fetch(API + '/api/lyrics?' + params);
      if (r.ok) return { lyrics: await r.json() };
      return r.status === 404 ? { missing: true } : { failed: true };
    } catch (e) {
      return { failed: true };
    }
  }

  // ---------- lyric rendering / sync ----------

  function showMessage(text, button) {
    lyricsLines = [];
    lineTimes = null;
    activeLine = null;
    lyricsEl.replaceChildren();
    if (!text) return;
    const box = document.createElement('div');
    box.className = 'message';
    const p = document.createElement('p');
    p.textContent = text;
    box.appendChild(p);
    if (button) box.appendChild(button);
    lyricsEl.appendChild(box);
  }

  function renderLyrics(lyrics) {
    showMessage('');
    lyricsEl.scrollTop = 0;
    manualSyncOffset = 0;

    // Timed lyrics mark instrumental breaks with an empty line.
    const lines = lyrics.synced
      ? lyrics.synced.map(function (l) { return l.text || '♪'; })
      : lyrics.plain.split('\n').filter(function (line) { return line.trim(); });
    lineTimes = lyrics.synced ? lyrics.synced.map(function (l) { return l.time; }) : null;

    lines.forEach(function (line, index) {
      const button = document.createElement('button');
      button.className = 'line';
      button.textContent = line;
      button.tabIndex = -1; // the current line is the one Tab reaches
      button.addEventListener('click', function () {
        seekTo(lineStart(index) - manualSyncOffset);
      });
      button.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        syncFromLine(index);
      });
      lyricsEl.appendChild(button);
      lyricsLines.push(button);
    });

    updateLyricSync();
  }

  // Without timestamps a line's position is estimated by spreading the lines
  // evenly over the song. Right-clicking the line being sung corrects either
  // kind: a poor estimate, or a recording that starts early or late.
  function lineStart(index) {
    return lineTimes ? lineTimes[index] : (index / lyricsLines.length) * songDuration;
  }

  function syncFromLine(index) {
    manualSyncOffset = lineStart(index) - effectiveProgress();
    autoScrollEnabled = true;
    recentre();
  }

  function recentre() {
    activeLine = null;
    updateLyricSync();
  }

  // Index of the line being sung, or -1 before the first one.
  function currentLine() {
    const position = Math.max(0, effectiveProgress() + manualSyncOffset);
    if (!lineTimes) {
      const fraction = Math.min(1, position / songDuration);
      return Math.min(lyricsLines.length - 1, Math.floor(fraction * lyricsLines.length));
    }
    let index = -1;
    // The tolerance absorbs rounding, so tapping a line lands on it, not the one before.
    while (index + 1 < lineTimes.length && lineTimes[index + 1] <= position + 20) index++;
    return index;
  }

  // How many lines compact has room for on each side of the current one.
  function linesBeside(active) {
    if (overlayEl.dataset.view !== 'compact') return 1;
    const line = parseFloat(getComputedStyle(lyricsLines[0]).fontSize) * 1.28 + 6;
    const room = lyricsEl.clientHeight - 10 - (active ? active.offsetHeight : line);
    // One each side may be a few pixels too many, and before the song starts it is all there is.
    const usual = !active || room + 12 >= line * 2 ? 1 : 0;
    return Math.max(usual, Math.floor(room / 2 / line));
  }

  function updateLyricSync() {
    if (!lyricsLines.length || !songDuration) return;

    const index = currentLine();
    if (index === activeLine) return;
    activeLine = index;

    lyricsLines.forEach(function (line, i) { line.classList.toggle('active', i === index); });
    const beside = linesBeside(lyricsLines[index]);
    lyricsLines.forEach(function (line, i) {
      const away = Math.abs(i - index);
      line.classList.toggle('past', i < index);
      line.classList.toggle('near', away > 0 && away <= beside); // all compact shows beside the current
      line.style.setProperty('--away', Math.min(4, away));
      line.tabIndex = i === Math.max(0, index) ? 0 : -1;
    });

    if (!autoScrollEnabled || overlayEl.dataset.view === 'compact') return;
    const line = lyricsLines[Math.max(0, index)];
    lyricsEl.scrollTo({
      top: line.offsetTop - lyricsEl.offsetTop - (lyricsEl.clientHeight - line.offsetHeight) * 0.42,
      behavior: reducedMotion.matches || beingResized() ? 'auto' : 'smooth'
    });
  }

  function tick() {
    paintTimeline();
    updateLyricSync();
  }

  // Up and Down move between lines, Enter jumps to the focused one.
  lyricsEl.addEventListener('keydown', function (e) {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    const next = step && lyricsLines[lyricsLines.indexOf(document.activeElement) + step];
    if (!next) return;
    e.preventDefault();
    pauseAutoScroll();
    next.focus();
  });

  function startAutoScroll() {
    if (scrollInterval) return;
    scrollInterval = setInterval(tick, 50);
  }

  function stopAutoScroll() {
    clearInterval(scrollInterval);
    scrollInterval = null;
  }

  // Scrolling by hand pauses the auto-scroll until 4s after the last movement.
  let resumeScrollTimer = null;
  function pauseAutoScroll() {
    autoScrollEnabled = false;
    clearTimeout(resumeScrollTimer);
    resumeScrollTimer = setTimeout(function () {
      autoScrollEnabled = true;
      recentre();
    }, 4000);
  }

  lyricsEl.addEventListener('wheel', function (e) {
    if (e.deltaY !== 0) pauseAutoScroll();
  });

  // ---------- main loop ----------

  function forgetTrack() {
    trackKey = null;
    lyricsState = 'none';
    isPlaying = false;
    songDuration = 0;
    lyricsLines = [];
    timelineEl.hidden = true;
    setCover(null);
    setSongLink(null);
    stopAutoScroll();
    paintStatus();
  }

  // Podcasts have no lyrics to look up, so they get the slim bar straight away.
  function showEpisode(key) {
    trackKey = key; // also discards any lyrics still on their way
    lyricsDuration = songDuration;
    lyricsState = 'missing';
    showMessage('Podcasts have no lyrics.');
    setMinimized(true);
  }

  async function loadLyrics(item, key) {
    trackKey = key;
    lyricsState = 'loading';
    manualSyncOffset = 0;
    lyricsDuration = songDuration;
    showMessage('Finding lyrics…');

    const request = (lyricsRequest += 1);
    const found = await fetchLyrics(item);
    // The song may have been skipped while this was in flight; a newer request
    // owns the panel then, and this answer belongs to the wrong song.
    if (request !== lyricsRequest || key !== trackKey) return;

    if (found.lyrics && !found.lyrics.instrumental) {
      lyricsState = 'ready';
      renderLyrics(found.lyrics);
      paintStatus();
      setMinimized(false);
      return;
    }

    if (found.failed) {
      lyricsState = 'failed';
      retryLyricsAt = Date.now() + 30000;
      showMessage('The lyrics service could not be reached. Trying again in 30 seconds.');
      // Compact has no room for a message, so its bar carries a short one.
      subtitleNote = 'Lyrics offline';
      setMinimized(overlayEl.dataset.layout === 'compact');
      return;
    }

    lyricsState = 'missing';
    showMessage(found.lyrics ? 'This one is instrumental.' : 'No lyrics for this song.');
    subtitleNote = found.lyrics ? 'Instrumental' : 'No lyrics';
    setMinimized(true);
  }

  let fromDesktop = false; // asking the app on this computer is instant, so it can be asked often
  let songSeenAt = 0;
  let shownProblem = null;

  // The overlay works without an account, and better with one. It says so with the
  // first lyrics, then less and less often, and never again once connected.
  const SUGGEST_AFTER_DAYS = [0, 2, 7, 30];

  function suggestConnecting() {
    if (loggedIn || needsLogin || lyricsState !== 'ready' || !byId('notice').hidden) return;
    if (lyricsHidden()) return; // it would cover the player
    let past = { times: 0, at: 0 };
    try {
      past = JSON.parse(localStorage.getItem('connect-suggested')) || past;
    } catch (e) {
      /* unreadable: start over */
    }
    const wait = SUGGEST_AFTER_DAYS[Math.min(past.times, SUGGEST_AFTER_DAYS.length - 1)];
    if (Date.now() - past.at < wait * 24 * 60 * 60 * 1000) return;
    localStorage.setItem('connect-suggested', JSON.stringify({ times: past.times + 1, at: Date.now() }));
    showNotice('Connect Spotify to follow your phone and web player too.', CONNECT);
  }

  let lyricsRequest = 0;
  let pollsStarted = 0;
  let pollApplied = 0;
  let pollsInFlight = 0;

  async function fetchAndRender(force) {
    if (pollsInFlight && !force) return; // a slow answer is still coming
    const poll = (pollsStarted += 1);
    pollsInFlight += 1;
    const result = await fetchCurrent();
    pollsInFlight -= 1;
    if (poll < pollApplied) return; // overtaken by a manual refresh
    pollApplied = poll;

    if (result.problem) {
      showProblem(result.problem);
      return;
    }
    shownProblem = null;

    const now = result.data;
    // A change of source means the account was connected or dropped.
    if (fromDesktop !== (now.source === 'desktop')) refreshConfig();
    fromDesktop = now.source === 'desktop';
    if (fromDesktop) suggestConnecting();
    const item = now.item;
    if (!item) {
      // Spotify reports ads as playing, but with no track.
      forgetTrack();
      const kind = now.currently_playing_type;
      setHeader(
        kind === 'ad' ? 'Advertisement' : kind === 'episode' ? 'Podcast' : 'No song details',
        'No lyrics to show'
      );
      showMessage('');
      setMinimized(true);
      return;
    }

    const key = item.id || item.uri || item.name; // local files have no id
    if (key !== trackKey || Date.now() >= holdPositionUntil) {
      currentProgress = now.progress_ms || 0;
      lastPollTime = Date.now();
    }
    if (key !== trackKey) dragging = false;
    if (key !== trackKey || Date.now() >= holdPlayingUntil) isPlaying = Boolean(now.is_playing);
    songDuration = item.duration_ms || 0;
    seekBar.max = songDuration;

    // The cover can arrive after the song. Until then the last one stays, rather
    // than blinking to grey and back.
    if (key !== trackKey) songSeenAt = Date.now();
    const cover = coverUrl(item);
    if (cover || !fromDesktop || Date.now() - songSeenAt > 2500) setCover(cover);
    const retry = lyricsState === 'failed' && Date.now() >= retryLyricsAt;
    // Windows can name the new song while still giving the length of the last one.
    const corrected = songDuration && Math.abs(songDuration - lyricsDuration) > 3000;
    if (force || key !== trackKey || retry || corrected) {
      const isEpisode = item.type === 'episode';
      setHeader(
        item.name,
        isEpisode
          ? 'Podcast' + (item.show ? ' · ' + item.show.name : '')
          : item.artists.map(function (a) { return a.name; }).join(', ')
      );
      setSongLink({ id: item.id || '', type: item.type, search: [item.name].concat(isEpisode ? [] : item.artists[0].name).join(' ') });
      totalEl.textContent = clock(songDuration);
      timelineEl.hidden = !songDuration;
      if (isEpisode) showEpisode(key);
      else loadLyrics(item, key);
      applyLayout(); // with the lyrics hidden, the player need not wait for them
    }

    if (isPlaying) startAutoScroll();
    else stopAutoScroll();
    tick();
    paintStatus();
  }

  // ---------- layout ----------

  let minimized = true;
  let shrinkTimer = null;
  let shownSize = 'bar';

  // Without a song there may be a message to read, so nothing is hidden then.
  function lyricsHidden() {
    return overlayEl.dataset.align === 'hidden' && Boolean(trackKey);
  }

  // The full layout with a song's lyrics, at the height chosen by dragging. Settings and
  // messages always get the usual one.
  function reading() {
    return overlayEl.dataset.layout === 'full' && overlayEl.dataset.view === 'full' && canPull();
  }

  function setFullHeight(height) {
    heights.lyrics = height;
    overlayEl.style.setProperty('--full-height', height + 'px');
  }

  const heights = { full: 420, player: 126, bar: 70 }; // as in styles.css
  setFullHeight(window.env.FULL_HEIGHT);
  window.overlay.onFullHeightChanged(setFullHeight);

  function setMinimized(value) {
    minimized = value;
    applyLayout();
  }

  // The window shrinks with the panel. Left at full size, its invisible lower
  // part would sit on top of other apps and swallow their clicks.
  function applyLayout() {
    const compact = overlayEl.dataset.layout === 'compact';
    let view = 'full';
    if (settingsEl.hidden && setupEl.hidden) {
      if (lyricsHidden()) view = compact || timelineEl.hidden ? 'bar' : 'player';
      else if (minimized) view = 'bar';
      else if (compact && trackKey) view = 'compact';
    }

    const size = !compact && view === 'full' && canPull() ? 'lyrics' : view;
    clearTimeout(shrinkTimer);
    const growing = heights[size] > heights[shownSize] || (size === 'full' && shownSize !== 'lyrics');
    shownSize = size;
    overlayEl.classList.toggle('reading', size === 'lyrics');
    if (!compact && !growing && !beingResized()) {
      shrinkTimer = setTimeout(function () {
        window.overlay.setLayout(size, compact);
      }, 210); // after the CSS height transition
    } else {
      window.overlay.setLayout(size, compact);
    }

    if (view === overlayEl.dataset.view) return paintStatus();
    overlayEl.dataset.view = view;
    paintStatus();
    recentre();
  }

  if (window.env.IS_MAC) {
    settingsEl.querySelector('kbd').textContent = '⌘⇧L';
    byId('unlockBtn').title = 'Make the overlay clickable again (⌘⇧L)';
  }

  loadSettings();
  await refreshConfig();
  fetchAndRender(true);
  checkForUpdate();
  setInterval(checkForUpdate, 60 * 60 * 1000); // the server asks GitHub once a day
  let lastPoll = Date.now();
  setInterval(function () {
    announceUpdate();
    if (Date.now() - lastPoll < (fromDesktop || (!loggedIn && !needsLogin) ? 450 : 2950)) return;
    lastPoll = Date.now();
    fetchAndRender(false);
  }, 500);
})();
