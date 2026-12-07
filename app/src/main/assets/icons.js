/* =====================================================================
   StreamTV – Symbole (eigene, schlichte Linien-Icons im Abyss-Stil)
   ICO.x('play') → <svg …>; Strichstärke/Farbe kommen aus dem CSS (currentColor).
   ===================================================================== */
const ICO = (() => {
  const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  const P = {
    play: '<path d="M8 5.6v12.8a1 1 0 0 0 1.52.85l10.2-6.4a1 1 0 0 0 0-1.7L9.52 4.75A1 1 0 0 0 8 5.6z" fill="currentColor"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1.3" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1.3" fill="currentColor"/>',
    info: `<g ${S}><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/></g><circle cx="12" cy="7.6" r="1.25" fill="currentColor"/>`,
    replay: `<g ${S}><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.5v4h4"/></g>`,
    check: `<path ${S} d="M5 12.5l4.5 4.5L19 7.5"/>`,
    plus: `<path ${S} d="M12 5v14M5 12h14"/>`,
    list: `<g ${S}><path d="M9 6.5h11M9 12h11M9 17.5h11"/></g><g fill="currentColor"><circle cx="4.5" cy="6.5" r="1.3"/><circle cx="4.5" cy="12" r="1.3"/><circle cx="4.5" cy="17.5" r="1.3"/></g>`,
    star: `<path ${S} d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.8L12 16.9l-5.2 2.75 1-5.8-4.2-4.1 5.8-.85z"/>`,
    starOn: '<path fill="currentColor" d="M12 3.1l2.75 5.57 6.15.9-4.45 4.33 1.05 6.12L12 17.12l-5.5 2.9 1.05-6.12L3.1 9.57l6.15-.9z"/>',
    sliders: `<g ${S}><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></g>`,
    close: `<path ${S} d="M6 6l12 12M18 6L6 18"/>`,
    next: '<path fill="currentColor" d="M5.5 6.1v11.8a.9.9 0 0 0 1.4.75l8.3-5.9a.9.9 0 0 0 0-1.5L6.9 5.35a.9.9 0 0 0-1.4.75z"/><rect x="16.5" y="5" width="2.6" height="14" rx="1.1" fill="currentColor"/>',
    subs: `<g ${S}><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 11h3M13 11h4M7 15h7M16.5 15h.5"/></g>`,
    search: `<g ${S}><circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.6-4.6"/></g>`,
    heart: `<path ${S} d="M12 20s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 7.5 2.7C19.5 15.4 12 20 12 20z"/>`,
    flag: `<g ${S}><path d="M6 21V4"/><path d="M6 4.5h11l-2.5 4 2.5 4H6"/></g>`,
    back: `<path ${S} d="M15 5l-7 7 7 7"/>`,
    fwd: `<path ${S} d="M9 5l7 7-7 7"/>`,
    film: `<g ${S}><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></g>`,
    tv: `<g ${S}><rect x="3" y="5" width="18" height="12" rx="2.5"/><path d="M8 20.5h8"/></g>`,
    clock: `<g ${S}><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></g>`,
    rew10: `<g ${S}><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.5v4h4"/></g><text x="12.6" y="15.4" font-size="7.2" font-weight="700" text-anchor="middle" fill="currentColor" font-family="Inter,sans-serif">10</text>`,
    fwd10: `<g ${S}><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M20 4.5v4h-4"/></g><text x="11.4" y="15.4" font-size="7.2" font-weight="700" text-anchor="middle" fill="currentColor" font-family="Inter,sans-serif">10</text>`
  };
  return { x: (n, cls) => `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`, has: n => n in P };
})();
