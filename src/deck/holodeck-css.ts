// Styles for the Nebula Deck (holodeck.ts). Kept in a string so the engine
// stays one self-contained import, in the app and in the stand-alone preview.
// Every rule is scoped under .hd-root so nothing leaks into the app.

export const DECK_CSS = `
.hd-root{position:fixed;inset:0;z-index:9000;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;
  background:rgb(4,6,15);color:#d8f6ff;color-scheme:dark;
  font-family:'Space Grotesk',Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;
  --c:hsl(190 100% 62%);--c-dim:hsl(190 90% 60% / .35);--m:hsl(320 100% 66%)}
.hd-root *{box-sizing:border-box}
.hd-sky{position:absolute;inset:0;display:block}
.hd-layer{position:absolute;inset:0}

/* top bar */
.hd-bar-top{position:absolute;left:0;right:0;top:0;z-index:5000;display:flex;align-items:center;gap:16px;
  padding:calc(10px + env(safe-area-inset-top,0px)) max(16px,env(safe-area-inset-right,0px)) 10px max(16px,env(safe-area-inset-left,0px));
  background:linear-gradient(180deg,rgba(4,6,15,.85),rgba(4,6,15,0));pointer-events:none}
.hd-actions{pointer-events:auto}
.hd-brand{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;font-weight:700;letter-spacing:.32em;font-size:12px;color:var(--c);text-shadow:0 0 12px hsl(190 100% 60% / .7)}
.hd-hint{flex:1;min-width:0;font-family:'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;font-size:11px;color:hsl(200 40% 70% / .6);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hd-actions{display:flex;gap:8px}
.hd-actions button{font:inherit;font-size:12px;letter-spacing:.08em;color:#d8f6ff;cursor:pointer;min-height:40px;padding:0 16px;border-radius:999px;
  background:rgba(20,40,70,.45);border:1px solid var(--c-dim);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.hd-actions button:hover,.hd-actions button:focus-visible{border-color:var(--c);box-shadow:0 0 14px hsl(190 100% 60% / .35);outline:none}
.hd-actions .hd-exit{border-color:hsl(320 90% 66% / .5);color:hsl(320 100% 85%)}
@media (max-width:640px){.hd-hint{display:none}}

/* core orb */
.hd-orb{position:absolute;left:0;top:0;width:200px;height:200px;padding:0;border:0;background:none;cursor:pointer;border-radius:50%;
  --h:190;color:hsl(190 100% 70%);z-index:1;filter:drop-shadow(0 0 18px hsl(190 100% 55% / .45))}
.hd-orb svg{width:100%;height:100%;overflow:visible}
.hd-orb:focus-visible{outline:2px solid var(--c);outline-offset:6px}
.hd-orb-label{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-size:11px;font-weight:700;letter-spacing:.3em;
  color:rgb(4,6,15);padding-left:.3em}

/* modules */
.hd-mod{position:absolute;left:0;top:0;width:196px;padding:12px 14px 14px;border-radius:18px;cursor:grab;will-change:transform;
  --hc:hsl(var(--h) 100% 64%);--hd:hsl(var(--h) 90% 60% / .28);color:hsl(var(--h) 100% 78%);
  background:radial-gradient(120% 90% at 50% 0%,hsl(var(--h) 90% 40% / .22),rgba(6,10,26,.72) 60%);
  border:1px solid var(--hd);backdrop-filter:blur(10px) saturate(140%);-webkit-backdrop-filter:blur(10px) saturate(140%);
  box-shadow:0 0 0 1px rgba(255,255,255,.02) inset,0 10px 40px rgba(0,0,0,.45),0 0 28px hsl(var(--h) 100% 55% / .14);
  transition:box-shadow .2s,border-color .2s,opacity .26s}
.hd-mod:focus-visible{outline:none;border-color:var(--hc);box-shadow:0 0 0 2px var(--hc),0 0 40px hsl(var(--h) 100% 55% / .4)}
.hd-mod.hd-held{cursor:grabbing;border-color:var(--hc);box-shadow:0 18px 60px rgba(0,0,0,.6),0 0 46px hsl(var(--h) 100% 55% / .45)}
.hd-mod.hd-opening{opacity:0;transition:opacity .26s,filter .26s;filter:brightness(2.2) blur(2px)}
.hd-mod-head{display:flex;align-items:center;gap:10px}
.hd-glyph{display:grid;place-items:center;min-width:30px;height:30px;padding:0 6px;border-radius:9px;font-size:11px;font-weight:700;letter-spacing:.06em;
  color:rgb(4,6,15);background:var(--hc);box-shadow:0 0 14px hsl(var(--h) 100% 60% / .6)}
.hd-title{font-size:15px;font-weight:600;letter-spacing:.04em;color:#eafcff}
.hd-art{height:120px;margin:8px 0 6px;display:grid;place-items:center}
.hd-art svg{width:120px;height:120px;overflow:visible}
.hd-line{font-family:'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;font-size:11px;line-height:1.35;color:hsl(var(--h) 60% 82% / .85);
  min-height:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hd-open{margin-top:10px;width:100%;min-height:40px;font:inherit;font-size:12px;letter-spacing:.14em;text-transform:uppercase;cursor:pointer;
  color:#eafcff;border-radius:11px;border:1px solid var(--hd);background:hsl(var(--h) 90% 50% / .12)}
.hd-open:hover,.hd-open:focus-visible{outline:none;border-color:var(--hc);background:hsl(var(--h) 90% 50% / .24)}
.hd-corner{position:absolute;width:12px;height:12px;border:2px solid var(--hc);opacity:.85;pointer-events:none}
.hd-c1{left:-1px;top:-1px;border-right:0;border-bottom:0;border-top-left-radius:18px}
.hd-c2{right:-1px;top:-1px;border-left:0;border-bottom:0;border-top-right-radius:18px}
.hd-c3{left:-1px;bottom:-1px;border-right:0;border-top:0;border-bottom-left-radius:18px}
.hd-c4{right:-1px;bottom:-1px;border-left:0;border-top:0;border-bottom-right-radius:18px}

/* svg art */
.hd-root svg *{vector-effect:non-scaling-stroke}
.hd-stroke{fill:none;stroke:currentColor;stroke-width:1.3}
.hd-faint{opacity:.35}
.hd-bright{stroke:hsl(var(--h,190) 100% 82%);stroke-width:2;filter:drop-shadow(0 0 4px currentColor)}
.hd-dash{stroke-dasharray:3 6}
.hd-dash2{stroke-dasharray:18 8 2 8}
.hd-core{fill:hsl(var(--h,190) 100% 66%);filter:drop-shadow(0 0 10px hsl(var(--h,190) 100% 60%))}
.hd-sweep{fill:hsl(var(--h,190) 100% 62% / .28)}
.hd-blip{fill:hsl(var(--h,190) 100% 82%);animation:hd-blip 2.4s ease-in-out infinite}
.hd-d2{animation-delay:.8s}.hd-d3{animation-delay:1.6s}
.hd-bar{fill:hsl(var(--h,190) 100% 64% / .75);transform-box:fill-box;transform-origin:50% 100%;animation:hd-eq 1.6s ease-in-out infinite}
.hd-node{fill:hsl(var(--h,190) 100% 72%)}
.hd-node.hd-alt{fill:hsl(320 100% 72%)}
.hd-hex{fill:hsl(var(--h,190) 100% 60% / .1);stroke:currentColor;stroke-width:1.2;animation:hd-hex 3s ease-in-out infinite}
.hd-area{fill:hsl(var(--h,190) 100% 60% / .12)}
.hd-draw{stroke-dasharray:240;animation:hd-draw 4s ease-in-out infinite}
.hd-spin,.hd-spin-rev,.hd-spin-slow,.hd-breathe{transform-box:view-box;transform-origin:50% 50%}
.hd-spin{animation:hd-spin 6s linear infinite}
.hd-spin-rev{animation:hd-spin 14s linear infinite reverse}
.hd-spin-slow{animation:hd-spin 30s linear infinite}
.hd-breathe{animation:hd-breathe 3.2s ease-in-out infinite}
.hd-clock{display:flex;flex-direction:column;align-items:center;gap:4px}
.hd-time{font-family:'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;font-size:38px;font-weight:600;letter-spacing:.04em;color:#eafcff;
  text-shadow:0 0 18px hsl(var(--h,190) 100% 60% / .8)}
.hd-date{font-size:12px;letter-spacing:.24em;text-transform:uppercase;color:hsl(var(--h,190) 70% 80% / .8)}

@keyframes hd-spin{to{transform:rotate(360deg)}}
@keyframes hd-breathe{0%,100%{opacity:.25;transform:scale(.92)}50%{opacity:.9;transform:scale(1.08)}}
@keyframes hd-blip{0%,100%{opacity:.2}50%{opacity:1}}
@keyframes hd-eq{0%,100%{transform:scaleY(.25)}50%{transform:scaleY(1)}}
@keyframes hd-hex{0%,100%{fill-opacity:.15;opacity:.5}50%{fill-opacity:.9;opacity:1}}
@keyframes hd-draw{0%{stroke-dashoffset:240}60%,100%{stroke-dashoffset:0}}

.hd-reduced *,.hd-reduced *::before,.hd-reduced *::after{animation:none!important;transition:none!important}
.hd-reduced .hd-draw{stroke-dasharray:none}
`

// The page background (deck/backdrop.ts) and the stationary holographic look
// it gives the app's own tiles. Scoped to the dark theme: the sky is dark, and
// the light theme keeps its plain surfaces.
export const BACKDROP_CSS = `
.hd-backdrop{position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none;border-radius:inherit;
  background:rgb(4,6,15);--c:hsl(190 100% 62%);--c-dim:hsl(190 90% 60% / .35);
  font-family:'Space Grotesk',Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif}
.hd-backdrop *{box-sizing:border-box}
.hd-backdrop .hd-orb-page{left:50%;top:50%;width:260px;height:260px;transform:translate(-50%,-50%);cursor:default;opacity:.5}
.hd-backdrop .hd-orb-label{font-size:14px;letter-spacing:.22em;padding-left:.22em;white-space:nowrap}

/* the page sits on the sky */
.nebula-main{position:relative;isolation:isolate}
.nebula-main>:not(.hd-backdrop){position:relative;z-index:1}
.dark .nebula-main>div.bg-white{background-color:transparent!important}
/* opaque panes inside a page (the Create stage and gallery) become smoked glass */
.dark .nebula-main [class*="dark:bg-[#1e1e1e]"],.dark .nebula-main [class*=":bg-[#14141"]:not(.nebula-main>div){
  background-color:rgba(8,12,28,.5)!important;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}

/* model tiles: the deck's cards, standing still */
.dark .nebula-main .lu-tile{position:relative;border-radius:14px!important;
  border:1px solid hsl(190 90% 60% / .22)!important;
  background:
    linear-gradient(hsl(190 100% 64%),hsl(190 100% 64%)) left top/12px 2px no-repeat,
    linear-gradient(hsl(190 100% 64%),hsl(190 100% 64%)) left top/2px 12px no-repeat,
    linear-gradient(hsl(190 100% 64%),hsl(190 100% 64%)) right top/12px 2px no-repeat,
    linear-gradient(hsl(190 100% 64%),hsl(190 100% 64%)) right top/2px 12px no-repeat,
    linear-gradient(hsl(320 100% 66%),hsl(320 100% 66%)) left bottom/12px 2px no-repeat,
    linear-gradient(hsl(320 100% 66%),hsl(320 100% 66%)) left bottom/2px 12px no-repeat,
    linear-gradient(hsl(320 100% 66%),hsl(320 100% 66%)) right bottom/12px 2px no-repeat,
    linear-gradient(hsl(320 100% 66%),hsl(320 100% 66%)) right bottom/2px 12px no-repeat,
    radial-gradient(120% 140% at 50% 0%,hsl(190 90% 40% / .18),rgba(6,10,26,.72) 60%)!important;
  backdrop-filter:blur(10px) saturate(140%);-webkit-backdrop-filter:blur(10px) saturate(140%);
  box-shadow:0 8px 28px rgba(0,0,0,.4),0 0 22px hsl(190 100% 55% / .1)}
.dark .nebula-main .lu-tile:hover{border-color:hsl(190 100% 64% / .6)!important;box-shadow:0 8px 28px rgba(0,0,0,.4),0 0 30px hsl(190 100% 55% / .28)}
.dark .nebula-main .lu-tile--active{border-color:hsl(190 100% 64%)!important;box-shadow:0 0 0 1px hsl(190 100% 64%),0 0 34px hsl(190 100% 55% / .35)}
`
