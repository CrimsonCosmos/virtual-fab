// Virtual Fab — process simulation engine
//
// The wafer is discretized into vertical columns along the cross-section cutline
// (1.5-D process simulation: full geometry in x and z, masks sampled from the 2-D
// layout at the cutline). Every step handler takes a cloned state, mutates it,
// and returns report lines for the fab traveler log.

import {
  Layer,
  Layout,
  Material,
  Recipe,
  RecipeStep,
  Snapshot,
  SPECIES_TYPE,
  Species,
  Step,
  StepResult,
  WaferState,
  uid,
} from "./types";
import {
  SI_CONSUMED_RATIO,
  SOLID_SOLUBILITY,
  STOPPING,
  blur1d,
  dealGrove,
  dtUm2,
  erfc,
  fmtLen,
  fmtSci,
  implantRange,
  predepDose,
} from "./physics";

export const DEFAULT_COLS = 480;
export const DEFAULT_WIDTH = 48; // µm

const EPS_T = 1e-5; // µm — layers thinner than this are considered gone
const FURNACE_RESIST_LIMIT = 200; // °C

// ---------------------------------------------------------------------------
// State creation / cloning
// ---------------------------------------------------------------------------

export function createWafer(
  substrate: WaferState["substrate"],
  cols = DEFAULT_COLS,
  width = DEFAULT_WIDTH,
  qf = 1.5e11,
): WaferState {
  const stacks: Layer[][] = [];
  for (let i = 0; i < cols; i++) stacks.push([]);
  return {
    cols,
    dx: width / cols,
    width,
    substrate: { ...substrate },
    siTop: new Float64Array(cols),
    stacks,
    doping: [],
    qf,
    thermalDt: { B: 0, P: 0, As: 0 },
  };
}

export function cloneState(s: WaferState): WaferState {
  return {
    cols: s.cols,
    dx: s.dx,
    width: s.width,
    substrate: { ...s.substrate },
    siTop: s.siTop.slice(),
    stacks: s.stacks.map((st) => st.map((l) => ({ ...l }))),
    doping: s.doping.map((d) => ({
      ...d,
      dose: d.dose.slice(),
      peak: d.peak.slice(),
    })),
    qf: s.qf,
    thermalDt: { ...s.thermalDt },
  };
}

// ---------------------------------------------------------------------------
// Stack helpers
// ---------------------------------------------------------------------------

function cleanupStack(stack: Layer[]): void {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].t < EPS_T) stack.splice(i, 1);
  }
  for (let i = stack.length - 2; i >= 0; i--) {
    if (stack[i].mat === stack[i + 1].mat) {
      stack[i].t += stack[i + 1].t;
      stack.splice(i + 1, 1);
    }
  }
}

function topLayer(stack: Layer[]): Layer | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].t >= EPS_T) return stack[i];
  }
  return null;
}

/** Height of the top surface above the original wafer plane (µm, up-positive). */
export function surfaceHeight(s: WaferState, c: number): number {
  let h = -s.siTop[c];
  for (const l of s.stacks[c]) h += l.t;
  return h;
}

function totalThickness(stack: Layer[], mat: Material): number {
  let t = 0;
  for (const l of stack) if (l.mat === mat) t += l.t;
  return t;
}

/** Effective stopping thickness of everything above the silicon, Si-equivalent µm. */
function coverThickness(stack: Layer[]): number {
  let t = 0;
  for (const l of stack) t += l.t * (STOPPING[l.mat] ?? 1);
  return t;
}

// ---------------------------------------------------------------------------
// Mask sampling — which columns are covered by chrome at the cutline
// ---------------------------------------------------------------------------

export function maskAtCutline(
  layout: Layout,
  layerId: string,
  alignUm: number,
  state: { cols: number; dx: number },
): boolean[] {
  const rects = layout.rects[layerId] ?? [];
  const covered = new Array<boolean>(state.cols).fill(false);
  for (let c = 0; c < state.cols; c++) {
    const x = (c + 0.5) * state.dx;
    for (const r of rects) {
      const x0 = Math.min(r.x0, r.x1) + alignUm;
      const x1 = Math.max(r.x0, r.x1) + alignUm;
      const y0 = Math.min(r.y0, r.y1);
      const y1 = Math.max(r.y0, r.y1);
      if (y0 <= layout.cutY && layout.cutY <= y1 && x0 <= x && x <= x1) {
        covered[c] = true;
        break;
      }
    }
  }
  return covered;
}

// ---------------------------------------------------------------------------
// Doping queries
// ---------------------------------------------------------------------------

const SQRT_2PI = Math.sqrt(2 * Math.PI);

/** Net doping (cm⁻³) at column c, absolute depth z (µm). Positive = n-type. */
export function netDoping(s: WaferState, c: number, z: number): number {
  let net = s.substrate.type === "n" ? s.substrate.conc : -s.substrate.conc;
  for (const d of s.doping) {
    const dose = d.dose[c];
    if (dose <= 0) continue;
    const u = (z - d.peak[c]) / d.sigma;
    if (Math.abs(u) > 6) continue;
    const conc = (dose / (SQRT_2PI * d.sigma * 1e-4)) * Math.exp(-0.5 * u * u);
    net += d.type === "n" ? conc : -conc;
  }
  return net;
}

/** First metallurgical junction depth below the Si surface at column c, or null. */
export function junctionDepth(s: WaferState, c: number): number | null {
  const z0 = s.siTop[c];
  let prev = netDoping(s, c, z0 + 0.001);
  const dz = 0.005;
  for (let z = z0 + dz; z < z0 + 6; z += dz) {
    const n = netDoping(s, c, z);
    if ((prev > 0 && n < 0) || (prev < 0 && n > 0)) {
      return z - z0 - dz / 2;
    }
    prev = n;
  }
  return null;
}

/** Type at the silicon surface (just below siTop). */
export function surfaceType(s: WaferState, c: number, depth = 0.03): "n" | "p" {
  return netDoping(s, c, s.siTop[c] + depth) >= 0 ? "n" : "p";
}

// ---------------------------------------------------------------------------
// Thermal budget — every furnace step diffuses every existing dopant
// ---------------------------------------------------------------------------

function applyThermal(s: WaferState, tempC: number, minutes: number, report: string[]): void {
  if (tempC < 700 || minutes <= 0) return;
  const parts: string[] = [];
  for (const d of s.doping) {
    const dt = dtUm2(d.species, tempC, minutes); // µm²
    if (dt <= 0) continue;
    const newSigma = Math.sqrt(d.sigma * d.sigma + 2 * dt);
    // lateral diffusion ≈ 0.8 × vertical
    const latSigmaIdx = (0.8 * Math.sqrt(2 * dt)) / (s.width / s.cols);
    blur1d(d.dose, latSigmaIdx);
    d.sigma = newSigma;
  }
  for (const sp of ["B", "P", "As"] as Species[]) {
    const dt = dtUm2(sp, tempC, minutes);
    s.thermalDt[sp] += dt;
    if (s.doping.some((d) => d.species === sp && d.dose.some((v) => v > 0))) {
      parts.push(`${sp}: √(2Dt)=${fmtLen(Math.sqrt(2 * dt))}`);
    }
  }
  if (parts.length) report.push(`thermal budget — ${parts.join(", ")}`);
}

function burnResistIfFurnace(s: WaferState, tempC: number, report: string[]): void {
  if (tempC < FURNACE_RESIST_LIMIT) return;
  let had = false;
  for (const stack of s.stacks) {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].mat === "resist") {
        stack.splice(i, 1);
        had = true;
      }
    }
  }
  if (had) report.push("⚠ photoresist cannot survive the furnace — ashed automatically");
}

// ---------------------------------------------------------------------------
// Step handlers
// ---------------------------------------------------------------------------

function doOxidize(s: WaferState, step: Extract<Step, { kind: "oxidize" }>, report: string[]): void {
  burnResistIfFurnace(s, step.tempC, report);

  // classification per column: -1 blocked, 0 grow at Si interface, 1 grow on poly
  const mode = new Int8Array(s.cols);
  const growth = new Float64Array(s.cols); // at-Si growth Δ per column
  const polyGrowth = new Float64Array(s.cols);
  const oxideAbove = new Float64Array(s.cols);

  for (let c = 0; c < s.cols; c++) {
    const stack = s.stacks[c];
    let blocked = false;
    let onPoly = false;
    let oxSum = 0;
    for (let i = stack.length - 1; i >= 0; i--) {
      const l = stack[i];
      if (l.t < EPS_T) continue;
      if (l.mat === "oxide") {
        oxSum += l.t;
        continue;
      }
      if (l.mat === "poly") {
        onPoly = true;
      } else {
        blocked = true; // nitride / metal / resist mask oxidation
      }
      break;
    }
    if (blocked) {
      mode[c] = -1;
    } else if (onPoly) {
      mode[c] = 1;
      const xf = dealGrove(step.ambient, step.tempC, step.minutes, oxSum);
      polyGrowth[c] = Math.max(0, xf - oxSum);
    } else {
      mode[c] = 0;
      oxideAbove[c] = oxSum;
      const xf = dealGrove(step.ambient, step.tempC, step.minutes, oxSum);
      growth[c] = Math.max(0, xf - oxSum);
    }
  }

  // Bird's beak: oxidant diffuses laterally under the nitride edge. Smooth the
  // at-Si growth profile so masked columns near an opening grow a tapered wedge.
  const hasMaskEdge = Array.from(mode).some((m) => m === -1) && Array.from(mode).some((m) => m === 0);
  if (hasMaskEdge) {
    const sigmaIdx = 0.35 / s.dx;
    blur1d(growth, sigmaIdx);
  }

  let maxGrown = 0;
  let maxGrownCol = -1;
  for (let c = 0; c < s.cols; c++) {
    const stack = s.stacks[c];
    const dAtSi = growth[c];
    if (dAtSi > EPS_T && mode[c] !== 1) {
      s.siTop[c] += SI_CONSUMED_RATIO * dAtSi;
      // thicken the bottom-most oxide, or insert one at the bottom
      const bottom = stack.find((l) => l.t >= EPS_T);
      if (bottom && bottom.mat === "oxide") {
        bottom.t += dAtSi;
      } else {
        stack.unshift({ mat: "oxide", t: dAtSi });
      }
    }
    if (polyGrowth[c] > EPS_T) {
      // consume poly, grow oxide above it
      let polyIdx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].mat === "poly" && stack[i].t >= EPS_T) {
          polyIdx = i;
          break;
        }
      }
      if (polyIdx >= 0) {
        const d = Math.min(polyGrowth[c], stack[polyIdx].t / SI_CONSUMED_RATIO);
        stack[polyIdx].t -= SI_CONSUMED_RATIO * d;
        const above = stack[polyIdx + 1];
        if (above && above.mat === "oxide") above.t += d;
        else stack.splice(polyIdx + 1, 0, { mat: "oxide", t: d });
      }
    }
    cleanupStack(stack);
    if (mode[c] === 0 && dAtSi > maxGrown) {
      maxGrown = dAtSi;
      maxGrownCol = c;
    }
  }

  const anyGrow = maxGrown > 0;
  if (anyGrow) {
    const from = maxGrownCol >= 0 ? oxideAbove[maxGrownCol] : 0;
    report.push(
      `${step.ambient === "wet" ? "Wet (H₂O)" : "Dry (O₂)"} oxidation ${step.tempC} °C, ${step.minutes} min → grew ${fmtLen(maxGrown)}${
        from > 0 ? ` (on existing ${fmtLen(from)})` : ""
      }, consumed ${fmtLen(SI_CONSUMED_RATIO * maxGrown)} of Si (Deal–Grove)`,
    );
    if (hasMaskEdge) report.push("bird's beak formed at mask edges (lateral O₂ diffusion under nitride)");
  } else {
    report.push(`oxidation ran but the whole surface is masked — no growth`);
  }
  applyThermal(s, step.tempC, step.minutes, report);
}

function doDeposit(s: WaferState, step: Extract<Step, { kind: "deposit" }>, report: string[]): void {
  const t = step.nm / 1000;
  for (let c = 0; c < s.cols; c++) {
    const stack = s.stacks[c];
    const top = topLayer(stack);
    if (top && top.mat === step.mat) top.t += t;
    else stack.push({ mat: step.mat, t });
  }
  report.push(`${step.method} ${matName(step.mat)}, ${step.nm} nm (conformal)`);
}

function doSpinResist(s: WaferState, step: Extract<Step, { kind: "spin-resist" }>, report: string[]): void {
  const tNom = step.nm / 1000;
  const h = new Float64Array(s.cols);
  for (let c = 0; c < s.cols; c++) h[c] = surfaceHeight(s, c);
  // resist planarizes: target surface = smoothed topography + nominal thickness
  const target = h.slice();
  blur1d(target, 0.9 / s.dx);
  for (let c = 0; c < s.cols; c++) {
    const t = Math.max(target[c] + tNom - h[c], 0.2 * tNom);
    s.stacks[c].push({ mat: "resist", t });
  }
  report.push(`spin-coat photoresist, ${step.nm} nm nominal (planarizing)`);
}

function doLitho(
  s: WaferState,
  step: Extract<Step, { kind: "litho" }>,
  layout: Layout,
  report: string[],
): void {
  const anyResist = s.stacks.some((st) => st.some((l) => l.mat === "resist" && l.t >= EPS_T));
  if (!anyResist) {
    report.push("⚠ no photoresist on the wafer — expose/develop skipped");
    return;
  }
  const chrome = maskAtCutline(layout, step.maskLayer, step.alignUm, s);
  let kept = 0;
  for (let c = 0; c < s.cols; c++) {
    const protectedHere = step.invert ? !chrome[c] : chrome[c];
    if (protectedHere) {
      kept++;
      continue;
    }
    const stack = s.stacks[c];
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].mat === "resist") stack.splice(i, 1);
    }
  }
  const featureCols = chrome.filter(Boolean).length;
  report.push(
    `expose mask “${step.maskLayer}”${step.invert ? " (image reversed)" : ""}${
      step.alignUm !== 0 ? `, misaligned ${step.alignUm > 0 ? "+" : ""}${step.alignUm.toFixed(2)} µm` : ""
    } → develop (positive tone). ${featureCols === 0 ? "⚠ mask has no features at the cutline. " : ""}resist remains on ${kept}/${s.cols} columns`,
  );
}

function doEtch(s: WaferState, step: Extract<Step, { kind: "etch" }>, report: string[]): void {
  const d = step.mode === "timed" ? step.nm / 1000 : Infinity;
  const removedDepth = new Float64Array(s.cols); // actual vertical removal on exposed columns
  const exposed = new Array<boolean>(s.cols).fill(false);

  for (let c = 0; c < s.cols; c++) {
    const stack = s.stacks[c];
    const top = topLayer(stack);
    if (step.target === "si") {
      if (!top) {
        exposed[c] = true;
        const rem = step.mode === "timed" ? d : 0;
        s.siTop[c] += rem;
        removedDepth[c] = rem;
      }
      continue;
    }
    if (top && top.mat === step.target) {
      exposed[c] = true;
      const rem = Math.min(top.t, d);
      top.t -= rem;
      removedDepth[c] = step.mode === "all" ? rem : d;
    }
  }

  // Lateral undercut for the isotropic component: the etchant creeps under the
  // mask and attacks the same layer from the side.
  const aniso = Math.min(1, Math.max(0, step.aniso));
  if (aniso < 0.999 && step.target !== "si") {
    // distance (in columns) from each covered column to the nearest exposed one
    const dist = new Float64Array(s.cols).fill(Infinity);
    const refDepth = new Float64Array(s.cols);
    for (let c = 0; c < s.cols; c++) {
      if (exposed[c]) {
        dist[c] = 0;
        refDepth[c] = removedDepth[c];
      }
    }
    for (let c = 1; c < s.cols; c++) {
      if (dist[c - 1] + 1 < dist[c]) {
        dist[c] = dist[c - 1] + 1;
        refDepth[c] = refDepth[c - 1];
      }
    }
    for (let c = s.cols - 2; c >= 0; c--) {
      if (dist[c + 1] + 1 < dist[c]) {
        dist[c] = dist[c + 1] + 1;
        refDepth[c] = refDepth[c + 1];
      }
    }
    let maxU = 0;
    for (let c = 0; c < s.cols; c++) {
      if (exposed[c] || !isFinite(dist[c])) continue;
      const u = (1 - aniso) * refDepth[c]; // µm of lateral attack
      const lateral = dist[c] * s.dx;
      if (lateral >= u + s.dx) continue;
      const frac = Math.min(1, Math.max(0, (u + s.dx - lateral) / (2 * s.dx) + 0.0));
      // find the topmost target layer under at most a resist/mask layer
      const stack = s.stacks[c];
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].t < EPS_T) continue;
        if (stack[i].mat === step.target) {
          const rem = Math.min(stack[i].t, refDepth[c] * frac);
          stack[i].t -= rem;
          maxU = Math.max(maxU, u);
          break;
        }
        // allow undercutting beneath one masking layer; anything else stops it
        if (stack[i].mat !== "resist") break;
      }
    }
    if (maxU > 0.02) report.push(`isotropic component undercut the mask by ≈${fmtLen(maxU)}`);
  }

  for (const stack of s.stacks) cleanupStack(stack);

  const nExp = exposed.filter(Boolean).length;
  const what = step.target === "si" ? "silicon" : matName(step.target);
  const how = aniso >= 0.85 ? "RIE" : aniso <= 0.2 ? "wet etch" : "plasma etch";
  if (nExp === 0) {
    report.push(`⚠ ${how} ${what}: nothing exposed — no etch`);
  } else {
    report.push(
      `${how} ${what} (${step.mode === "all" ? "to endpoint" : fmtLen(d)}), anisotropy ${aniso.toFixed(2)} — ${nExp}/${s.cols} columns opened`,
    );
  }
}

function doStrip(s: WaferState, report: string[]): void {
  let n = 0;
  for (const stack of s.stacks) {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].mat === "resist") {
        stack.splice(i, 1);
        n++;
      }
    }
  }
  report.push(n ? "O₂ plasma ash — photoresist stripped" : "strip: no resist present");
}

function doImplant(s: WaferState, step: Extract<Step, { kind: "implant" }>, report: string[]): void {
  const { rp, drp } = implantRange(step.species, step.keV);
  const dose = new Float64Array(s.cols);
  const peak = new Float64Array(s.cols);
  let blockedCols = 0;
  let openCols = 0;
  for (let c = 0; c < s.cols; c++) {
    const cover = coverThickness(s.stacks[c]);
    const frac = 0.5 * erfc((cover - rp) / (Math.SQRT2 * drp));
    peak[c] = s.siTop[c] + Math.max(rp - cover, 0.002);
    if (frac < 1e-6) {
      blockedCols++;
      dose[c] = 0;
    } else {
      openCols++;
      dose[c] = step.dose * frac;
    }
  }
  // as-implanted lateral straggle
  blur1d(dose, (0.6 * drp) / s.dx);
  const contrib = {
    id: uid("d"),
    label: `${step.species}⁺ ${step.keV} keV`,
    species: step.species,
    type: SPECIES_TYPE[step.species],
    dose,
    peak,
    sigma: drp,
  };
  s.doping.push(contrib);
  report.push(
    `${step.species}⁺ implant ${step.keV} keV, ${fmtSci(step.dose)} cm⁻² → Rp=${fmtLen(rp)}, ΔRp=${fmtLen(drp)}; ${openCols} columns implanted, ${blockedCols} masked`,
  );
}

function doPredep(s: WaferState, step: Extract<Step, { kind: "predep" }>, report: string[]): void {
  burnResistIfFurnace(s, step.tempC, report);
  applyThermal(s, step.tempC, step.minutes, report); // diffuse what's already there
  const q = predepDose(step.species, step.tempC, step.minutes);
  const dtCm = (dtUm2(step.species, step.tempC, step.minutes)) * 1e-8; // cm²
  const sigma = Math.sqrt(2 * dtCm) * 1e4; // µm
  const dose = new Float64Array(s.cols);
  const peak = new Float64Array(s.cols);
  let open = 0;
  for (let c = 0; c < s.cols; c++) {
    const cover = coverThickness(s.stacks[c]);
    peak[c] = s.siTop[c];
    if (cover < 0.03) {
      dose[c] = 2 * q; // half-Gaussian in silicon integrates to q
      open++;
    }
  }
  blur1d(dose, (0.8 * sigma) / s.dx);
  s.doping.push({
    id: uid("d"),
    label: `${step.species} predep`,
    species: step.species,
    type: SPECIES_TYPE[step.species],
    dose,
    peak,
    sigma: Math.max(sigma, 0.005),
  });
  report.push(
    `${step.species} predeposition ${step.tempC} °C, ${step.minutes} min (solid-solubility source ${fmtSci(
      SOLID_SOLUBILITY[step.species],
    )} cm⁻³) → Q=${fmtSci(q)} cm⁻² into ${open}/${s.cols} open columns`,
  );
}

function doAnneal(s: WaferState, step: Extract<Step, { kind: "anneal" }>, report: string[]): void {
  burnResistIfFurnace(s, step.tempC, report);
  report.push(`inert anneal / drive-in ${step.tempC} °C, ${step.minutes} min`);
  applyThermal(s, step.tempC, step.minutes, report);
}

function doCmp(s: WaferState, step: Extract<Step, { kind: "cmp" }>, report: string[]): void {
  let hMax = -Infinity;
  for (let c = 0; c < s.cols; c++) hMax = Math.max(hMax, surfaceHeight(s, c));
  const target = hMax - step.removeUm;
  for (let c = 0; c < s.cols; c++) {
    let h = surfaceHeight(s, c);
    const stack = s.stacks[c];
    while (h > target + EPS_T && stack.length) {
      const top = stack[stack.length - 1];
      const rem = Math.min(top.t, h - target);
      top.t -= rem;
      h -= rem;
      if (top.t < EPS_T) stack.pop();
    }
    if (h > target + EPS_T && !stack.length) {
      // polishing into bare silicon
      s.siTop[c] += h - target;
    }
  }
  report.push(`CMP — removed ${fmtLen(step.removeUm)} from the high point, surface planarized`);
}

function doFormingGas(s: WaferState, report: string[]): void {
  const before = s.qf;
  s.qf = Math.max(before * 0.15, 3e10);
  report.push(
    `forming-gas anneal 425 °C (H₂/N₂) — interface states passivated, Qf ${fmtSci(before)} → ${fmtSci(s.qf)} cm⁻²`,
  );
}

// ---------------------------------------------------------------------------
// Dispatch + recipe runner
// ---------------------------------------------------------------------------

function matName(mat: Material): string {
  switch (mat) {
    case "oxide": return "SiO₂";
    case "nitride": return "Si₃N₄";
    case "poly": return "polysilicon";
    case "resist": return "photoresist";
    case "metal": return "aluminum";
    case "si": return "silicon";
  }
}

export function applyStep(state: WaferState, step: Step, layout: Layout): StepResult {
  const s = cloneState(state);
  const report: string[] = [];
  switch (step.kind) {
    case "oxidize": doOxidize(s, step, report); break;
    case "deposit": doDeposit(s, step, report); break;
    case "spin-resist": doSpinResist(s, step, report); break;
    case "litho": doLitho(s, step, layout, report); break;
    case "etch": doEtch(s, step, report); break;
    case "strip-resist": doStrip(s, report); break;
    case "implant": doImplant(s, step, report); break;
    case "predep": doPredep(s, step, report); break;
    case "anneal": doAnneal(s, step, report); break;
    case "cmp": doCmp(s, step, report); break;
    case "forming-gas": doFormingGas(s, report); break;
  }
  return { state: s, report };
}

export function stepLabel(step: Step): string {
  switch (step.kind) {
    case "oxidize": return `${step.ambient === "wet" ? "Wet" : "Dry"} oxidation ${step.tempC}°C ${step.minutes}′`;
    case "deposit": return `${step.method} ${matName(step.mat)} ${step.nm}nm`;
    case "spin-resist": return `Spin resist ${step.nm}nm`;
    case "litho": return `Litho: “${step.maskLayer}”${step.invert ? " (rev)" : ""}`;
    case "etch": return `Etch ${matName(step.target)} ${step.mode === "all" ? "(endpoint)" : `${step.nm}nm`}`;
    case "strip-resist": return "Strip resist";
    case "implant": return `Implant ${step.species}⁺ ${step.keV}keV ${fmtSci(step.dose, 0)}`;
    case "predep": return `${step.species} predep ${step.tempC}°C ${step.minutes}′`;
    case "anneal": return `Anneal ${step.tempC}°C ${step.minutes}′`;
    case "cmp": return `CMP ${step.removeUm}µm`;
    case "forming-gas": return "Forming gas 425°C";
  }
}

export function runRecipe(recipe: Recipe, layout: Layout, cols = DEFAULT_COLS, width = DEFAULT_WIDTH): Snapshot[] {
  const qf0 = 8e11; // as-grown interface charge; forming gas cleans it up
  let state = createWafer(recipe.substrate, cols, width, qf0);
  const snapshots: Snapshot[] = [
    {
      state,
      report: [
        `start: ${recipe.substrate.type}-type substrate, ${fmtSci(recipe.substrate.conc)} cm⁻³ (${
          recipe.substrate.type === "p" ? "boron" : "phosphorus"
        } background)`,
      ],
      stepId: "start",
      label: "Bare wafer",
    },
  ];
  for (const rs of recipe.steps) {
    if (!rs.enabled) continue;
    const { state: next, report } = applyStep(state, rs.step, layout);
    state = next;
    snapshots.push({ state, report, stepId: rs.id, label: stepLabel(rs.step) });
  }
  return snapshots;
}
