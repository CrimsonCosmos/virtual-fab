// Virtual Fab — 2-D grid process engine for full-chip 3-D visualization.
//
// The interactive cross-section tool (engine.ts) runs a 1-D line of columns
// along a single cutline for real-time per-step scrubbing. This module runs
// the *same physics* (imported from physics.ts) over a full (x,y) grid of
// columns to produce one complete 3-D die — used only for the 3-D chip
// viewer, computed once on demand rather than kept in sync with every
// timeline step.

import {
  DopantType,
  Layer,
  Layout,
  Material,
  Recipe,
  SPECIES_TYPE,
  Species,
  Step,
} from "./types";
import {
  SI_CONSUMED_RATIO,
  SOLID_SOLUBILITY,
  STOPPING,
  blur1d,
  dealGrove,
  dtUm2,
  erfc,
  implantRange,
  predepDose,
} from "./physics";

const EPS_T = 1e-5;
const SQRT_2PI = Math.sqrt(2 * Math.PI);

interface GridDope {
  species: Species;
  type: DopantType;
  dose: Float64Array; // nx*ny, cm⁻²
  peak: Float64Array; // nx*ny, µm
  sigma: number;
}

export interface GridState {
  nx: number;
  ny: number;
  dx: number; // µm
  dy: number; // µm
  width: number;
  height: number;
  substrate: { type: DopantType; conc: number };
  siTop: Float64Array; // nx*ny
  stacks: Layer[][]; // nx*ny
  doping: GridDope[];
  qf: number;
}

const idx = (s: { nx: number }, ix: number, iy: number) => iy * s.nx + ix;

function createGrid(substrate: GridState["substrate"], layout: Layout, nx: number, ny: number, qf: number): GridState {
  const n = nx * ny;
  const stacks: Layer[][] = new Array(n);
  for (let i = 0; i < n; i++) stacks[i] = [];
  return {
    nx,
    ny,
    dx: layout.dieW / nx,
    dy: layout.dieH / ny,
    width: layout.dieW,
    height: layout.dieH,
    substrate: { ...substrate },
    siTop: new Float64Array(n),
    stacks,
    doping: [],
    qf,
  };
}

function cleanupStack(stack: Layer[]): void {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].t < EPS_T) stack.splice(i, 1);
  for (let i = stack.length - 2; i >= 0; i--) {
    if (stack[i].mat === stack[i + 1].mat) {
      stack[i].t += stack[i + 1].t;
      stack.splice(i + 1, 1);
    }
  }
}

function topLayer(stack: Layer[]): Layer | null {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].t >= EPS_T) return stack[i];
  return null;
}

export function surfaceHeightGrid(s: GridState, i: number): number {
  let h = -s.siTop[i];
  for (const l of s.stacks[i]) h += l.t;
  return h;
}

function coverThickness(stack: Layer[]): number {
  let t = 0;
  for (const l of stack) t += l.t * (STOPPING[l.mat] ?? 1);
  return t;
}

export function netDopingGrid(s: GridState, i: number, z: number): number {
  let net = s.substrate.type === "n" ? s.substrate.conc : -s.substrate.conc;
  for (const d of s.doping) {
    const dose = d.dose[i];
    if (dose <= 0) continue;
    const u = (z - d.peak[i]) / d.sigma;
    if (Math.abs(u) > 6) continue;
    const conc = (dose / (SQRT_2PI * d.sigma * 1e-4)) * Math.exp(-0.5 * u * u);
    net += d.type === "n" ? conc : -conc;
  }
  return net;
}

/** Separable 2-D Gaussian blur: 1-D blur along x for every row, then along y for every column. */
function blur2d(arr: Float64Array, nx: number, ny: number, sigmaXIdx: number, sigmaYIdx: number): void {
  if (sigmaXIdx > 0.01) {
    const row = new Float64Array(nx);
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) row[ix] = arr[iy * nx + ix];
      blur1d(row, sigmaXIdx);
      for (let ix = 0; ix < nx; ix++) arr[iy * nx + ix] = row[ix];
    }
  }
  if (sigmaYIdx > 0.01) {
    const col = new Float64Array(ny);
    for (let ix = 0; ix < nx; ix++) {
      for (let iy = 0; iy < ny; iy++) col[iy] = arr[iy * nx + ix];
      blur1d(col, sigmaYIdx);
      for (let iy = 0; iy < ny; iy++) arr[iy * nx + ix] = col[iy];
    }
  }
}

function maskAtPoint(layout: Layout, layerId: string, x: number, y: number, alignUm: number): boolean {
  const rects = layout.rects[layerId] ?? [];
  for (const r of rects) {
    const x0 = Math.min(r.x0, r.x1) + alignUm;
    const x1 = Math.max(r.x0, r.x1) + alignUm;
    const y0 = Math.min(r.y0, r.y1);
    const y1 = Math.max(r.y0, r.y1);
    if (x0 <= x && x <= x1 && y0 <= y && y <= y1) return true;
  }
  return false;
}

function applyThermal(s: GridState, tempC: number, minutes: number): void {
  if (tempC < 700 || minutes <= 0) return;
  for (const d of s.doping) {
    const dt = dtUm2(d.species, tempC, minutes);
    if (dt <= 0) continue;
    const newSigma = Math.sqrt(d.sigma * d.sigma + 2 * dt);
    const lat = 0.8 * Math.sqrt(2 * dt);
    blur2d(d.dose, s.nx, s.ny, lat / s.dx, lat / s.dy);
    d.sigma = newSigma;
  }
}

function burnResist(s: GridState): void {
  for (const stack of s.stacks) {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].mat === "resist") stack.splice(i, 1);
  }
}

// ---------------------------------------------------------------------------
// Step handlers (grid analogues of engine.ts, same physics functions)
// ---------------------------------------------------------------------------

function doOxidize(s: GridState, step: Extract<Step, { kind: "oxidize" }>): void {
  if (step.tempC >= 200) burnResist(s);
  const n = s.nx * s.ny;
  const mode = new Int8Array(n);
  const growth = new Float64Array(n);
  const polyGrowth = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const stack = s.stacks[i];
    let blocked = false;
    let onPoly = false;
    let oxSum = 0;
    for (let k = stack.length - 1; k >= 0; k--) {
      const l = stack[k];
      if (l.t < EPS_T) continue;
      if (l.mat === "oxide") {
        oxSum += l.t;
        continue;
      }
      if (l.mat === "poly") onPoly = true;
      else blocked = true;
      break;
    }
    if (blocked) mode[i] = -1;
    else if (onPoly) {
      mode[i] = 1;
      polyGrowth[i] = Math.max(0, dealGrove(step.ambient, step.tempC, step.minutes, oxSum) - oxSum);
    } else {
      mode[i] = 0;
      growth[i] = Math.max(0, dealGrove(step.ambient, step.tempC, step.minutes, oxSum) - oxSum);
    }
  }

  const hasEdge = mode.some((m) => m === -1) && mode.some((m) => m === 0);
  if (hasEdge) blur2d(growth, s.nx, s.ny, 0.35 / s.dx, 0.35 / s.dy);

  for (let i = 0; i < n; i++) {
    const stack = s.stacks[i];
    const dAtSi = growth[i];
    if (dAtSi > EPS_T && mode[i] !== 1) {
      s.siTop[i] += SI_CONSUMED_RATIO * dAtSi;
      const bottom = stack.find((l) => l.t >= EPS_T);
      if (bottom && bottom.mat === "oxide") bottom.t += dAtSi;
      else stack.unshift({ mat: "oxide", t: dAtSi });
    }
    if (polyGrowth[i] > EPS_T) {
      let pIdx = -1;
      for (let k = stack.length - 1; k >= 0; k--) if (stack[k].mat === "poly" && stack[k].t >= EPS_T) { pIdx = k; break; }
      if (pIdx >= 0) {
        const d = Math.min(polyGrowth[i], stack[pIdx].t / SI_CONSUMED_RATIO);
        stack[pIdx].t -= SI_CONSUMED_RATIO * d;
        const above = stack[pIdx + 1];
        if (above && above.mat === "oxide") above.t += d;
        else stack.splice(pIdx + 1, 0, { mat: "oxide", t: d });
      }
    }
    cleanupStack(stack);
  }
  applyThermal(s, step.tempC, step.minutes);
}

function doDeposit(s: GridState, step: Extract<Step, { kind: "deposit" }>): void {
  const t = step.nm / 1000;
  for (const stack of s.stacks) {
    const top = topLayer(stack);
    if (top && top.mat === step.mat) top.t += t;
    else stack.push({ mat: step.mat, t });
  }
}

function doSpinResist(s: GridState, step: Extract<Step, { kind: "spin-resist" }>): void {
  const tNom = step.nm / 1000;
  const n = s.nx * s.ny;
  const h = new Float64Array(n);
  for (let i = 0; i < n; i++) h[i] = surfaceHeightGrid(s, i);
  const target = h.slice();
  blur2d(target, s.nx, s.ny, 0.9 / s.dx, 0.9 / s.dy);
  for (let i = 0; i < n; i++) {
    const t = Math.max(target[i] + tNom - h[i], 0.2 * tNom);
    s.stacks[i].push({ mat: "resist", t });
  }
}

function doLitho(s: GridState, step: Extract<Step, { kind: "litho" }>, layout: Layout): void {
  const anyResist = s.stacks.some((st) => st.some((l) => l.mat === "resist" && l.t >= EPS_T));
  if (!anyResist) return;
  for (let iy = 0; iy < s.ny; iy++) {
    const y = (iy + 0.5) * s.dy;
    for (let ix = 0; ix < s.nx; ix++) {
      const x = (ix + 0.5) * s.dx;
      const chrome = maskAtPoint(layout, step.maskLayer, x, y, step.alignUm);
      const protectedHere = step.invert ? !chrome : chrome;
      if (protectedHere) continue;
      const stack = s.stacks[idx(s, ix, iy)];
      for (let k = stack.length - 1; k >= 0; k--) if (stack[k].mat === "resist") stack.splice(k, 1);
    }
  }
}

function doEtch(s: GridState, step: Extract<Step, { kind: "etch" }>): void {
  const d = step.mode === "timed" ? step.nm / 1000 : Infinity;
  const n = s.nx * s.ny;
  const exposed = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const stack = s.stacks[i];
    const top = topLayer(stack);
    if (step.target === "si") {
      if (!top) {
        exposed[i] = 1;
        if (step.mode === "timed") s.siTop[i] += d;
      }
      continue;
    }
    if (top && top.mat === step.target) {
      exposed[i] = 1;
      top.t -= Math.min(top.t, d);
    }
  }
  for (const stack of s.stacks) cleanupStack(stack);
}

function doStrip(s: GridState): void {
  for (const stack of s.stacks) {
    for (let k = stack.length - 1; k >= 0; k--) if (stack[k].mat === "resist") stack.splice(k, 1);
  }
}

function doImplant(s: GridState, step: Extract<Step, { kind: "implant" }>): void {
  const { rp, drp } = implantRange(step.species, step.keV);
  const n = s.nx * s.ny;
  const dose = new Float64Array(n);
  const peak = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const cover = coverThickness(s.stacks[i]);
    const frac = 0.5 * erfc((cover - rp) / (Math.SQRT2 * drp));
    peak[i] = s.siTop[i] + Math.max(rp - cover, 0.002);
    dose[i] = frac < 1e-6 ? 0 : step.dose * frac;
  }
  blur2d(dose, s.nx, s.ny, (0.6 * drp) / s.dx, (0.6 * drp) / s.dy);
  s.doping.push({ species: step.species, type: SPECIES_TYPE[step.species], dose, peak, sigma: drp });
}

function doPredep(s: GridState, step: Extract<Step, { kind: "predep" }>): void {
  applyThermal(s, step.tempC, step.minutes);
  const q = predepDose(step.species, step.tempC, step.minutes);
  const dtCm = dtUm2(step.species, step.tempC, step.minutes) * 1e-8;
  const sigma = Math.max(Math.sqrt(2 * dtCm) * 1e4, 0.005);
  const n = s.nx * s.ny;
  const dose = new Float64Array(n);
  const peak = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    peak[i] = s.siTop[i];
    if (coverThickness(s.stacks[i]) < 0.03) dose[i] = 2 * q;
  }
  blur2d(dose, s.nx, s.ny, (0.8 * sigma) / s.dx, (0.8 * sigma) / s.dy);
  s.doping.push({ species: step.species, type: SPECIES_TYPE[step.species], dose, peak, sigma });
}

function doAnneal(s: GridState, step: Extract<Step, { kind: "anneal" }>): void {
  if (step.tempC >= 200) burnResist(s);
  applyThermal(s, step.tempC, step.minutes);
}

function doCmp(s: GridState, step: Extract<Step, { kind: "cmp" }>): void {
  const n = s.nx * s.ny;
  let hMax = -Infinity;
  for (let i = 0; i < n; i++) hMax = Math.max(hMax, surfaceHeightGrid(s, i));
  const target = hMax - step.removeUm;
  for (let i = 0; i < n; i++) {
    let h = surfaceHeightGrid(s, i);
    const stack = s.stacks[i];
    while (h > target + EPS_T && stack.length) {
      const top = stack[stack.length - 1];
      const rem = Math.min(top.t, h - target);
      top.t -= rem;
      h -= rem;
      if (top.t < EPS_T) stack.pop();
    }
    if (h > target + EPS_T && !stack.length) s.siTop[i] += h - target;
  }
}

function doFormingGas(s: GridState): void {
  s.qf = Math.max(s.qf * 0.15, 3e10);
}

function applyStepGrid(s: GridState, step: Step, layout: Layout): void {
  switch (step.kind) {
    case "oxidize": doOxidize(s, step); break;
    case "deposit": doDeposit(s, step); break;
    case "spin-resist": doSpinResist(s, step); break;
    case "litho": doLitho(s, step, layout); break;
    case "etch": doEtch(s, step); break;
    case "strip-resist": doStrip(s); break;
    case "implant": doImplant(s, step); break;
    case "predep": doPredep(s, step); break;
    case "anneal": doAnneal(s, step); break;
    case "cmp": doCmp(s, step); break;
    case "forming-gas": doFormingGas(s); break;
  }
}

export const DEFAULT_GRID_NX = 128;
export const DEFAULT_GRID_NY = 86;

/**
 * Run `recipe` over a full (x,y) grid up to (and including) `uptoStepIndex`
 * enabled steps (default: all). Returns one final GridState — no per-step
 * snapshots, since this is orders of magnitude more expensive than the 1-D
 * cutline engine and is only computed on demand for the 3-D viewer.
 */
export function runRecipeGrid(
  recipe: Recipe,
  layout: Layout,
  uptoStepIndex?: number,
  nx = DEFAULT_GRID_NX,
  ny = DEFAULT_GRID_NY,
): GridState {
  const qf0 = 8e11;
  const s = createGrid(recipe.substrate, layout, nx, ny, qf0);
  const enabled = recipe.steps.filter((rs) => rs.enabled);
  const limit = uptoStepIndex === undefined ? enabled.length : Math.min(uptoStepIndex, enabled.length);
  for (let i = 0; i < limit; i++) applyStepGrid(s, enabled[i].step, layout);
  return s;
}
