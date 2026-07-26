/**
 * Frame-rate governor for pages embedded on THE STREET.
 *
 * THE STREET embeds every site page as a live same-origin iframe on a
 * building face. Same-site iframes all share one renderer main thread, so
 * every embedded page's rAF loop runs interleaved with the street's own
 * render loop - measured cost while crossing downtown: 38fps with 100-300ms
 * stalls vs a locked 60fps when no embeds are mounted. Most mounted embeds
 * are fog-invisible (FogExp2 contribution < 1 8-bit LSB beyond ~110 world
 * units), so their frames are unobservable by construction.
 *
 * The street posts `{type:"street-lod", fps}` into each embed iframe as the
 * visitor moves (60 near / 10 at the fog fringe / 0 beyond). Pages route
 * their animation loops through streetRaf() instead of requestAnimationFrame;
 * outside the street (top-level window) it passes straight through to native
 * rAF, so pages behave identically when visited directly.
 *
 * At fps 0 callbacks are parked, not dropped - the browser keeps compositing
 * the iframe's last painted frame (a free impostor), and the loop resumes
 * seamlessly on the next tier message. Throttled/parked ids are negative so
 * they can never collide with native rAF ids; cancelStreetRaf handles both.
 */

const READY_MESSAGE = "street-lod-ready";
const LOD_MESSAGE = "street-lod";

// Conservative default until the street's first tier message arrives: a
// fresh iframe hydrates and paints its first frame regardless (that work
// isn't rAF-gated), but its loop never free-runs at 60 just because a
// message raced past it.
let targetFps = 10;

let embedded: boolean | null = null;
let initialized = false;
let lastFireT = 0;
let nextParkedId = -1;
let timer: ReturnType<typeof setTimeout> | null = null;
const pending = new Map<number, FrameRequestCallback>();

function isStreetEmbed(): boolean {
  if (embedded === null) {
    embedded = typeof window !== "undefined" && window.self !== window.top;
  }
  return embedded;
}

function flush() {
  requestAnimationFrame((t) => {
    lastFireT = t;
    const cbs = [...pending.values()];
    pending.clear();
    for (const cb of cbs) cb(t);
  });
}

function ensureTimer() {
  if (timer || pending.size === 0 || targetFps <= 0) return;
  const wait = Math.max(0, lastFireT + 1000 / targetFps - performance.now());
  timer = setTimeout(() => {
    timer = null;
    flush();
  }, wait);
}

function init() {
  if (initialized) return;
  initialized = true;
  // Debug readout: lets the street's parent frame (same-origin) and manual
  // devtools inspection confirm what tier a given embed is actually running.
  (window as unknown as { __streetLodFps?: number }).__streetLodFps = targetFps;
  window.addEventListener("message", (e: MessageEvent) => {
    if (e.origin !== window.location.origin) return;
    const d = e.data;
    if (!d || d.type !== LOD_MESSAGE || typeof d.fps !== "number") return;
    const prev = targetFps;
    targetFps = d.fps;
    (window as unknown as { __streetLodFps?: number }).__streetLodFps = targetFps;
    if (targetFps > 0 && prev <= 0) ensureTimer();
  });
  // Handshake: tell the parent this page understands the protocol, so it
  // re-sends the current tier (the parent's initial send on iframe `load`
  // can race module evaluation).
  try {
    window.parent.postMessage({ type: READY_MESSAGE }, window.location.origin);
  } catch {
    // Cross-origin parent: not the street; stay a passthrough.
  }
}

if (typeof window !== "undefined" && isStreetEmbed()) init();

/**
 * Drop-in replacement for requestAnimationFrame in continuous render loops.
 * Native (positive) id outside the street or at full rate; negative id when
 * throttled or parked. Pair with cancelStreetRaf, not cancelAnimationFrame.
 */
export function streetRaf(cb: FrameRequestCallback): number {
  if (!isStreetEmbed() || targetFps >= 60) return requestAnimationFrame(cb);
  const id = nextParkedId--;
  pending.set(id, cb);
  ensureTimer(); // no-op while parked at fps 0
  return id;
}

export function cancelStreetRaf(id: number): void {
  if (id > 0) cancelAnimationFrame(id);
  else pending.delete(id);
}
