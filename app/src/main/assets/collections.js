/* =====================================================================
   StreamTV – Collections (Filmreihen, Studios/Marken, eigene Sammlungen)
   Gruppiert Filme und Serien aus dem Xtream-Katalog automatisch:
     1) TMDB-Filmreihen (belongs_to_collection) – bekannte Reihen sofort,
        der übrige Katalog wird nach und nach im Hintergrund geprüft
     2) Studios/Marken über TMDB-Produktionsfirma bzw. -Stichwort
     3) Eigene Collections aus den Einstellungen (Suchbegriffe im Titel)
   Gezeigt werden nur Titel, die der Anbieter hat; Sammlungen mit weniger
   als 2 Titeln bleiben unsichtbar. TMDB-Ergebnisse liegen in IndexedDB.
   Eigene Umsetzung, Gestaltung angelehnt an große Streaming-Apps – ohne
   fremde Logos oder Markenzeichen von Streaming-Diensten.
   ===================================================================== */
const COL_MIN = 2;
/** Bekannte Filmreihen – werden per TMDB-Suche aufgelöst (Namen statt IDs, damit nichts veraltet). */
const COL_SEEDS = ['Star Wars', 'Harry Potter', 'Phantastische Tierwesen', 'Der Herr der Ringe', 'Der Hobbit', 'James Bond',
  'Fast & Furious', 'Mission: Impossible', 'Jurassic Park', 'Jurassic World', 'Indiana Jones', 'Zurück in die Zukunft', 'Toy Story',
  'Fluch der Karibik', 'Matrix', 'The Avengers', 'Iron Man', 'Captain America', 'Thor', 'Guardians of the Galaxy', 'Spider-Man',
  'Die Tribute von Panem', 'Twilight', 'Shrek', 'Ice Age', 'Ich - Einfach unverbesserlich', 'Minions', 'Transformers', 'Terminator',
  'Alien', 'Rocky', 'Creed', 'John Wick', 'Stirb langsam', 'Bourne', 'Planet der Affen', 'The Dark Knight', 'Men in Black',
  'Ocean\'s', 'Madagascar', 'Kung Fu Panda', 'Drachenzähmen leicht gemacht', 'Cars', 'Findet Nemo', 'Die Unglaublichen',
  'Die Eiskönigin', 'Hangover', 'Saw', 'Conjuring', 'Scream', 'Halloween', 'The Expendables', 'Kingsman', 'Deadpool', 'X-Men',
  'Avatar', 'Dune', 'Mad Max', 'Jumanji', 'Rambo', 'Lethal Weapon', 'Kill Bill', 'Paddington', 'Hotel Transsilvanien',
  'Bad Boys', 'Sherlock Holmes', 'Nachts im Museum', 'Star Trek', 'Ghostbusters', 'Pitch Perfect', 'Despicable Me',
  'Die Schlümpfe', 'Rio', 'Monsters AG', 'Pippi Langstrumpf', 'Fack ju Göhte', 'Til Schweiger Keinohrhasen', 'Die Mumie'];
/** Studios/Marken: TMDB-Produktionsfirmen (co), Stichwörter (kw) oder Filmreihen (cols, Namen aus COL_SEEDS).
 *  Eigene Wortmarken in Schrift, keine Original-Logos. */
const COL_BRANDS = [
  { id: 'marvel', name: 'Marvel', co: ['Marvel Studios'], tint: '226,54,54', ov: 'Helden, Schurken und das große Ganze – Filme und Serien aus dem Marvel-Universum.' },
  { id: 'starwars', name: 'Star Wars', kw: ['star wars'], tint: '255,214,10', ov: 'Eine weit, weit entfernte Galaxis – die Saga, ihre Ableger und Serien.' },
  { id: 'pixar', name: 'Pixar', co: ['Pixar'], tint: '86,180,233', ov: 'Animationsfilme mit Herz – von Spielzeugen bis zu Gefühlen.' },
  { id: 'wizard', name: 'Wizarding World', cols: ['Harry Potter', 'Phantastische Tierwesen'], kw: ['wizarding world'], tint: '196,160,90', ov: 'Hogwarts, Zauberstäbe und phantastische Tierwesen.' },
  { id: 'dc', name: 'DC', co: ['DC Studios', 'DC Entertainment', 'DC Films'], tint: '64,132,255', ov: 'Gotham, Metropolis und die Helden aus den DC-Comics.' },
  { id: 'dreamworks', name: 'DreamWorks', co: ['DreamWorks Animation'], tint: '120,190,255', ov: 'Oger, Drachen und Pinguine – Animation zum Mitlachen.' },
  { id: 'ghibli', name: 'Studio Ghibli', co: ['Studio Ghibli'], tint: '120,200,150', ov: 'Handgezeichnete Welten voller Magie.' },
  { id: 'illumination', name: 'Illumination', co: ['Illumination'], tint: '255,206,64', ov: 'Minions, Haustiere und jede Menge Chaos.' }
];
/** Erzählreihenfolge, wo sie vom Erscheinungsjahr abweicht (TMDB-Film-IDs). */
const COL_CHRONO = { 1893: 1, 1894: 2, 1895: 3, 348350: 4, 330459: 5, 11: 6, 1891: 7, 1892: 8, 140607: 9, 181808: 10, 181812: 11 };

const COL = {
  KEY: 'coll:v1',
  d: null,                // { v, cols: {cid: {...}}, seeds: {name: {id, at}}, brands: {bid: {...}}, scan: {tmdb: cid|0}, ids: {} }
  idx: {},                // kind -> Katalog-Index (TMDB-ID, Name)
  q: [], active: 0,
  busy: false, cur: null, back: null, sort: 'chrono',
  vis: null,              // berechnete sichtbare Sammlungen (Cache)
  mem: new Map(),         // Katalog-Eintrag (it) -> [Sammlungen]
  DAY: 864e5,

  /* ---------------- Speicher ---------------- */
  async load() {
    if (this.d) return;
    const s = await IDB.get(this.KEY);
    this.d = s && s.v === 1 ? s : { v: 1, cols: {}, seeds: {}, brands: {}, scan: {}, ids: {} };
    try { this.sort = localStorage.getItem('streamtv.colsort') === 'year' ? 'year' : 'chrono'; } catch (e) {}
  },
  saveSoon() { clearTimeout(this.st); this.st = setTimeout(() => IDB.set(this.KEY, this.d), 1500); },
  fresh(at, days) { return at && Date.now() - at < days * this.DAY; },

  /* ---------------- TMDB: höchstens 3 Anfragen gleichzeitig (schont Fernseher und TMDB) ---------------- */
  tm(path, params) {
    return new Promise((res, rej) => { this.q.push({ path, params: params || {}, res, rej }); this.pump(); });
  },
  pump() {
    while (this.active < 3 && this.q.length) {
      const j = this.q.shift();
      this.active++;
      TM.get(j.path, j.params).then(j.res, j.rej).finally(() => { this.active--; setTimeout(() => this.pump(), 120); });
    }
  },
  part(o, type) {
    return { type: type || 'movie', id: o.id, title: o.title || o.name || '', orig: o.original_title || o.original_name || '',
      date: o.release_date || o.first_air_date || '', poster: o.poster_path || null, backdrop: o.backdrop_path || null };
  },
  async fetchCol(cid) {
    const old = this.d.cols[cid];
    if (old && this.fresh(old.at, 14)) return old;
    const j = await this.tm('/collection/' + cid);
    let ov = j.overview || '';
    if (!ov) { try { ov = (await this.tm('/collection/' + cid, { language: 'en-US' })).overview || ''; } catch (e) {} }
    const c = { id: j.id, name: j.name || '', ov, bd: j.backdrop_path || null, po: j.poster_path || null,
      logo: old ? old.logo : undefined, at: Date.now(), parts: (j.parts || []).map(o => this.part(o, 'movie')) };
    this.d.cols[cid] = c;
    for (const p of c.parts) if (!(p.id in this.d.scan)) this.d.scan[p.id] = c.id;
    this.saveSoon();
    this.renderSoon();
    return c;
  },
  /** Logo (falls TMDB eins hat) erst für sichtbare Sammlungen nachladen. */
  async fetchLogo(c) {
    if (c.logo !== undefined || c.logoBusy || !TM.key()) return;
    c.logoBusy = true;
    try {
      const j = await this.tm(`/collection/${c.id}/images`, { include_image_language: 'de,en,null' });
      const best = TM.pickLogo({ images: j });
      c.logo = best || '';
      if (!c.bd && j.backdrops && j.backdrops[0]) c.bd = j.backdrops[0].file_path;
      this.saveSoon(); this.renderSoon();
    } catch (e) { c.logo = ''; }
    delete c.logoBusy;
  },

  /* ---------------- Daten zusammenstellen ---------------- */
  async ensure(force) {
    await this.load();
    this.renderSoon();
    if (!TM.key()) return;
    if (this.busy) { this.again = true; return; }   // läuft schon → danach noch einmal (z. B. Katalog kam später)
    this.busy = true; this.again = false;
    try {
      if (force) { for (const k in this.d.seeds) this.d.seeds[k].at = 0; for (const k in this.d.brands) this.d.brands[k].at = 0; for (const k in this.d.cols) this.d.cols[k].at = 0; }
      await this.seed();
      await Promise.all(COL_BRANDS.map(b => this.loadBrand(b).catch(() => {})));
      this.renderSoon();
      await this.scan();
    } finally {
      this.busy = false; this.saveSoon(); this.renderSoon();
      if (this.again) { this.again = false; setTimeout(() => this.ensure(), 1000); }
    }
  },
  async seedId(name) {
    const s = this.d.seeds[name];
    if (s && this.fresh(s.at, 30)) return s.id;
    const j = await this.tm('/search/collection', { query: name });
    const id = ((j.results || [])[0] || {}).id || 0;
    this.d.seeds[name] = { id, at: Date.now() };
    return id;
  },
  async seed() {
    await Promise.all(COL_SEEDS.map(async n => {
      try { const id = await this.seedId(n); if (id) await this.fetchCol(id); } catch (e) {}
    }));
  },
  async companyId(name) {
    const k = 'co:' + name;
    if (k in this.d.ids) return this.d.ids[k];
    const j = await this.tm('/search/company', { query: name });
    const hit = (j.results || []).find(c => String(c.name).toLowerCase() === name.toLowerCase());
    return (this.d.ids[k] = hit ? hit.id : 0);
  },
  async keywordId(name) {
    const k = 'kw:' + name;
    if (k in this.d.ids) return this.d.ids[k];
    const j = await this.tm('/search/keyword', { query: name });
    const hit = (j.results || []).find(x => String(x.name).toLowerCase() === name);
    return (this.d.ids[k] = hit ? hit.id : 0);
  },
  async loadBrand(b) {
    const old = this.d.brands[b.id];
    if (old && this.fresh(old.at, 7)) return;
    const co = (await Promise.all((b.co || []).map(n => this.companyId(n).catch(() => 0)))).filter(Boolean);
    const kw = (await Promise.all((b.kw || []).map(n => this.keywordId(n).catch(() => 0)))).filter(Boolean);
    const items = [], seen = new Set();
    const add = (o, type) => { const k = type + ':' + o.id; if (!seen.has(k)) { seen.add(k); items.push(this.part(o, type)); } };
    const disc = (type, q, pages) => Promise.all(pages.map(p => this.tm('/discover/' + type, Object.assign({ sort_by: 'popularity.desc', include_adult: 'false', page: String(p) }, q))
      .then(j => (j.results || []).forEach(o => add(o, type))).catch(() => {})));
    for (const q of [co.length ? { with_companies: co.join('|') } : null, kw.length ? { with_keywords: kw.join('|') } : null].filter(Boolean)) {
      await disc('movie', q, [1, 2, 3, 4]);
      await disc('tv', q, [1, 2]);
    }
    for (const n of b.cols || []) {
      try { const id = await this.seedId(n); const c = id && await this.fetchCol(id); if (c) c.parts.forEach(p => add({ id: p.id, title: p.title, original_title: p.orig, release_date: p.date, poster_path: p.poster, backdrop_path: p.backdrop }, 'movie')); } catch (e) {}
    }
    if (!items.length && old) { old.at = Date.now(); return; }   // nichts gefunden (Netz?) → alten Stand behalten
    this.d.brands[b.id] = { at: Date.now(), items };
    this.saveSoon();
    this.renderSoon();
  },
  /** Katalog-Filme ohne bekannte Reihe nach und nach bei TMDB nachschlagen (pro App-Start höchstens 400). */
  async scan() {
    const S = CAT.vod;
    if (S.status !== 'ready' || !S.items) return;
    const todo = [], seen = new Set();
    for (const x of S.items) {
      const id = x.it.tmdb;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!(id in this.d.scan)) todo.push(id);
    }
    this.left = todo.length;
    const batch = todo.slice(0, 400), found = new Set();
    let n = 0;
    await Promise.all(batch.map(id => this.tm('/movie/' + id).then(j => {
      const c = j.belongs_to_collection;
      this.d.scan[id] = c ? c.id : 0;
      if (c && !this.d.cols[c.id] && !found.has(c.id)) { found.add(c.id); this.fetchCol(c.id).catch(() => {}); }
    }).catch(e => { if (/404/.test(e.message)) this.d.scan[id] = 0; }).finally(() => {
      this.left = Math.max(0, this.left - 1);
      if (++n % 40 === 0) { this.saveSoon(); this.renderSettings(); }
    })));
    this.renderSettings();
  },

  /* ---------------- Abgleich mit dem Katalog ---------------- */
  index(kind) {
    const S = CAT[kind];
    if (!S || S.status !== 'ready' || !S.items) return null;
    const hs = (state.settings[S.hide] || []).join('\n');
    let ix = this.idx[kind];
    if (ix && ix.ref === S.items && ix.hs === hs) return ix;
    const HS = new Set(state.settings[S.hide] || []), byTmdb = new Map(), byName = new Map();
    S.items.forEach((x, i) => {
      const it = x.it;
      if (HS.size && HS.has(it.cat)) return;   // ausgeblendete Kategorien zählen nicht
      if (it.tmdb && !byTmdb.has(it.tmdb)) byTmdb.set(it.tmdb, i);
      if (it.n) { const l = byName.get(it.n); if (l) l.push(i); else byName.set(it.n, [i]); }
    });
    return (this.idx[kind] = { ref: S.items, hs, byTmdb, byName, memo: new Map() });
  },
  /** TMDB-Titel → Katalog-Eintrag { kind, i } oder null (TMDB-ID, sonst gleicher Name mit passendem Jahr). */
  match(p) {
    const kind = p.type === 'movie' ? 'vod' : 'series', ix = this.index(kind);
    if (!ix) return null;
    const k = p.type + ':' + p.id;
    if (ix.memo.has(k)) return ix.memo.get(k);
    const items = CAT[kind].items, year = String(p.date || p.year || '').slice(0, 4);
    let r = ix.byTmdb.has(p.id) ? ix.byTmdb.get(p.id) : -1;
    if (r < 0) {
      for (const t of [p.title, p.orig]) {
        if (!t) continue;
        const l = ix.byName.get(XS.norm(t)) || [];
        const hit = l.find(i => { const y = items[i].it.year; return !year || !y || Math.abs(Number(y) - Number(year)) <= 1; });
        if (hit != null) { r = hit; break; }
      }
    }
    const res = r >= 0 ? { kind, i: r } : null;
    if (res && !items[r].it.tmdb) items[r].it.tmdb = p.id;   // für Detailseite, Watchlist & „gesehen“
    ix.memo.set(k, res);
    return res;
  },
  itemName(it) { return cleanName(it.name).replace(/\s*[([]\s*(19|20)\d{2}\s*[)\]]\s*$/, '').trim() || it.name; },
  cleanName(n) { return String(n || '').replace(/\s*[-–:(]?\s*(film-?reihe|filmsammlung|sammlung|reihe|collection|kollektion)\)?\s*$/i, '').trim() || n; },
  /** Alle sichtbaren Sammlungen (≥ 2 Titel beim Anbieter). Ergebnis wird bis zur nächsten Änderung gemerkt. */
  list() {
    if (this.vis) return this.vis;
    const out = [], mem = new Map();
    const note = (c) => { for (const x of c.items) { const it = CAT[x.kind].items[x.i].it, l = mem.get(it); if (l) { if (!l.includes(c)) l.push(c); } else mem.set(it, [c]); } };
    const fromParts = (parts) => {
      const res = [], used = new Set();
      for (const p of parts) {
        const m = this.match(p);
        if (!m || used.has(m.kind + ':' + m.i)) continue;
        used.add(m.kind + ':' + m.i);
        res.push({ kind: m.kind, i: m.i, p, year: String(p.date || '').slice(0, 4) || CAT[m.kind].items[m.i].it.year || '' });
      }
      return res;
    };
    const today = new Date().toISOString().slice(0, 10);
    // bekannte TMDB-Titel (Bilder, Titel, Datum) – auch für eigene Collections
    const known = new Map();
    if (this.d) {
      for (const cid in this.d.cols) for (const p of this.d.cols[cid].parts) known.set('movie:' + p.id, p);
      for (const bid in this.d.brands) for (const p of this.d.brands[bid].items) if (!known.has(p.type + ':' + p.id)) known.set(p.type + ':' + p.id, p);
    }
    // 3) eigene Collections zuerst – die hat man bewusst angelegt
    for (const o of state.settings.ownColls || []) {
      const items = this.ownItems(o);
      for (const x of items) { const it = CAT[x.kind].items[x.i].it; if (it.tmdb) x.p = known.get((x.kind === 'vod' ? 'movie:' : 'tv:') + it.tmdb) || null; if (x.p && x.p.date) x.year = x.p.date.slice(0, 4); }
      if (items.length < COL_MIN) continue;
      const c = { key: 'o:' + o.id, type: 'own', name: o.name, ov: '', items };
      const top = items.find(x => x.p && x.p.backdrop);
      c.bd = top ? top.p.backdrop : null;
      c.cover = items.map(x => CAT[x.kind].items[x.i].it.cover).find(Boolean) || '';
      out.push(c);
    }
    const d = this.d;
    if (d) {
      // 1) Filmreihen
      const cols = [];
      for (const cid in d.cols) {
        const r = d.cols[cid], items = fromParts(r.parts.filter(p => !p.date || p.date <= today));
        if (items.length < COL_MIN) continue;
        cols.push({ key: 'c' + r.id, type: 'col', id: r.id, name: this.cleanName(r.name), ov: r.ov, bd: r.bd, po: r.po, logo: r.logo, raw: r, items });
      }
      cols.sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'de'));
      // 2) Studios/Marken
      for (const b of COL_BRANDS) {
        const r = d.brands[b.id];
        if (!r) continue;
        const items = fromParts(r.items);
        if (items.length < COL_MIN) continue;
        const bd = items.map(x => x.p.backdrop).filter(Boolean);
        out.push({ key: 'b:' + b.id, type: 'brand', brand: b, name: b.name, ov: b.ov, bd: bd[0] || null, bds: bd.slice(0, 3), items });
      }
      out.push(...cols);
    }
    for (const c of out) note(c);
    this.mem = mem;
    return (this.vis = out);
  },
  ownItems(o) {
    const terms = (o.terms || []).map(t => XS.tokens(XS.norm(t))).filter(t => t.length);
    if (!terms.length) return [];
    const res = [];
    for (const kind of ['vod', 'series']) {
      const S = CAT[kind];
      if (S.status !== 'ready' || !S.items) continue;
      const HS = new Set(state.settings[S.hide] || []), seen = new Set();
      S.items.forEach((x, i) => {
        const it = x.it;
        if (!it.t || (HS.size && HS.has(it.cat)) || seen.has(it.n)) return;
        if (!terms.some(tt => tt.every(t => it.t.includes(t)))) return;
        seen.add(it.n);   // gleicher Titel bei mehreren Zugängen/Qualitäten nur einmal
        res.push({ kind, i, p: null, year: it.year || '' });
      });
      if (res.length > 300) break;
    }
    return res.slice(0, 300);
  },
  get(key) { return this.list().find(c => c.key === key) || null; },
  invalidate() { this.vis = null; },
  /** Sammlungen, zu denen ein Titel gehört (für die Detailseite). it = Katalog-Eintrag, p = TMDB-Titel. */
  of(it, p) {
    this.list();
    if (!it && p && p.id > 0) { const m = this.match(p); if (m) it = CAT[m.kind].items[m.i].it; }
    return (it && this.mem.get(it)) || [];
  },

  /* ---------------- Sortierung ---------------- */
  /** Folgen-/Teilnummer aus dem Titel (Episode IV, Teil 2, … 3) – sonst null. */
  num(t) {
    const s = String(t || '');
    const rom = s.match(/\bEpisode\s+([IVX]{1,4})\b/i);
    if (rom) { const v = { i: 1, v: 5, x: 10 }; let n = 0, prev = 0; for (const ch of rom[1].toLowerCase().split('').reverse()) { const x = v[ch]; n += x < prev ? -x : x; prev = Math.max(prev, x); } return n; }
    const m = s.match(/\b(?:teil|part|kapitel|chapter|episode)\s*(\d{1,2})\b/i) || s.match(/\s(\d{1,2})(?:\s*[:\-–]|$)/);
    return m ? Number(m[1]) : null;
  },
  sorted(c) {
    const items = c.items.slice(), y = x => Number(String(x.p && x.p.date || x.year || '9999').replace(/-/g, '').padEnd(8, '0')) || 99999999;
    if (this.sort === 'year') return items.sort((a, b) => y(a) - y(b));
    // Chronologisch: bekannte Erzählreihenfolge, sonst Teilnummer im Titel, sonst Erscheinungsjahr
    const key = x => {
      const id = x.p && x.p.type === 'movie' ? x.p.id : 0;
      if (COL_CHRONO[id]) return COL_CHRONO[id] * 1e9;
      return y(x);
    };
    const hasChrono = items.some(x => x.p && COL_CHRONO[x.p.id]);
    if (hasChrono) return items.sort((a, b) => key(a) - key(b));
    if (c.type === 'own') {
      const n = x => { const v = this.num(this.itemName(CAT[x.kind].items[x.i].it)); return v == null ? 0 : v; };
      return items.sort((a, b) => (n(a) - n(b)) || (y(a) - y(b)));
    }
    return items.sort((a, b) => y(a) - y(b));
  },

  /* ---------------- „Gesehen“ ---------------- */
  seenOf(x) {
    const it = CAT[x.kind].items[x.i].it, movie = x.kind === 'vod';
    const tm = (x.p && x.p.id) || it.tmdb || 0;
    if (movie) {
      const v = VP.get('m' + it.sid);
      if (VP.done('m' + it.sid) || (tm && WL.connected && WL.seen('movie', tm))) return { done: true };
      return v && v.dur && v.pos > 30 ? { pct: Math.min(100, v.pos / v.dur * 100) } : {};
    }
    const o = tm && WL.connected ? WL.item('tv', tm) : null;
    return o && o.status === 'done' ? { done: true } : o && o.status === 'watching' ? { pct: 0, watching: true } : {};
  },

  /* ---------------- Startseite ---------------- */
  img(path, size) { return path ? `${TM.IMG}${size}${path}` : ''; },
  tileHTML(c) {
    const it0 = c.items[0], bd = c.bd ? this.img(c.bd, 'w780') : c.cover || '';
    if (c.type === 'col' && c.logo === undefined) this.fetchLogo(c.raw);
    const title = c.logo ? `<img class="col-logo" src="${this.img(c.logo, 'w500')}" alt="${esc(c.name)}" loading="lazy">` : `<b class="col-name">${esc(c.name)}</b>`;
    return `<div class="tile col-tile focusable" tabindex="0" data-coll="${esc(c.key)}" aria-label="${esc(c.name)}">
      <div class="art">${bd ? `<img class="col-bd" src="${esc(bd)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}<span class="col-shade"></span>
        <span class="col-ttl">${title}<small>${c.items.length} Titel</small></span></div>
    </div>`;
  },
  brandTileHTML(c) {
    const b = c.brand, bds = (c.bds || []).map(p => this.img(p, 'w780'));
    return `<div class="tile br-tile focusable" tabindex="0" data-coll="${esc(c.key)}" aria-label="${esc(b.name)}" style="--tint:${b.tint}">
      <div class="art">${bds.map((u, i) => `<span class="br-bg b${i}" style="background-image:url('${esc(u)}')"></span>`).join('')}<span class="br-shade"></span>
        <b class="br-name${b.name.length > 10 ? ' long' : ''}">${esc(b.name)}</b></div>
    </div>`;
  },
  homeHTML() {
    if (!state.settings || state.settings.colRow === false) return '';
    const cols = this.list().filter(c => c.type !== 'brand');
    if (!cols.length) return '';
    const max = 20, more = cols.length > max
      ? `<div class="tile col-tile more focusable" tabindex="0" data-coll="all"><div class="art"><span>Alle ${cols.length} →</span></div></div>` : '';
    return `<section class="col-row"><div class="section-label">Collections</div><div class="rail">${cols.slice(0, max).map(c => this.tileHTML(c)).join('')}${more}</div></section>`;
  },
  brandsHTML() {
    if (!state.settings || state.settings.colBrands === false) return '';
    const br = this.list().filter(c => c.type === 'brand');
    return br.length >= 2 ? `<section class="br-row no-pv"><div class="rail">${br.map(c => this.brandTileHTML(c)).join('')}</div></section>` : '';
  },
  rt: null,
  renderSoon() { clearTimeout(this.rt); this.rt = setTimeout(() => this.render(), 300); },
  render() {
    this.invalidate();
    const a = $('#homeBrands'), b = $('#homeColl');
    if (!a || !b) return;
    const ha = this.brandsHTML(), hb = this.homeHTML();
    this.renderSettings();
    if (a._h === ha && b._h === hb) { if (state.view === 'coll') this.renderPage(true); return; }
    this.keep(() => {
      if (a._h !== ha) { a.innerHTML = ha; a._h = ha; }
      if (b._h !== hb) { b.innerHTML = hb; b._h = hb; }
      if (state.view === 'coll') this.renderPage(true);
    });
  },
  /** Fokus über das Neuzeichnen retten (auch für Collection-Kacheln und Einstellungs-Knöpfe). */
  sel(el) {
    const d = el && el.dataset;
    if (!d) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    for (const k of ['coll', 'colgo', 'colsort', 'coldel']) if (d[k]) return `[data-${k}="${CSS.escape(d[k])}"]`;
    return focusSel(el);
  },
  keep(fn) {
    const sel = this.sel(document.activeElement);
    fn();
    if (sel && (!document.activeElement || document.activeElement === document.body)) { const el = visibleOf(sel); if (el) el.focus({ preventScroll: true }); }
  },

  /* ---------------- Collection-Seite ---------------- */
  open(key, from) {
    const c = key === 'all' ? { key: 'all' } : this.get(key);
    if (!c) return;
    if (state.view !== 'coll') this.back = { view: state.view, sel: from && from.dataset && from.dataset.coll ? `[data-coll="${CSS.escape(from.dataset.coll)}"]` : null };
    this.cur = key;
    show('coll');
    this.renderPage(false);
    const f = $('#collBody .col-grid .focusable') || $('#collBody .focusable');
    window.scrollTo(0, 0); navY = 0; navYAt = 0;
    if (f) { f.focus({ preventScroll: true }); requestAnimationFrame(() => { if (document.activeElement === f) scrollToFocus(f); }); }
  },
  close() {
    const b = this.back || { view: 'home' };
    if (this.cur !== 'all' && this.backAll) { this.backAll = false; return this.open('all'); }
    this.cur = null; this.back = null;
    show(b.view);
    const t = b.sel && visibleOf(b.sel);
    if (t) { t.focus({ preventScroll: true }); scrollToFocus(t); }
  },
  renderPage(keep) {
    const box = $('#collBody');
    if (!box) return;
    if (this.cur === 'all') {
      const cols = this.list().filter(c => c.type !== 'brand');
      const html = `<div class="pad"><h1 class="large-title">Collections <small class="title-count">${cols.length}</small></h1></div>
        <div class="grid col-all">${cols.map(c => this.tileHTML(c)).join('')}</div>`;
      if (box._h !== html) { box._h = html; this.keep(() => { box.innerHTML = html; }); }
      return;
    }
    const c = this.get(this.cur);
    if (!c) { box._h = ''; box.innerHTML = '<p class="empty">Diese Collection ist gerade nicht verfügbar.</p>'; return; }
    if (c.type === 'col' && c.logo === undefined) this.fetchLogo(c.raw);
    const items = this.sorted(c);
    const years = items.map(x => Number(String(x.year).slice(0, 4))).filter(Boolean);
    const span = years.length ? (Math.min(...years) === Math.max(...years) ? String(years[0]) : `${Math.min(...years)}–${Math.max(...years)}`) : '';
    const nSeen = items.filter(x => this.seenOf(x).done).length;
    const bd = c.bd ? this.img(c.bd, 'w1280') : c.cover || '';
    const head = c.type === 'brand' ? `<b class="br-name big">${esc(c.name)}</b>`
      : c.logo ? `<img class="col-pg-logo" src="${this.img(c.logo, 'w500')}" alt="${esc(c.name)}">` : `<h1>${esc(c.name)}</h1>`;
    const tiles = items.map(x => {
      const it = CAT[x.kind].items[x.i].it, s = this.seenOf(x);
      const img = x.p && x.p.poster ? this.img(x.p.poster, 'w342') : it.cover || '';
      const title = (x.p && x.p.title) || this.itemName(it);
      return `<div class="tile poster col-item focusable ${s.done ? 'seen' : ''}" tabindex="0" data-ser="${x.kind}:${x.i}">
        <div class="art"><span class="ini">${esc(initials(title))}</span>${img ? `<img class="cov" src="${esc(img)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}
          ${s.done ? `<span class="col-seen" title="Gesehen">${ICO.x('check')}</span>` : ''}${s.pct ? `<span class="pbar"><i style="width:${s.pct.toFixed(1)}%"></i></span>` : ''}</div>
        <div class="caption">${esc(title)}</div>
        <div class="sub">${esc([x.year, x.kind === 'series' ? 'Serie' : null, s.done ? 'Gesehen' : null].filter(Boolean).join(' · '))}</div>
      </div>`;
    }).join('');
    const focused = document.activeElement && box.contains(document.activeElement) ? this.sel(document.activeElement) : null;
    const html = `<div class="col-hero${c.type === 'brand' ? ' brand' : ''}" ${c.type === 'brand' ? `style="--tint:${c.brand.tint}"` : ''}>
        ${bd ? `<div class="col-hero-bg" style="background-image:url('${esc(bd)}')"></div>` : ''}
        <div class="col-hero-in">
          <div class="eyebrow">${c.type === 'brand' ? 'Studio' : c.type === 'own' ? 'Eigene Collection' : 'Collection'}</div>
          ${head}
          <div class="col-meta">${esc([`${items.length} Titel`, span, nSeen ? `${nSeen} gesehen` : null].filter(Boolean).join(' · '))}</div>
          ${c.ov ? `<p class="col-ov">${esc(c.ov)}</p>` : ''}
          <div class="seg col-sort" role="group" aria-label="Sortierung">
            <button class="focusable ${this.sort === 'chrono' ? 'sel' : ''}" data-colsort="chrono" type="button">Chronologisch</button>
            <button class="focusable ${this.sort === 'year' ? 'sel' : ''}" data-colsort="year" type="button">Erscheinungsjahr</button>
          </div>
        </div>
      </div>
      <div class="grid posters col-grid">${tiles}</div>`;
    if (keep && box._h === html) return;   // nichts geändert → nicht neu zeichnen (Bilder würden neu einblenden)
    box._h = html;
    box.innerHTML = html;
    if (keep && focused) { const t = box.querySelector(focused); if (t) t.focus({ preventScroll: true }); }
  },
  setSort(s) {
    this.sort = s;
    try { localStorage.setItem('streamtv.colsort', s); } catch (e) {}
    this.renderPage(false);
    const b = $(`#collBody [data-colsort="${s}"]`);
    if (b) b.focus({ preventScroll: true });
  },

  /* ---------------- Detailseite: „Teil der Collection …“ ---------------- */
  hintHTML(it, p) {
    const rank = { col: 0, own: 1, brand: 2 };
    const l = this.of(it, p).filter(c => c.key !== this.cur).sort((a, b) => rank[a.type] - rank[b.type]);
    if (!l.length) return '';
    return `<div class="col-hint">${l.slice(0, 2).map(c => `<button class="col-link focusable" type="button" data-colgo="${esc(c.key)}">
      <span>${c.type === 'brand' ? 'Mehr von' : 'Teil der Collection'}</span><b>${esc(c.name)}</b>${ICO.x('fwd')}</button>`).join('')}</div>`;
  },
  /** Fokus-Vorschau (oberer Bereich) für Collection-Kacheln. */
  pv(key) {
    const c = this.get(key);
    if (!c) return null;
    return { key: 'col:' + key, title: c.name, logo: c.logo || null, meta: `Collection · ${c.items.length} Titel`, ov: c.ov || '',
      bg: c.bd ? this.img(c.bd, 'w1280') : '' };
  },

  /* ---------------- Einstellungen ---------------- */
  renderSettings() {
    const g = $('#colGroup');
    if (!g) return;
    const a = document.activeElement;
    if (a && g.contains(a) && a.tagName === 'INPUT') return;   // Eingabe nicht unterbrechen
    const s = state.settings, own = s.ownColls || [], list = this.d ? this.list() : [];
    const auto = list.filter(c => c.type === 'col').length, br = list.filter(c => c.type === 'brand').length;
    const scanned = this.d ? Object.keys(this.d.scan).length : 0;
    const status = !TM.key() ? 'Für automatische Collections wird ein TMDB-Schlüssel gebraucht (siehe oben).'
      : `${auto} Filmreihen · ${br} Studios${this.left ? ` · Katalog wird geprüft (${this.left.toLocaleString('de-DE')} offen)` : scanned ? ' · Katalog geprüft' : ''}`;
    const ownRows = own.map(o => {
      const n = this.ownItems(o).length;
      return `<div class="row-item"><div class="meta"><b>${esc(o.name)}</b><small>${esc((o.terms || []).join(', '))} · ${n} Titel${n < COL_MIN ? ' (ab 2 Titeln sichtbar)' : ''}</small></div>
        <div class="actions">${n >= COL_MIN ? `<button class="mini focusable" data-colgo="o:${esc(o.id)}" type="button">Öffnen</button>` : ''}<button class="mini focusable" data-coldel="${esc(o.id)}" type="button">Entfernen</button></div></div>`;
    }).join('');
    const html = `
      <button class="switch focusable ${s.colRow !== false ? 'on' : ''}" id="swColRow" type="button"><span class="lbl"><b>Collections auf der Startseite</b><small>Filmreihen wie Star Wars oder Harry Potter als große Kacheln</small></span><span class="knob"></span></button>
      <button class="switch focusable ${s.colBrands !== false ? 'on' : ''}" id="swColBrands" type="button"><span class="lbl"><b>Studio-Kacheln</b><small>Marvel, Star Wars, Pixar … oben auf der Startseite</small></span><span class="knob"></span></button>
      <div class="row-item"><div class="meta"><b>Automatische Collections</b><small>${esc(status)}</small></div>
        <div class="actions"><button class="mini focusable" id="colRefresh" type="button">Neu ermitteln</button></div></div>
      ${ownRows}
      <div class="form-grid">
        <input class="focusable field" id="colName" placeholder="Name der Collection (z. B. Fast & Furious)" autocomplete="off" />
        <input class="focusable field" id="colTerms" placeholder="Suchbegriffe, durch Komma getrennt (z. B. fast furious, hobbs)" autocomplete="off" />
      </div>
      <div class="form-actions"><button class="btn small focusable" id="colAdd" type="button">${ICO.x('plus')}Collection anlegen</button></div>`;
    if (g._h === html) return;
    g._h = html;
    this.keep(() => { g.innerHTML = html; });
  },
  addOwn() {
    const name = ($('#colName').value || '').trim(), terms = ($('#colTerms').value || name).split(',').map(t => t.trim()).filter(Boolean);
    if (!name) { toast('Bitte einen Namen eingeben'); return; }
    const o = { id: uid(), name, terms };
    state.settings.ownColls = [...(state.settings.ownColls || []), o];
    persist();
    this.render();
    const n = this.ownItems(o).length;
    toast(n >= COL_MIN ? `Collection „${name}“ mit ${n} Titeln angelegt` : `„${name}“ angelegt – bisher ${n} passende${n === 1 ? 'r' : ''} Titel`);
    this.renderSettings();
  },
  delOwn(id) {
    state.settings.ownColls = (state.settings.ownColls || []).filter(o => o.id !== id);
    persist(); this.render(); this.renderSettings();
    const f = $('#colAdd'); if (f) f.focus({ preventScroll: true });
  },
  onCatalog() { this.idx = {}; this.renderSoon(); if (TM.key()) this.ensure(); }
};
TAB_OF.coll = 'home';   // Collection-Seite gehört zur Startseite

/* ---------------- Klicks ---------------- */
document.addEventListener('click', e => {
  const t = e.target;
  const go = t.closest('[data-colgo]');
  if (go) {
    e.stopPropagation();
    const key = go.dataset.colgo;
    if (sheetOpen) closeSheet();
    COL.backAll = false;
    setTimeout(() => COL.open(key), sheetOpen ? 60 : 0);
    return;
  }
  const c = t.closest('[data-coll]');
  if (c) { e.stopPropagation(); COL.backAll = COL.cur === 'all'; COL.open(c.dataset.coll, COL.cur === 'all' ? null : c); return; }
  const s = t.closest('[data-colsort]');
  if (s) { e.stopPropagation(); COL.setSort(s.dataset.colsort); return; }
  const del = t.closest('[data-coldel]');
  if (del) { e.stopPropagation(); COL.delOwn(del.dataset.coldel); return; }
  if (t.closest('#swColRow')) { state.settings.colRow = state.settings.colRow === false; persist(); COL.render(); COL.renderSettings(); $('#swColRow').focus({ preventScroll: true }); return; }
  if (t.closest('#swColBrands')) { state.settings.colBrands = state.settings.colBrands === false; persist(); COL.render(); COL.renderSettings(); $('#swColBrands').focus({ preventScroll: true }); return; }
  if (t.closest('#colRefresh')) { toast('Collections werden neu ermittelt …'); COL.idx = {}; COL.ensure(true); return; }
  if (t.closest('#colAdd')) { COL.addOwn(); return; }
}, true);
/* Zurück aus der Collection-Seite (Browser/Tastatur; Fernbedienung über handleBack) */
document.addEventListener('keydown', e => {
  // Sortier-Schalter: ◀▶ bleibt im Schalter (am Ende passiert nichts)
  const f = document.activeElement;
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && f && f.dataset && f.dataset.colsort && !sheetOpen) {
    const sib = e.key === 'ArrowRight' ? f.nextElementSibling : f.previousElementSibling;
    e.preventDefault(); e.stopImmediatePropagation();
    if (sib) sib.focus({ preventScroll: true });
    return;
  }
  if (state.view !== 'coll' || sheetOpen || playerOpen || CTX.open || saverOpen || !['Escape', 'Backspace'].includes(e.key)) return;
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
  e.preventDefault(); e.stopImmediatePropagation();
  COL.close();
}, true);
