// Styles of the cosmic backdrop (fork addition). Everything is scoped under
// html.lu-cosmic-on, which the backdrop sets only while it is showing (dark
// theme, switch on), so turning it off gives back the app's own look exactly.
//
// The app's surfaces are opaque greys; here the framed panels (main pane,
// sidebars, Create's stage and panel: the ones that carry ring-1 and the
// #1e1e1e ground) turn into tinted glass so the sky reads through, and the
// canvas-coloured strips (title bar, header, the shell) go clear.

// The deck's holographic card, standing still. The same look for every card
// listed here: Models (installed rows and catalogue tiles), Personas, and the
// Cloud APIs cards of Settings, AI Backends.
const API_CARD = '[data-testid="cloud-api-grid"] .lu-api-card'
const HOLO_CARDS = ['[data-testid="models-pane"] .lu-tile', '[data-persona-card]', API_CARD]
const HUES = [190, 300, 160, 35, 265, 215]
const on = (suffix = '') => HOLO_CARDS.map((c) => `html.lu-cosmic-on ${c}${suffix}`).join(',\n')

const HOLO_CSS = `
${on()} {
  --h: 190; position: relative; overflow: visible;
  --hc: hsl(var(--h) 100% 64%); --hd: hsl(var(--h) 90% 60% / .30);
  /* no backdrop blur: dozens of cards re-blurring a moving sky costs too much */
  background: radial-gradient(120% 140% at 50% 0%, hsl(var(--h) 90% 40% / .24), rgba(6,10,26,.80) 62%) !important;
  border: 1px solid var(--hd) !important; border-radius: 14px !important;
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.02), 0 10px 34px rgba(0,0,0,.45), 0 0 26px hsl(var(--h) 100% 55% / .14) !important;
  transition: box-shadow .2s, border-color .2s, transform .2s;
}
${on(':hover')},
${on(':focus-within')} {
  border-color: var(--hc) !important;
  box-shadow: 0 14px 44px rgba(0,0,0,.55), 0 0 40px hsl(var(--h) 100% 55% / .38) !important;
}
html.lu-cosmic-on [data-testid="models-pane"] .lu-tile--active,
html.lu-cosmic-on [data-persona-card][aria-pressed="true"],
html.lu-cosmic-on ${API_CARD}[data-state="ready"] {
  border-color: var(--hc) !important;
  box-shadow: 0 0 0 1px var(--hc), 0 0 44px hsl(var(--h) 100% 55% / .45) !important;
}
/* corner brackets, as on the deck's modules */
${on('::before')},
${on('::after')} {
  content: ''; position: absolute; width: 12px; height: 12px; pointer-events: none; opacity: .85;
  border: 2px solid var(--hc);
}
${on('::before')} { left: -1px; top: -1px; border-right: 0; border-bottom: 0; border-top-left-radius: 14px; }
${on('::after')} { right: -1px; bottom: -1px; border-left: 0; border-top: 0; border-bottom-right-radius: 14px; }
/* one light per card, cycling like the deck's modules */
${HUES.map((h, i) => `html.lu-cosmic-on [data-testid="models-pane"] :nth-child(6n+${i + 1}) > .lu-tile,
html.lu-cosmic-on [data-testid="models-pane"] .lu-tile:nth-child(6n+${i + 1}),
html.lu-cosmic-on [data-persona-grid] > :nth-child(6n+${i + 1}) > [data-persona-card],
html.lu-cosmic-on [data-persona-grid] > [data-persona-card]:nth-child(6n+${i + 1}),
html.lu-cosmic-on ${API_CARD}[data-hue="${i + 1}"] { --h: ${h}; }`).join('\n')}

/* Personas: the icon sits in the deck's glowing badge, the name in light */
/* standing still: no zoom on hover; room in the scrolling grid for the glow */
html.lu-cosmic-on [data-persona-card] { scale: none !important; transform: none !important; }
html.lu-cosmic-on [data-persona-grid] { padding: 10px 12px 12px 10px; }
html.lu-cosmic-on [data-persona-card] [data-persona-badge] {
  background: var(--hc) !important; box-shadow: 0 0 14px hsl(var(--h) 100% 60% / .6);
}
html.lu-cosmic-on [data-persona-card] [data-persona-badge] svg { color: rgb(4,6,15) !important; }
html.lu-cosmic-on [data-persona-card] img { box-shadow: 0 0 0 2px var(--hc), 0 0 14px hsl(var(--h) 100% 60% / .6); }
html.lu-cosmic-on [data-persona-card] span { color: rgb(234,252,255) !important; letter-spacing: .03em; }

/* Cloud APIs: a card keeps its light while the search narrows the list, so the
   light comes with the card (data-hue) and not from its place in the grid.
   A saved key is the bright ring above; a service waiting for its key shows a
   lit edge; the card for a service that is not listed keeps its dashed edge. */
html.lu-cosmic-on ${API_CARD}[data-state="needs-key"] { border-color: var(--hc) !important; }
html.lu-cosmic-on ${API_CARD}[data-preset="custom-openai"] { border-style: dashed !important; }
html.lu-cosmic-on ${API_CARD} [data-api-name] { color: rgb(234,252,255) !important; letter-spacing: .03em; }
html.lu-cosmic-on ${API_CARD} [data-api-host] { color: hsl(var(--h) 70% 82% / .62) !important; }
html.lu-cosmic-on ${API_CARD} [data-api-state] { color: hsl(var(--h) 80% 80% / .78) !important; }
html.lu-cosmic-on ${API_CARD}[data-state="needs-key"] [data-api-state],
html.lu-cosmic-on ${API_CARD}[data-state="ready"] [data-api-state] { color: var(--hc) !important; }
`

export const COSMIC_CSS = `
html.lu-cosmic-on, html.lu-cosmic-on body { background: rgb(4,6,15); }
.lu-cosmic-sky { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
.lu-cosmic-sky canvas { position: absolute; inset: 0; display: block; }

html.lu-cosmic-on [data-app-shell] { background: transparent !important; }
html.lu-cosmic-on [data-app-shell] > .lu-shell-content { position: relative; z-index: 1; }
html.lu-cosmic-on header.dark\\:bg-lu-canvas,
html.lu-cosmic-on .h-8.dark\\:bg-lu-canvas { background: rgba(4,6,15,.35) !important; }

/* framed panels become glass */
html.lu-cosmic-on .ring-1.dark\\:bg-\\[\\#1e1e1e\\] {
  background: linear-gradient(180deg, rgba(10,18,40,.40), rgba(8,10,28,.50)) !important;
  box-shadow: inset 0 0 0 1px hsl(190 90% 62% / .13), 0 0 34px hsl(190 100% 55% / .06), 0 18px 60px rgba(0,0,0,.35) !important;
}
/* the side rails carry text over busy sky: a little more tint and a blur */
html.lu-cosmic-on aside .ring-1.dark\\:bg-\\[\\#1e1e1e\\],
html.lu-cosmic-on .rounded-\\[10px\\].dark\\:bg-\\[\\#1e1e1e\\],
html.lu-cosmic-on .z-20.dark\\:bg-\\[\\#1e1e1e\\] {
  background: linear-gradient(180deg, rgba(10,18,40,.62), rgba(8,10,28,.70)) !important;
  backdrop-filter: blur(12px) saturate(130%); -webkit-backdrop-filter: blur(12px) saturate(130%);
}
html.lu-cosmic-on .h-full.w-full.dark\\:bg-\\[\\#141414\\] { background: transparent !important; }

/* the page orbit */
.lu-cosmic-orbit { position: absolute; left: 0; top: 0; width: 220px; height: 220px; color: hsl(190 100% 70%);
  --orbit-op: .9; transform: translate(-50%, -50%); opacity: var(--orbit-op); filter: drop-shadow(0 0 18px hsl(190 100% 55% / .45));
  transition: opacity .4s ease, left .25s ease, top .25s ease, width .25s ease, height .25s ease; }
.lu-cosmic-orbit.is-dense { --orbit-op: .4; }
.lu-cosmic-orbit.is-paused * { animation-play-state: paused !important; }
.lu-cosmic-orbit svg { display: block; width: 100%; height: 100%; overflow: visible; }
.lu-cosmic-orbit svg * { vector-effect: non-scaling-stroke; }
/* the orbit's rings: each one a box of its own that the compositor turns
   (deck/cosmic-sky.ts, orbitRings), the speeds of the deck's orb */
.lu-cosmic-ring { position: absolute; inset: 0; }
.lu-cosmic-ring.is-fast { animation: hd-spin 6s linear infinite; }
.lu-cosmic-ring.is-rev { animation: hd-spin 14s linear infinite reverse; }
.lu-cosmic-ring.is-slow { animation: hd-spin 30s linear infinite; }
.lu-cosmic-orbit-label { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  font-family: 'Space Grotesk', Inter, ui-sans-serif, system-ui, sans-serif; font-weight: 700;
  letter-spacing: .3em; padding-left: .3em; color: rgb(4,6,15); text-transform: uppercase; white-space: nowrap; }
.lu-cosmic-orbit.is-entering { animation: lu-cosmic-enter .7s cubic-bezier(.2,.9,.25,1); }
@keyframes lu-cosmic-enter { 0% { opacity: 0; transform: translate(-50%, -50%) scale(.6) rotate(-40deg); }
  100% { opacity: var(--orbit-op); transform: translate(-50%, -50%) scale(1) rotate(0); } }

/* the chat landing gives its monogram place to the orbit */
html.lu-cosmic-on [data-testid="chat-landing"] > img:first-child { opacity: 0; width: 200px; height: 200px; margin-bottom: 8px; }
/* so does Create's empty stage (its logo carries data-cosmic-anchor) */
html.lu-cosmic-on img[data-cosmic-anchor] { opacity: 0; width: 132px !important; height: 132px !important; }

${HOLO_CSS}
@media (prefers-reduced-motion: reduce) {
  .lu-cosmic-orbit * { animation: none !important; }
  .lu-cosmic-orbit.is-entering { animation: none; }
}
`
