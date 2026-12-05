/* =====================================================================
   StreamTV – Browser-Version (iPad, Laptop)
   Läuft nur, wenn die Seite NICHT in der TV-App steckt (dort gibt es window.StreamTVApp).
   - Xtream-API, EPG und M3U-Listen über die Supabase-Funktion „xtream-proxy“
     (Safari blockiert sie sonst: CORS, IPTV-Kennung). Nur mit Watchlist-Anmeldung.
   - Videos laufen direkt zum Anbieter; auf iPad/Safari mit dem eingebauten HLS-Player.
   - Fortschritt, Favoriten usw. kommen wie auf dem TV über den Cloud-Sync (sync.js).
   ===================================================================== */
const WEBX = window.StreamTVApp ? null : (() => {
  document.documentElement.classList.add('web');
  // Windows-App (desktop/): kein Mixed-Content-/CORS-Block, VLC-Übergabe möglich
  const DESK = window.StreamTVDesktop || null;
  if (DESK) document.documentElement.classList.add('desktop');
  let hasVlc = false;
  if (DESK) DESK.vlcAvailable().then(v => { hasVlc = !!v; }, () => {});
  const ua = navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  if (iOS) document.documentElement.classList.add('ios');
  if (touch) document.documentElement.classList.add('touch');
  const probe = document.createElement('video');
  const nativeHls = !!probe.canPlayType('application/vnd.apple.mpegurl');

  // Diese Dienste erlauben Browser-Zugriffe selbst – alles andere (IPTV-Anbieter) über den Proxy
  const DIRECT = /(^|\.)(supabase\.co|themoviedb\.org|tmdb\.org|theintrodb\.org|github\.com|githubusercontent\.com|openligadb\.de|thesportsdb\.com|omdbapi\.com|jolpi\.ca|pulselive\.com|mux\.dev)$/i;
  const PROXY = '/functions/v1/relay';

  const direct = request;   // aus tmdb.js
  async function viaProxy(url, opts) {
    if (!ACC.connected) throw new Error('Bitte zuerst anmelden.');
    if (!await ACC.ensureToken()) throw new Error('Anmeldung abgelaufen – bitte neu anmelden.');
    // Zieladresse (mit Benutzer/Passwort) nur im verschlüsselten Inhalt, nie in der URL
    const r = await direct('POST', WL.URL + PROXY, {
      headers: { apikey: ACC.KEY, Authorization: 'Bearer ' + ACC.s.access, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      timeout: opts.timeout || 90000
    });
    if (r.status === 401 && /Anmeldung/.test(r.text)) throw new Error('Anmeldung abgelaufen – bitte neu anmelden.');
    return r;
  }
  // request() aus tmdb.js ersetzen: gleiche Schnittstelle, Anbieter-Adressen über den Proxy
  request = function (method, url, opts = {}) {
    let host = '';
    try { host = new URL(url, location.href).hostname; } catch (e) {}
    if (method !== 'GET' || !host || DIRECT.test(host) || host === location.hostname) return direct(method, url, opts);
    // Windows-App: Anbieter direkt fragen (kein CORS), nur bei Fehler über den Proxy
    if (DESK) return direct(method, url, opts).then(r => (r.status && r.status < 400) || !ACC.connected ? r : viaProxy(url, opts),
      e => { if (ACC.connected) return viaProxy(url, opts); throw e; });
    return viaProxy(url, opts);
  };

  /** Live-Sender des Anbieters: im Browser immer als HLS (.m3u8) abrufen. */
  function streamUrl(url) {
    clearBar();
    return String(url).replace(/(\/live\/[^/]+\/[^/]+\/\d+)\.ts(\?|$)/i, '$1.m3u8$2');
  }
  /* ---------- Mixed Content: Anbieter-Streams über http auf der https-Web-App ----------
     Chrome/Safari blockieren http-Videos auf einer https-Seite. Viele Xtream-Anbieter bieten
     dieselben Streams auch über https an (server_info.https_port) → zuerst diese Variante.
     Gemerkt wird pro Anbieter (nur Host + Port, keine Zugangsdaten). */
  const HS_KEY = 'streamtv.web.https';
  const hsMap = () => { try { return JSON.parse(localStorage.getItem(HS_KEY) || '{}') || {}; } catch (e) { return {}; } };
  const hsSave = m => { try { localStorage.setItem(HS_KEY, JSON.stringify(m)); } catch (e) {} };
  const hostOf = url => { try { return new URL(url).host; } catch (e) { return ''; } };
  /** Seite über https, Stream über http → würde blockiert. */
  const mixed = url => !DESK && location.protocol === 'https:' && /^http:\/\//i.test(String(url));
  /** server_info aus player_api.php merken (https-Port des Anbieters). */
  function noteServer(base, si) {
    const h = hostOf(base);
    if (!h || !si) return;
    const m = hsMap();
    m[h] = Object.assign(m[h] || {}, { port: String(si.https_port || '').trim(), at: Date.now() });
    hsSave(m);
  }
  /** https-Port unbekannt → einmal pro Woche server_info über den Proxy abfragen (Zugangsdaten stehen im Stream-Pfad). */
  async function learn(u) {
    const e = hsMap()[u.host];
    if (e && e.at && Date.now() - e.at < 7 * 864e5) return e;
    const seg = u.pathname.split('/').filter(Boolean);
    if (seg.length >= 4 && /^(live|movie|series)$/i.test(seg[0])) {
      try {
        const r = await request('GET', `${u.protocol}//${u.host}/player_api.php?username=${seg[1]}&password=${seg[2]}`, { timeout: 8000 });
        const j = JSON.parse(r.text);
        if (j && j.server_info) noteServer(u.href, j.server_info);
      } catch (x) {}
    }
    return hsMap()[u.host] || {};
  }
  /** https-Variante einer http-Stream-Adresse ('' = keine). */
  async function secure(url) {
    let u;
    try { u = new URL(url); } catch (e) { return ''; }
    const port = String((await learn(u)).port || '');
    const p = /^\d+$/.test(port) && port !== '0' && port !== '443' ? ':' + port : '';
    return 'https://' + u.hostname + p + u.pathname + u.search;
  }
  /** Welche Variante lief → beim nächsten Mal zuerst. */
  function worked(orig, used) {
    if (!mixed(orig) || !used) return;
    const h = hostOf(orig), m = hsMap();
    if (!h) return;
    m[h] = Object.assign(m[h] || {}, { ok: /^https:/i.test(used) ? 'https' : 'http' });
    hsSave(m);
  }
  const prefersHttp = url => (hsMap()[hostOf(url)] || {}).ok === 'http';
  const chromeLike = /Chrome|Chromium|Edg|OPR/.test(ua) && !iOS;

  // Safari (iPad/iPhone/Mac) kann kein MKV/AVI – Chrome & Co. meist schon (MKV)
  const webkitOnly = iOS || (nativeHls && /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua));
  /** Reihenfolge der Abspiel-Wege im Browser. alt-xyz = dieselbe Folge als .xyz beim Anbieter anfragen. */
  function engines(u) {
    // Windows-App: Serien & Filme zuerst über ffmpeg (siehe unten), Chromes Player nur als Rückfall
    if (rxBase && isVod() && !u.endsWith('.m3u8')) return ['remux', ...(/\.(mkv|avi)$/.test(u) ? ['native', 'alt-m3u8', 'hls', 'alt-mp4'] : ['native'])];
    // Safari: eingebauter HLS-Player. Chrome/Edge haben inzwischen auch einen, der aber MPEG-TS-Segmente
    // (Xtream) nicht lesen kann (DEMUXER_ERROR_COULD_NOT_PARSE) → dort zuerst hls.js
    if (u.endsWith('.m3u8')) return nativeHls && webkitOnly ? ['native', 'hls'] : ['hls', 'native'];
    if (/\.(mkv|avi)$/.test(u)) return webkitOnly ? ['alt-m3u8', 'alt-mp4'] : ['native', 'alt-m3u8', 'hls', 'alt-mp4'];
    if (/\.(mp4|m4v|mov|webm)$/.test(u)) return ['native'];
    return null;
  }
  const alt = (url, ext) => String(url).replace(/\.(mkv|avi)(\?|$)/i, '.' + ext + '$2');

  /* ---------- Windows-App: Serien & Filme über ffmpeg (desktop/remux.js) ----------
     Chromes Player hängt bei vielen Anbieter-Dateien („Puffern …“) und spielt keinen Dolby-Ton.
     Die App lässt ffmpeg die Datei lesen und bekommt ein abspielbares MP4 ab einer Startzeit.
     Damit Fortschritt, Spulen und Überspringen unverändert funktionieren, rechnet das <video>
     hier currentTime/duration auf die ganze Folge um; Spulen außerhalb des Puffers = Neustart an der Stelle. */
  const isVod = () => { try { return !!vod; } catch (e) { return false; } };
  let rxBase = '';
  if (DESK && DESK.remuxBase) DESK.remuxBase().then(b => { rxBase = b || ''; }, () => {});
  const RX = { on: false, off: 0, dur: NaN, src: '', seekTo: null };
  const MP = HTMLMediaElement.prototype;
  const dCT = Object.getOwnPropertyDescriptor(MP, 'currentTime'), dDur = Object.getOwnPropertyDescriptor(MP, 'duration'),
    dBuf = Object.getOwnPropertyDescriptor(MP, 'buffered');
  function rxShim(v) {
    if (v.__rx) return;
    v.__rx = true;
    Object.defineProperty(v, 'currentTime', {
      configurable: true,
      get() { const t = dCT.get.call(v); return RX.on ? (RX.seekTo != null ? RX.seekTo : RX.off + t) : t; },
      set(x) {
        if (!RX.on) return dCT.set.call(v, x);
        x = Math.max(0, +x || 0);
        if (isFinite(RX.dur)) x = Math.min(x, Math.max(0, RX.dur - 1));
        const rel = x - RX.off, b = dBuf.get.call(v);
        if (RX.seekTo == null) for (let i = 0; i < b.length; i++) if (rel >= b.start(i) && rel <= b.end(i) - 0.5) return dCT.set.call(v, rel);
        rxOpen(v, x);
      }
    });
    Object.defineProperty(v, 'duration', {
      configurable: true,
      get() { return RX.on && isFinite(RX.dur) ? RX.dur : dDur.get.call(v); }
    });
  }
  function rxOpen(v, t) {
    const play = !v.paused;
    RX.off = t; RX.seekTo = t;
    v.dispatchEvent(new Event('seeking'));
    const done = () => {
      v.removeEventListener('canplay', done);
      if (RX.seekTo === t) { RX.seekTo = null; v.dispatchEvent(new Event('seeked')); }
    };
    v.addEventListener('canplay', done);
    v.src = RX.src + '&t=' + t.toFixed(2);
    if (play) { const r = v.play(); if (r && r.catch) r.catch(() => {}); }
  }
  /** Folge über ffmpeg starten. alive() = Wiedergabe noch gewollt (nicht umgeschaltet). */
  async function rxStart(v, url, alive) {
    const info = await DESK.remuxProbe(url);
    if (!alive()) return;
    if (!info || !info.video || !info.video.length) throw new Error('ffmpeg: keine Bildspur');
    const vv = info.video[0];
    const hevc = /hevc|h265/.test(vv.codec);
    const mode = (hevc && !hevcOk) || !/h264|hevc|h265/.test(vv.codec) ? 'h264' : 'copy';
    // Tonspur: zuletzt gewählte Sprache, sonst Deutsch, sonst die erste
    let pref = '';
    try { pref = String((trkPref() || {}).audio || '').toLowerCase(); } catch (e) {}
    const au = info.audio || [];
    const de = /^(de|ger|deu)$/;
    const a = (pref && au.find(x => x.lang && pref.indexOf(x.lang) === 0)) || au.find(x => de.test(x.lang)) || au[0];
    RX.src = rxBase + '&u=' + encodeURIComponent(url) + '&v=' + mode + (hevc && mode === 'copy' ? '&hevc=1' : '') +
      '&vi=' + vv.index + (a ? '&a=' + a.index : '');
    RX.dur = isFinite(info.dur) && info.dur > 0 ? info.dur : NaN;
    RX.on = true; RX.off = 0; RX.seekTo = null;
    rxShim(v);
    v.src = RX.src + '&t=0';
    const r = v.play(); if (r && r.catch) r.catch(() => {});
  }
  function rxStop() {
    if (!RX.on) return;
    RX.on = false; RX.seekTo = null; RX.off = 0;
    try { DESK.remuxStop(); } catch (e) {}
  }

  /* ---------- UHD-Sender (HEVC) ----------
     UHD/4K-Sender senden meist HEVC (H.265). Chrome kann das nur mit passender Hardware/Erweiterung –
     sonst still kein Bild. Dann automatisch die FHD/HD-Variante desselben Senders nehmen. */
  const hevcOk = (() => { try { return !!(window.MediaSource && MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L120.90"')); } catch (e) { return false; } })();
  const UHD = /(^|[^a-z0-9])(uhd|4k|2160p?|hevc|h\.?265)([^a-z0-9]|$)/i;
  const isUhd = name => UHD.test(String(name || ''));
  const baseName = n => String(n || '').replace(/(^|[^a-z0-9])(uhd|4k|fhd|hd|sd|2160p?|1080p?|720p?|hevc|h\.?265|h\.?264)(?=[^a-z0-9]|$)/gi, ' ')
    .replace(/[^a-z0-9äöüß]+/gi, '').toLowerCase();
  /** FHD/HD-Variante eines UHD-Senders, falls der Browser kein HEVC kann. */
  function uhdAlt(ch, list) {
    if (hevcOk || hasVlc || !ch || !isUhd(ch.name)) return null;   // Windows-App mit VLC: UHD dort abspielen
    const b = baseName(ch.name);
    if (!b) return null;
    const cands = (list || []).filter(c => c.id !== ch.id && c.src === ch.src && !isUhd(c.name) && baseName(c.name) === b);
    const rank = c => /fhd|1080/i.test(c.name) ? 0 : /(^|[^a-z])hd/i.test(c.name) ? 1 : 2;
    return cands.sort((x, y) => rank(x) - rank(y))[0] || null;
  }

  /* ---------- Fallback: externer Player (VLC / Infuse) ---------- */
  const isMkv = url => /\.(mkv|avi)$/.test(String(url).split('?')[0].toLowerCase());
  const vlcLink = url => 'vlc-x-callback://x-callback-url/stream?url=' + encodeURIComponent(url);
  // Gemerkt, sobald der Anbieter für MKV keine Safari-taugliche Variante hat → ab dann sofort VLC
  const MKV_KEY = 'streamtv.web.mkvVlc';
  const mkvToVlc = () => { try { return localStorage.getItem(MKV_KEY) === '1'; } catch (e) { return false; } };
  function openVlc(url) {
    try { location.href = vlcLink(url); } catch (e) {}
  }
  /** iPad: MKV gar nicht erst im Browser versuchen, sondern direkt an VLC übergeben. */
  function handoff(url) {
    if (!webkitOnly || !iOS || !isMkv(url) || !mkvToVlc()) return false;
    showBar(url);
    setStatus('In VLC geöffnet – falls nicht: unten „In VLC öffnen“ tippen');
    openVlc(url);
    return true;
  }
  function clearBar() { const b = document.getElementById('extBar'); if (b) b.remove(); }
  function showBar(url) {
    clearBar();
    const p = document.getElementById('player');
    if (!p) return;
    const u = encodeURIComponent(url);
    const btns = iOS
      ? `<a class="btn" href="${vlcLink(url)}">In VLC öffnen</a>
         <a class="btn" href="infuse://x-callback-url/play?url=${u}">In Infuse öffnen</a>`
      : DESK ? `<button class="btn" type="button" data-vlc>In VLC abspielen</button>`
      : `<button class="btn" type="button" data-copy>Link für VLC kopieren</button>`;
    // Serie/Film: selbst als gesehen markieren (VLC meldet nichts zurück)
    let v = null; try { v = vod; } catch (x) {}
    const done = v ? `<div class="ext-done"><button class="btn" type="button" data-done>✓ Gesehen</button>${v.ep && !v.ep.movie ? '<button class="btn" type="button" data-next>✓ Gesehen · Nächste Folge ▶</button>' : ''}</div>` : '';
    p.insertAdjacentHTML('beforeend', `<div id="extBar">${btns}<button class="btn" type="button" data-retry>Erneut versuchen</button>${done}</div>`);
    const bar = document.getElementById('extBar');
    bar.addEventListener('click', e => {
      e.stopPropagation();
      if (e.target.closest('[data-done]')) { window.extDone && extDone(false); return; }
      if (e.target.closest('[data-next]')) { window.extDone && extDone(true); return; }
      if (e.target.closest('[data-retry]')) { clearBar(); try { retryNow(); } catch (x) {} }
      if (e.target.closest('[data-vlc]')) {
        let t = ''; try { t = vod ? [vod.show && (vod.show.name || vod.show.title), vod.ep && (vod.ep.title || vod.ep.name)].filter(Boolean).join(' – ') : ((byId(currentId) || {}).name || ''); } catch (x) {}
        DESK.openVlc(url, t).then(ok => toast(ok ? 'In VLC geöffnet' : 'VLC nicht gefunden – bitte VLC installieren (videolan.org)'));
      }
      if (e.target.closest('[data-copy]')) {
        try { navigator.clipboard.writeText(url).then(() => toast('Link kopiert – in VLC: Medien → Netzwerkstream öffnen')); } catch (x) {}
      }
    });
  }
  function failHint(url, name) {
    if (!hevcOk && isUhd(name)) {
      if (DESK) { showBar(url); return 'UHD-Sender senden in HEVC (H.265) – das kann die Grafikkarte hier nicht. „In VLC abspielen“ oder die FHD-Variante wählen'; }
      return 'UHD-Sender senden in HEVC (H.265) – das kann dieser Browser auf diesem PC nicht abspielen. Bitte die FHD- oder HD-Variante des Senders wählen';
    }
    const u = String(url).split('?')[0].toLowerCase();
    if (/\.(mkv|avi)$/.test(u)) {
      showBar(url);
      if (webkitOnly && iOS) {
        try { localStorage.setItem(MKV_KEY, '1'); } catch (e) {}
        openVlc(url);   // automatisch öffnen (Safari fragt evtl. „In VLC öffnen?“)
        return 'MKV kann Safari nicht abspielen – wird in VLC geöffnet. Ab jetzt öffnen MKV-Folgen direkt in VLC.';
      }
      return webkitOnly
        ? 'MKV kann Safari nicht abspielen, und der Anbieter bietet keine andere Variante an'
        : DESK ? 'Dieses Format kann der eingebaute Player nicht abspielen – „In VLC abspielen“'
        : 'Dieses Format kann der Browser nicht abspielen (Tipp: Chrome oder Edge verwenden)';
    }
    // https-Anbieter, der für die Videos auf einen http-Server umleitet (Load-Balancer) – häufig bei Xtream.
    // Die Umleitung sieht die Seite nicht, Chrome blockiert sie still → gleiche Abhilfe wie bei http.
    if (DESK) { showBar(url); return ''; }
    if (chromeLike && location.protocol === 'https:' && /^https:\/\/[^/]+\/(live|movie|series)\//i.test(url)) {
      showBar(url);
      return 'Stream blockiert – vermutlich leitet der Anbieter auf eine unverschlüsselte (http) Adresse um. Abhilfe: Schloss-Symbol links in der Adressleiste → Website-Einstellungen → „Unsichere Inhalte“ auf Zulassen → Seite neu laden';
    }
    if (mixed(url)) {
      if (!iOS) showBar(url);
      return chromeLike
        ? 'Der Anbieter sendet unverschlüsselt (http), Chrome blockiert das. Abhilfe: Schloss-Symbol links in der Adressleiste → Website-Einstellungen → „Unsichere Inhalte“ auf Zulassen → Seite neu laden'
        : 'Der Anbieter sendet unverschlüsselt (http), der Browser blockiert das und der Anbieter bietet kein https an – bitte TV-App oder VLC verwenden';
    }
    return '';
  }
  function fullscreen() {
    const v = $('#video'), p = $('#player');
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else if (p.requestFullscreen) p.requestFullscreen();
      else if (p.webkitRequestFullscreen) p.webkitRequestFullscreen();
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();   // iPhone
    } catch (e) {}
  }

  /* ---------- Bedienelemente für Maus & Touch ---------- */
  function setupUi() {
    // Serien-/Film-Player: Schließen + Vollbild oben rechts
    const top = $('#vosd .v-top');
    if (top && !$('#vClose')) {
      top.insertAdjacentHTML('beforeend',
        `<button class="vb web-fs" data-vb="fs" type="button" tabindex="-1" aria-label="Vollbild"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M4 4h6v2H6v4H4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z"/></svg></button>
         <button class="vb" data-vb="close" type="button" tabindex="-1" id="vClose" aria-label="Schließen"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z"/></svg></button>`);
    }
    // Hinweis in den Einstellungen, solange die Watchlist fehlt
    const set = $('#view-settings .settings');
    if (set && !$('#webNote')) {
      set.querySelector('.large-title').insertAdjacentHTML('afterend',
        `<div class="web-note" id="webNote"><b>Browser-Version</b><span>Füge unter „Meine Quellen“ deinen Xtream-Zugang hinzu – er wird verschlüsselt in deinem Konto gespeichert und steht danach auf allen Geräten bereit.</span></div>`);
    }
    const note = () => { const n = $('#webNote'); if (n) n.classList.toggle('hidden', (state.sources || []).length > 0); };
    note(); setInterval(note, 3000);
    // iPad/Safari: Ton-Wiedergabe braucht manchmal ein Antippen – dann nicht als Fehler werten
    if (typeof safePlay === 'function') {
      safePlay = function (p) {
        try {
          const r = p.play();
          if (r && r.catch) r.catch(e => {
            if (e && e.name === 'NotAllowedError') { clearTimeout(startTimer); setStatus('▶ Zum Abspielen tippen'); }
          });
        } catch (e) {}
      };
    }
    // App wieder im Vordergrund (iPad): sofort abgleichen
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { try { SYNC.run(true); } catch (e) {} }
      else { try { SYNC.run(false); } catch (e) {} }
    });
    // Beim Schließen des Tabs eigenen Fortschritt noch hochladen
    addEventListener('pagehide', () => { try { SYNC.run(false); } catch (e) {} });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(setupUi, 0));
  else setTimeout(setupUi, 0);

  return { rxStart, rxStop, desktop: !!DESK, iOS, touch, nativeHls, webkitOnly, streamUrl, engines, alt, failHint, fullscreen, handoff, mixed, secure, noteServer, worked, prefersHttp, hevcOk, uhdAlt };
})();
window.WEBX = WEBX;
