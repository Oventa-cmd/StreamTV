/* =====================================================================
   StreamTV – Einstellungen mit Kategorien (wie die Systemeinstellungen
   eines Android-Fernsehers): links eine scrollbare Liste der Bereiche,
   rechts die Einstellungen des gewählten Bereichs.

   Die einzelnen Gruppen (Konto, Quellen, Datenschutz …) werden weiterhin
   von ihren Modulen erzeugt. Dieses Modul ordnet jede Gruppe über ihre
   Überschrift einem Bereich zu und blendet nur den gewählten ein –
   neue Gruppen (auch nachträglich eingefügte) werden automatisch erkannt.

   Fernbedienung: ▲▼ in der Liste wechselt den Bereich sofort, ▶ / OK
   springt in die Einstellungen, ◀ am linken Rand bzw. Zurück wieder in
   die Liste.
   ===================================================================== */
const SETNAV = (() => {
  const S = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
  const svg = d => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  // Reihenfolge = Reihenfolge in der Liste
  const CATS = [
    { id: 'konto', name: 'Konto & Profile', re: /^(Konto|Profile)/i, ico: `<g ${S}><circle cx="12" cy="8.5" r="3.6"/><path d="M4.8 19.5c1.3-3.3 4-5 7.2-5s5.9 1.7 7.2 5"/></g>` },
    { id: 'quellen', name: 'Quellen', re: /^Meine Quellen/i, ico: `<g ${S}><rect x="3.5" y="5" width="17" height="11.5" rx="2"/><path d="M8.5 20h7M12 16.5V20"/></g>` },
    { id: 'wiedergabe', name: 'Wiedergabe', re: /^(Wiedergabe|Trailer)/i, ico: `<g ${S}><circle cx="12" cy="12" r="8.6"/></g><path d="M10 8.6v6.8l5.4-3.4z" fill="currentColor"/>` },
    { id: 'inhalte', name: 'Inhalte', re: /^(Inhalte|Collections)/i, ico: `<g ${S}><rect x="3.5" y="4" width="7" height="7" rx="1.6"/><rect x="13.5" y="4" width="7" height="7" rx="1.6"/><rect x="3.5" y="14" width="7" height="6" rx="1.6"/><rect x="13.5" y="14" width="7" height="6" rx="1.6"/></g>` },
    { id: 'watchlist', name: 'Watchlist', re: /^Serien-Empfehlungen|^Watchlist/i, ico: `<g ${S}><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-3.6L6 20V5a1 1 0 0 1 1-1z"/></g>` },
    { id: 'darstellung', name: 'Darstellung', re: /^Darstellung/i, ico: `<g ${S}><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.9 1.4-1.9-.5-1.2.3-2.4 1.6-2.4h1.6a3.9 3.9 0 0 0 3.9-3.9c0-4.9-3.8-8.8-8.5-8.8z"/></g><g fill="currentColor"><circle cx="7.8" cy="11" r="1.2"/><circle cx="10.5" cy="7.4" r="1.2"/><circle cx="15" cy="7.8" r="1.2"/></g>` },
    { id: 'launcher', name: 'TV-Launcher', re: /^TV-Launcher/i, ico: `<g ${S}><path d="M4 11.2 12 4.5l8 6.7V19a1 1 0 0 1-1 1h-4.5v-5.2h-5V20H5a1 1 0 0 1-1-1z"/></g>` },
    { id: 'vpn', name: 'VPN', re: /ProtonVPN|^VPN/i, ico: `<g ${S}><path d="M12 3.5 5 6.2v5.3c0 4.3 2.9 7.6 7 9 4.1-1.4 7-4.7 7-9V6.2z"/></g>` },
    { id: 'datenschutz', name: 'Datenschutz', re: /^Datenschutz/i, ico: `<g ${S}><rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/></g>` },
    { id: 'rueckblick', name: 'Rückblick', re: /^Rückblick/i, ico: `<g ${S}><path d="M5 19.5V13M10 19.5V8.5M15 19.5V11M20 19.5V5"/></g>` },
    { id: 'system', name: 'System & Updates', re: /^(App-Update|Allgemein)/i, ico: `<g ${S}><circle cx="12" cy="12" r="3"/><path d="M19.4 13a7.5 7.5 0 0 0 0-2l2-1.5-2-3.5-2.4 1a7.6 7.6 0 0 0-1.7-1L15 3.5h-4l-.4 2.5a7.6 7.6 0 0 0-1.7 1l-2.4-1-2 3.5 2 1.5a7.5 7.5 0 0 0 0 2l-2 1.5 2 3.5 2.4-1a7.6 7.6 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.6 7.6 0 0 0 1.7-1l2.4 1 2-3.5z"/></g>` }
  ];
  const KEY = 'stv.setcat';
  const BACK = ['Escape', 'Backspace', 'GoBack', 'BrowserBack'];
  let view, wrap, list, pane, head, active = null, mo = null;

  const byId = id => CATS.find(c => c.id === id);
  const catFor = text => {
    const t = String(text || '').trim();
    const c = CATS.find(c => c.re.test(t));
    if (c) return c.id;
    // Unbekannte Gruppe: eigener Bereich mit ihrem Namen
    const id = 'x-' + t.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-').replace(/^-|-$/g, '');
    if (!byId(id)) CATS.splice(CATS.length - 1, 0, { id, name: t.replace(/\s*·.*$/, ''), re: new RegExp('^' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ico: `<g ${S}><circle cx="12" cy="12" r="8"/></g>` });
    return id;
  };
  const titleOf = el => el.classList.contains('group-title') ? el : el.querySelector(':scope > .group-title');
  const shown = el => !!el.getClientRects().length;

  /** Jede Gruppe ihrem Bereich zuordnen (data-scat). Elemente vor der ersten Überschrift gehören zum ersten Bereich. */
  function tag() {
    let cur = null;
    const kids = [...pane.children].filter(el => el !== head);
    for (const el of kids) {
      if (el.classList.contains('large-title')) continue;
      const t = titleOf(el);
      if (t) {
        cur = catFor(t.textContent);
        // Überschrift, die nur den Bereichsnamen wiederholt, ausblenden
        const c = byId(cur);
        t.classList.toggle('scat-dup', !!c && t.textContent.trim().replace(/\s*·.*$/, '').toLowerCase() === c.name.toLowerCase());
      }
      else if (el.id === 'webNote') { el.dataset.scat = 'quellen'; continue; }
      el.dataset.scat = cur || 'konto';
    }
    buildList();
    if (!active || !present(active)) select(present(load()) ? load() : firstPresent(), false);
    else apply();
  }
  /** Bereiche, die auf diesem Gerät etwas enthalten (VPN, TV-Launcher … gibt es nur in der TV-App). */
  const web = () => document.documentElement.classList.contains('web');
  const usable = el => !el.classList.contains('hidden') && !(web() && el.classList.contains('app-only'))
    && !(el.id === 'lnGroupWrap' && !launcherThere());
  const present = id => !!id && [...pane.querySelectorAll(':scope > [data-scat]')].some(el => el.dataset.scat === id && usable(el) && (titleOf(el) || el.classList.contains('group')));
  const launcherThere = () => { try { return !!(window.StreamTVApp && StreamTVApp.launcherVersion && StreamTVApp.launcherVersion()); } catch (e) { return false; } };
  const firstPresent = () => (CATS.find(c => present(c.id)) || CATS[0]).id;
  const load = () => { try { return sessionStorage.getItem(KEY); } catch (e) { return null; } };

  function buildList() {
    const ids = CATS.filter(c => present(c.id)).map(c => c.id);
    const have = [...list.querySelectorAll('[data-scat-btn]')].map(b => b.dataset.scatBtn);
    if (ids.join() === have.join()) return;
    const f = document.activeElement && list.contains(document.activeElement) ? document.activeElement.dataset.scatBtn : null;
    list.innerHTML = ids.map(id => {
      const c = byId(id);
      return `<button class="set-cat focusable" type="button" data-scat-btn="${id}">${svg(c.ico)}<span>${c.name}</span></button>`;
    }).join('');
    if (f) { const b = list.querySelector(`[data-scat-btn="${f}"]`); if (b) b.focus({ preventScroll: true }); }
    apply();
  }

  function apply() {
    for (const el of pane.children) if (el.dataset.scat) el.classList.toggle('scat-on', el.dataset.scat === active);
    list.querySelectorAll('[data-scat-btn]').forEach(b => {
      const on = b.dataset.scatBtn === active;
      b.classList.toggle('active', on);
      b.setAttribute('aria-current', on ? 'true' : 'false');
    });
    const c = byId(active);
    head.textContent = c ? c.name : '';
  }

  /** Bereich wählen. scrollTop: Seite nach oben (beim Wechsel per Liste). */
  function select(id, scrollTop = true) {
    if (!id) return;
    const changed = id !== active;
    active = id;
    if (scrollTop) try { sessionStorage.setItem(KEY, id); } catch (e) {}
    apply();
    if (changed && scrollTop && view.classList.contains('active')) {
      pane.classList.remove('scat-in'); void pane.offsetWidth; pane.classList.add('scat-in');
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }
  const activeBtn = () => list.querySelector('.set-cat.active') || list.querySelector('.set-cat');
  function focusList() {
    const b = activeBtn();
    if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest' }); }
  }
  function focusPane() {
    const f = [...pane.querySelectorAll('.focusable')].find(el => shown(el) && !el.disabled);
    if (f) { f.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'auto' }); }
  }

  function keys(e) {
    if (!view || !view.classList.contains('active')) return;
    if (typeof playerOpen !== 'undefined' && playerOpen) return;
    if (typeof sheetOpen !== 'undefined' && sheetOpen) return;
    const a = document.activeElement;
    if (!a || !view.contains(a)) return;
    const typing = (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && !a.readOnly && a.dataset.locked !== '1';
    const inList = list.contains(a), inPane = pane.contains(a);
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (inList) {
      const btns = [...list.querySelectorAll('.set-cat')], i = btns.indexOf(a);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const n = btns[i + (e.key === 'ArrowDown' ? 1 : -1)];
        if (n) { stop(); n.focus({ preventScroll: true }); n.scrollIntoView({ block: 'nearest' }); }
        else if (e.key === 'ArrowDown') stop();
        // ▲ am ersten Eintrag: normal weiter in die Kopfleiste
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') { stop(); focusPane(); return; }
      if (e.key === 'ArrowLeft') { stop(); return; }
      return;
    }
    if (inPane && !typing && BACK.includes(e.key)) { stop(); focusList(); }
  }

  function init() {
    view = document.getElementById('view-settings');
    const set = view && view.querySelector('.settings');
    if (!set || set.querySelector('.set-split')) return;
    set.classList.add('set2');
    wrap = document.createElement('div'); wrap.className = 'set-split';
    const side = document.createElement('nav'); side.className = 'set-side'; side.setAttribute('aria-label', 'Bereiche');
    side.innerHTML = '<div class="set-side-title">Einstellungen</div><div class="set-cats" role="list"></div>';
    list = side.querySelector('.set-cats');
    pane = document.createElement('div'); pane.className = 'set-pane';
    head = document.createElement('h2'); head.className = 'set-head';
    // Alles Bisherige wandert in die rechte Spalte – Module, die „nach der Überschrift“ einfügen, landen so auch dort
    while (set.firstChild) pane.appendChild(set.firstChild);
    pane.insertBefore(head, pane.firstChild);
    wrap.append(side, pane);
    set.appendChild(wrap);

    list.addEventListener('focusin', e => {
      const b = e.target.closest('[data-scat-btn]');
      if (!b) return;
      // Aus den Einstellungen nach links: immer zum aktiven Bereich (nicht zu dem, der zufällig daneben liegt)
      const from = e.relatedTarget;
      if (from && pane.contains(from) && b.dataset.scatBtn !== active) { const ab = activeBtn(); if (ab) { ab.focus({ preventScroll: true }); return; } }
      select(b.dataset.scatBtn);
    });
    list.addEventListener('click', e => {
      const b = e.target.closest('[data-scat-btn]');
      if (!b) return;
      e.stopPropagation();
      select(b.dataset.scatBtn);
      // Maus/Touch: Bereich anzeigen; auf dem Handy direkt zu den Einstellungen scrollen
      if (matchMedia('(max-width:720px)').matches) pane.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    document.addEventListener('keydown', keys, true);

    // Wird ein Element in einem ausgeblendeten Bereich fokussiert (z. B. „Jetzt installieren“ nach Update-Hinweis),
    // erst dessen Bereich öffnen
    const of = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (o) {
      if (pane && this.closest && pane.contains(this)) {
        const top = [...pane.children].find(el => el.contains(this));
        if (top && top.dataset.scat && top.dataset.scat !== active) select(top.dataset.scat, false);
      }
      return of.call(this, o);
    };

    // TV-Launcher: Sprung in dessen Einstellungen bzw. auf den Startbildschirm
    const ln = (id, what) => { const b = document.getElementById(id); if (b) b.addEventListener('click', e => {
      e.stopPropagation();
      let ok = false; try { ok = !!(window.StreamTVApp && StreamTVApp.openLauncher && StreamTVApp.openLauncher(what)); } catch (x) {}
      if (!ok && typeof toast === 'function') toast(what ? 'Bitte StreamTV aktualisieren bzw. TV-Launcher installieren' : 'TV-Launcher nicht gefunden');
    }); };
    ln('lnSettings', 'settings'); ln('lnHome', '');
    const lw = document.getElementById('lnGroupWrap'); if (lw && !launcherThere()) lw.classList.add('hidden');

    mo = new MutationObserver(() => tag());
    mo.observe(pane, { childList: true });
    // Gruppen, die sich selbst ein-/ausblenden (z. B. „hidden“), beim Öffnen neu prüfen
    new MutationObserver(() => { if (view.classList.contains('active')) { buildList(); if (!load()) select(firstPresent(), false); } }).observe(view, { attributes: true, attributeFilter: ['class'] });
    tag();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  return {
    /** Bereich öffnen (z. B. per Deep Link streamtv://settings/darstellung). */
    open(id, focus = true) {
      if (!byId(id) || !present(id)) return false;
      select(id);
      if (focus) setTimeout(focusList, 0);
      return true;
    },
    ids: () => CATS.map(c => c.id)
  };
})();
window.SETNAV = SETNAV;
