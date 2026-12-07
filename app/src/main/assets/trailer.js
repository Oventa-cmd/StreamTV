/* ================= Trailer (YouTube-Trailer über TMDB bzw. den Anbieter) =================
   1) Vorschau: Steht der Fokus (Fernbedienung) eine Weile auf einem Film/einer Serie, läuft der Trailer
      stumm im großen Vorschaubild oben. Mit der Maus erscheint nach derselben Zeit eine Vorschau-Karte.
   2) Button „Trailer“ auf der Detailseite und im Kontextmenü → Vollbild mit Ton.
   Auf dem Fernseher lädt die App die Seite aus file:// – YouTube verlangt aber eine Web-Adresse als Herkunft.
   Darum geht der Player dort über eine kleine Hilfsseite der Web-Version (web/trailer.html). */
const TR = {
  STORE: 'streamtv.trailers', c: null,
  HELPER: 'https://oventa-cmd.github.io/StreamTV/trailer.html', viaHelper: false,
  hs: new Map(), seq: 0,      // laufende Player: contentWindow → Handle
  pvH: null, pvT: null, pvGen: 0, pvKey: '',
  hv: { el: null, t: null, h: null, gen: 0 },
  fs: { open: false, h: null, last: null, idleT: null, paused: false },

  cfg() {
    const s = state.settings;
    return { auto: s.trailerAuto !== false && !s.lite, delay: Math.min(15, Math.max(1, Number(s.trailerDelay) || 3)), sound: !!s.trailerSound };
  },

  /* ---------- Trailer finden (gemerkt pro Titel) ---------- */
  all() { if (!this.c) { try { this.c = JSON.parse(localStorage.getItem(this.STORE) || '{}'); } catch (e) { this.c = {}; } } return this.c; },
  save() {
    const c = this.all(), ks = Object.keys(c);
    if (ks.length > 600) ks.sort((a, b) => c[a].at - c[b].at).slice(0, ks.length - 600).forEach(k => { delete c[k]; });
    try { localStorage.setItem(this.STORE, JSON.stringify(c)); } catch (e) {}
  },
  /** YouTube-ID aus einer Anbieter-Angabe (ID oder Link). */
  yt(v) {
    const m = String(v || '').trim().match(/(?:v=|youtu\.be\/|embed\/|shorts\/)?([\w-]{11})(?:[?&#].*)?$/);
    return m ? m[1] : '';
  },
  /** Trailer-Kandidaten (YouTube-IDs, bester zuerst): TMDB (deutsch vor englisch), dann der Anbieter. */
  async keys(tm, extra) {
    const out = [];
    if (tm && /^(movie|tv):\d+$/.test(tm) && TM.key()) {
      const c = this.all(), e = c[tm];
      // ohne Treffer nach 3 Tagen neu fragen (deutsche Trailer kommen oft später dazu)
      if (e && (e.k.length || Date.now() - e.at < 3 * 864e5)) out.push(...e.k);
      else {
        try {
          const [type, id] = tm.split(':');
          const j = await TM.get(`/${type}/${id}/videos`, { include_video_language: 'de,en,null' });
          const lang = x => x.iso_639_1 === 'de' ? 0 : x.iso_639_1 === 'en' ? 10 : 20;
          const kind = x => x.type === 'Trailer' ? 0 : x.type === 'Teaser' ? 3 : 6;
          const k = (j.results || []).filter(x => x.site === 'YouTube' && x.key && /Trailer|Teaser/.test(x.type))
            .sort((a, b) => (lang(a) + kind(a) + (a.official ? 0 : 1)) - (lang(b) + kind(b) + (b.official ? 0 : 1)))
            .map(x => x.key).slice(0, 4);
          c[tm] = { at: Date.now(), k }; this.save();
          out.push(...k);
        } catch (e) {}
      }
    }
    for (const x of [].concat(extra || [])) { const k = this.yt(x); if (k && !out.includes(k)) out.push(k); }
    return out;
  },

  /* ---------- Player (YouTube im iframe, gesteuert per postMessage) ---------- */
  src(key, o) {
    const p = new URLSearchParams({ autoplay: 1, mute: o.mute ? 1 : 0, controls: o.controls ? 1 : 0, playsinline: 1, rel: 0,
      modestbranding: 1, iv_load_policy: 3, enablejsapi: 1, disablekb: 1, fs: 0, hl: 'de', cc_lang_pref: 'de' });
    if (o.loop) { p.set('loop', 1); p.set('playlist', key); }
    if (/^https?:$/.test(location.protocol) && !this.viaHelper) {
      p.set('origin', location.origin);
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?${p}`;
    }
    return `${this.HELPER}#v=${encodeURIComponent(key)}&${p}`;
  },
  /** Spielt den ersten Kandidaten ab; streikt YouTube (Einbetten verboten …), kommt der nächste. */
  mount(box, keys, o) {
    const h = { id: ++this.seq, keys: keys.slice(), i: 0, box, o, f: null, t: 0, dur: 0, st: -1, muted: !!o.mute, live: false, hs: 0, playing: false };
    const load = () => {
      if (h.f) { this.hs.delete(h.f.contentWindow); h.f.remove(); }
      clearInterval(h.hi);
      const f = h.f = document.createElement('iframe');
      f.src = this.src(h.keys[h.i], o);
      f.allow = 'autoplay; encrypted-media';
      f.tabIndex = -1; f.title = 'Trailer';
      f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      box.appendChild(f);
      this.hs.set(f.contentWindow, h);
      // Anmelden, bis der Player antwortet (wie die offizielle YouTube-Schnittstelle)
      let n = 0;
      h.hi = setInterval(() => {
        if (h.live || ++n > 60 || !f.isConnected) { clearInterval(h.hi); return; }
        this.post(h, { event: 'listening', id: h.id, channel: 'widget' });
      }, 250);
      h.fail = setTimeout(() => { if (!h.playing && !h.stopped) next(); }, 15000);
    };
    const next = () => {
      clearTimeout(h.fail);
      if (h.stopped) return;
      if (++h.i < h.keys.length) load(); else { h.stop(); o.onFail && o.onFail(); }
    };
    h.next = next;
    h.cmd = (func, args) => this.post(h, { event: 'command', func, args: args || [], id: h.id, channel: 'widget' });
    h.stop = () => {
      h.stopped = true; clearInterval(h.hi); clearTimeout(h.fail);
      if (h.f) { this.hs.delete(h.f.contentWindow); try { h.cmd('stopVideo'); } catch (e) {} h.f.src = 'about:blank'; h.f.remove(); }
    };
    load();
    return h;
  },
  post(h, msg) { try { h.f.contentWindow.postMessage(JSON.stringify(msg), '*'); } catch (e) {} },
  onMsg(e) {
    const h = this.hs.get(e.source);
    if (!h || h.stopped) return;
    let d = e.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (x) { return; } }
    if (!d || !d.event) return;
    h.live = true;
    if (d.event === 'onError') { h.next(); return; }
    let st = null;
    if (d.event === 'onStateChange') st = Number(d.info);
    if (d.event === 'infoDelivery' && d.info) {
      if (typeof d.info.currentTime === 'number') h.t = d.info.currentTime;
      if (typeof d.info.duration === 'number' && d.info.duration > 0) h.dur = d.info.duration;
      if (typeof d.info.muted === 'boolean') h.muted = d.info.muted;
      if (typeof d.info.playerState === 'number') st = d.info.playerState;
    }
    if (st === null || st === h.st) return;
    h.st = st;
    if (st === 1 && !h.playing) { h.playing = true; clearTimeout(h.fail); h.o.onPlay && h.o.onPlay(h); }
    if (st === 0) h.o.onEnd && h.o.onEnd(h);
    h.o.onState && h.o.onState(h, st);
  },
  /** Billboard-Trailer stoppen, sobald woanders einer läuft (spart Leistung auf dem Fernseher). */
  quietHero() { const b = document.getElementById('heroVid'); if (b && b.firstChild) { b.classList.remove('show'); b.innerHTML = ''; } },

  /* ---------- 1a) Vorschau im großen Bild oben (Fernbedienung/Tastatur) ---------- */
  pv(x) {
    if (x && x.key === this.pvKey && (this.pvH || this.pvT)) return;   // gleicher Titel neu gezeichnet → weiterlaufen lassen
    this.pvStop();
    const c = this.cfg();
    if (!c.auto || !x || !x.tm || !TM.key()) return;
    const gen = this.pvGen, k = this.pvKey = x.key;
    this.pvT = setTimeout(async () => {
      this.pvT = null;
      const keys = await this.keys(x.tm);
      if (gen !== this.pvGen || !keys.length || !PV.on || PV.key !== k) return;
      const box = $('#pvVid');
      if (!box) return;
      this.quietHero();
      box.innerHTML = '';
      this.pvH = this.mount(box, keys, { mute: !c.sound,
        onPlay: h => { if (h === this.pvH) { this.fit(box); box.classList.add('show'); document.documentElement.classList.add('pv-play'); } },
        onEnd: () => this.pvStop(), onFail: () => this.pvStop() });
    }, c.delay * 1000);
  },
  pvStop() {
    this.pvGen++; clearTimeout(this.pvT); this.pvT = null; this.pvKey = '';
    document.documentElement.classList.remove('pv-play');
    const box = $('#pvVid'), h = this.pvH;
    this.pvH = null;
    if (!h) return;
    box.classList.remove('show');
    setTimeout(() => h.stop(), 450);   // erst ausblenden, dann entfernen
  },
  /** Video füllt den Bereich ganz aus (YouTube setzt sonst schwarze Balken). */
  fit(box) {
    const f = box.querySelector('iframe');
    if (!f) return;
    const W = box.clientWidth, H = box.clientHeight;
    const w = Math.max(W, H * 16 / 9) * 1.04, hh = w * 9 / 16;
    Object.assign(f.style, { width: w + 'px', height: hh + 'px', left: (W - w) / 2 + 'px', top: (H - hh) / 2 + 'px' });
  },

  /* ---------- 1b) Vorschau-Karte beim Überfahren mit der Maus ---------- */
  hoverOk() {
    return matchMedia('(hover:hover) and (pointer:fine)').matches && !document.documentElement.classList.contains('touch')
      && !sheetOpen && !playerOpen && !this.fs.open && !PV.on;
  },
  /** Was hinter einer Kachel steckt: TMDB-Schlüssel, Titel, Infos, Bild. */
  tileInfo(el) {
    const d = el.dataset;
    if (d.show) {
      const p = PVP[d.show] || TM.find(d.show);
      if (!p) return null;
      const dt = TM.details_[d.show];
      const bd = (dt && dt.backdrop_path) || p.backdrop;
      return { tm: d.show, title: p.title, meta: TM.info(p) || (p.type === 'movie' ? 'Film' : 'Serie'), img: bd ? `${TM.IMG}w780${bd}` : '' };
    }
    if (d.resume) {
      const v = VP.entry(d.resume), m = v && v.m;
      if (!m || !m.tmdb) return null;
      const dt = TM.details_[m.tmdb];
      return { tm: m.tmdb, title: m.show, meta: m.movie ? 'Film' : 'Serie', img: dt && dt.backdrop_path ? `${TM.IMG}w780${dt.backdrop_path}` : (m.img || '') };
    }
    if (d.ser) {
      const [k, n] = d.ser.split(':'), x = CAT[k] && CAT[k].items && CAT[k].items[Number(n)];
      if (!x) return null;
      const movie = k === 'vod';
      return { tm: x.it.tmdb ? `${movie ? 'movie' : 'tv'}:${x.it.tmdb}` : '', guess: x.it.tmdb ? null : { name: x.it.name, movie, it: x.it },
        title: cleanName(x.it.name), meta: [movie ? 'Film' : 'Serie', x.it.year].filter(Boolean).join(' · '), img: x.it.cover || '' };
    }
    return null;
  },
  hoverIn(el) {
    if (el === this.hv.el) return;
    this.hoverOut();
    if (!this.cfg().auto || !TM.key() || !this.hoverOk()) return;
    const info = this.tileInfo(el);
    if (!info) return;
    this.hv.el = el;
    const gen = this.hv.gen;
    this.hv.t = setTimeout(async () => {
      if (info.guess) {   // Katalog-Titel ohne TMDB-Nummer: einmal suchen und merken
        const tm = await guessTmdb(info.guess.name, info.guess.movie).catch(() => null);
        if (tm) { info.tm = tm; info.guess.it.tmdb = Number(tm.split(':')[1]); }
      }
      const keys = info.tm ? await this.keys(info.tm) : [];
      if (gen !== this.hv.gen || !keys.length || !el.isConnected || !this.hoverOk()) return;
      this.card(el, info, keys);
    }, this.cfg().delay * 1000);
  },
  card(el, info, keys) {
    let box = $('#tvp');
    if (!box) {
      box = document.createElement('div');
      box.id = 'tvp'; box.className = 'tvp';
      box.innerHTML = `<div class="tvp-vid"><div class="tvp-img"></div><div class="tvp-frame"></div>
        <button class="tvp-mute" type="button" tabindex="-1" aria-label="Ton an/aus"></button></div>
        <div class="tvp-info"><b class="tvp-t"></b><small class="tvp-m"></small></div>`;
      document.body.appendChild(box);
      box.addEventListener('mouseleave', e => { if (!this.hv.el || !this.hv.el.contains(e.relatedTarget)) this.hoverOut(); });
      box.addEventListener('click', e => {
        const el2 = this.hv.el;
        if (e.target.closest('.tvp-mute')) {
          const h = this.hv.h;
          if (h) { h.muted = !h.muted; h.cmd(h.muted ? 'mute' : 'unMute'); this.muteIco(); }
          return;
        }
        this.hoverOut();
        if (el2 && el2.isConnected) el2.click();
      });
    }
    this.quietHero();
    const r = el.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
    const w = Math.round(Math.min(vw - 16, Math.max(320, Math.min(480, r.width * 2.1))));
    box.style.width = w + 'px';
    box.querySelector('.tvp-img').style.backgroundImage = info.img ? `url("${info.img.replace(/"/g, '%22')}")` : 'none';
    box.querySelector('.tvp-t').textContent = info.title;
    box.querySelector('.tvp-m').textContent = info.meta || '';
    const frame = box.querySelector('.tvp-frame');
    frame.innerHTML = ''; frame.classList.remove('show');
    const hgt = w * 9 / 16 + 64;
    box.style.left = Math.round(Math.min(vw - w - 8, Math.max(8, r.left + r.width / 2 - w / 2))) + 'px';
    box.style.top = Math.round(Math.min(vh - hgt - 8, Math.max(8, r.top + r.height / 2 - hgt / 2))) + 'px';
    box.classList.remove('show'); void box.offsetWidth; box.classList.add('show');
    const c = this.cfg();
    this.hv.h = this.mount(frame, keys, { mute: !c.sound,
      onPlay: h => { if (h === this.hv.h) { this.fit(frame); frame.classList.add('show'); this.muteIco(); } },
      onEnd: () => { frame.classList.remove('show'); }, onFail: () => this.hoverOut() });
    this.muteIco();
  },
  muteIco() {
    const b = $('#tvp .tvp-mute'), h = this.hv.h;
    if (b) b.innerHTML = h && !h.muted
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 8.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12" fill="none"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9.5l5 5M22 9.5l-5 5" fill="none"/></svg>';
  },
  hoverOut() {
    this.hv.gen++; clearTimeout(this.hv.t);
    this.hv.el = null;
    if (this.hv.h) { this.hv.h.stop(); this.hv.h = null; }
    const box = $('#tvp');
    if (box) box.classList.remove('show');
  },

  /* ---------- 2) Vollbild mit Ton (Button „Trailer“) ---------- */
  /** Button für Detailseite: nur zeigen, wenn es überhaupt einen Trailer geben kann. */
  btnHTML(tm, title, yt, ipk) {
    if (!(tm && TM.key()) && !this.yt(yt)) return '';
    return `<button class="btn focusable" ${ipk ? `data-ipk="${ipk}"` : 'id="shTrailer"'} data-trailer="${esc(tm || '')}" data-yt="${esc(this.yt(yt))}" data-title="${esc(title || '')}">${ICO.x('film')}Trailer</button>`;
  },
  /** Nach dem Zeichnen prüfen; ohne Trailer den Button wieder entfernen. */
  check() {
    for (const b of $$('#sheetInner [data-trailer]')) {
      if (b.dataset.checked) continue;
      b.dataset.checked = '1';
      this.keys(b.dataset.trailer, b.dataset.yt).then(k => {
        if (k.length || !b.isConnected) return;
        const f = document.activeElement === b ? (b.previousElementSibling || b.nextElementSibling) : null;
        b.remove();
        if (f) f.focus({ preventScroll: true });
      });
    }
  },
  async open(tm, title, yt) {
    if (this.fs.open) return;
    const keys = await this.keys(tm, yt);
    if (!keys.length) { toast('Für diesen Titel gibt es keinen Trailer'); return; }
    this.pvStop(); this.hoverOut(); this.quietHero();
    const box = $('#trl');
    this.fs.open = true; this.fs.last = document.activeElement; this.fs.paused = false;
    $('#trlTitle').textContent = title || '';
    $('#trlMsg').textContent = '';
    box.classList.remove('hidden', 'playing'); void box.offsetWidth; box.classList.add('open');
    pushOverlay('trailer');
    $('#trlClose').focus({ preventScroll: true });
    this.wake();
    const web = document.documentElement.classList.contains('web') && matchMedia('(hover:hover)').matches;
    this.fs.h = this.mount($('#trlFrame'), keys, { mute: false, controls: web,
      onPlay: () => box.classList.add('playing'),
      onEnd: () => this.close(),
      onFail: () => { $('#trlMsg').textContent = 'Der Trailer lässt sich hier leider nicht abspielen.'; } });
  },
  close(fromPop) {
    if (!this.fs.open) return;
    this.fs.open = false;
    if (this.fs.h) { this.fs.h.stop(); this.fs.h = null; }
    clearTimeout(this.fs.idleT);
    const box = $('#trl');
    box.classList.remove('open', 'playing');
    setTimeout(() => { if (!this.fs.open) box.classList.add('hidden'); }, 300);
    if (!fromPop) popOverlay('trailer');
    const l = this.fs.last;
    if (l && l.isConnected) l.focus({ preventScroll: true });
  },
  /** Titel/Schließen kurz zeigen, dann ausblenden. */
  wake() {
    const box = $('#trl');
    box.classList.remove('idle');
    clearTimeout(this.fs.idleT);
    this.fs.idleT = setTimeout(() => { if (this.fs.open && !this.fs.paused) box.classList.add('idle'); }, 3000);
  },
  key(e) {
    if (!this.fs.open) return;
    const h = this.fs.h, k = e.key;
    if (['Escape', 'Backspace', 'GoBack', 'BrowserBack'].includes(k)) { e.preventDefault(); e.stopImmediatePropagation(); this.close(); return; }
    e.preventDefault(); e.stopImmediatePropagation();
    this.wake();
    if (!h || e.repeat && (k === 'Enter' || k === ' ')) return;
    if (k === 'Enter' || k === ' ' || k === 'MediaPlayPause' || k === 'MediaPlay' || k === 'MediaPause') {
      this.fs.paused = h.st === 1;
      h.cmd(this.fs.paused ? 'pauseVideo' : 'playVideo');
      $('#trl').classList.toggle('paused', this.fs.paused);
    } else if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'MediaRewind' || k === 'MediaFastForward') {
      const t = Math.max(0, (h.t || 0) + (k === 'ArrowLeft' || k === 'MediaRewind' ? -10 : 10));
      if (!h.dur || t < h.dur - 1) { h.t = t; h.cmd('seekTo', [t, true]); }
    } else if (k === 'm' || k === 'M') {
      h.muted = !h.muted; h.cmd(h.muted ? 'mute' : 'unMute');
    }
  }
};
window.addEventListener('message', e => TR.onMsg(e));
document.addEventListener('keydown', e => TR.key(e), true);
document.addEventListener('mousemove', e => {
  const t = e.target.closest && e.target.closest('.tile[data-show], .tile[data-resume], .tile[data-ser]');
  if (t && !t.classList.contains('skeleton')) TR.hoverIn(t);
  else if (TR.hv.el && !(e.target.closest && e.target.closest('#tvp'))) TR.hoverOut();
}, { passive: true });
window.addEventListener('scroll', () => { if (TR.hv.el) TR.hoverOut(); }, { passive: true, capture: true });
document.addEventListener('pointerdown', e => { if (TR.hv.el && !(e.target.closest && e.target.closest('#tvp'))) TR.hoverOut(); }, true);
document.addEventListener('visibilitychange', () => { if (document.hidden) { TR.hoverOut(); TR.pvStop(); if (TR.fs.open) TR.close(); } });
window.addEventListener('resize', () => { const b = $('#pvVid'); if (TR.pvH && b) TR.fit(b); });
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-trailer]');
  if (b) { e.stopPropagation(); TR.open(b.dataset.trailer, b.dataset.title, b.dataset.yt); return; }
  if (e.target.closest && e.target.closest('#trlClose')) { e.stopPropagation(); TR.close(); }
}, true);
