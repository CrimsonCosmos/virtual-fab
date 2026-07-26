// Virtual Fab — device extraction
//
// After the last process step, scan the wafer cross-section for electrically
// meaningful structures: MOS transistors (conductor over thin oxide over Si with
// opposite-type source/drain), MOS capacitors, and doped sheet regions. Device
// parameters are derived from what the process actually produced — oxide grown,
// dose that made it through, lateral diffusion under the gate — not from the
// drawn layout.

import { Layout, WaferState } from "./types";
import {
  MosDerived,
  MosParams,
  Q,
  bulkMobility,
  mosDerive,
  mosId,
} from "./physics";
import { junctionDepth, netDoping } from "./engine";

const EPS_T = 1e-5;

export interface MosfetDevice {
  kind: "mosfet";
  polarity: "n" | "p";
  c0: number;
  c1: number;
  gateMat: "poly" | "metal";
  toxUm: number;
  lDrawn: number;
  lEff: number;
  wUm: number;
  bodyDoping: number;
  sdXj: number | null;
  params: MosParams;
  derived: MosDerived;
  vdd: number;
  punchThrough: boolean;
  sdContacted: boolean;
}

export interface MosCapDevice {
  kind: "moscap";
  c0: number;
  c1: number;
  gateMat: "poly" | "metal";
  toxUm: number;
  capFfPerUm2: number;
  wUm: number;
  totalFf: number;
  vfb: number;
}

export interface SheetRegion {
  kind: "sheet";
  c0: number;
  c1: number;
  type: "n" | "p";
  rs: number; // Ω/□
  xj: number | null;
  peak: number; // cm⁻³ surface/peak concentration
}

export type ExtractedDevice = MosfetDevice | MosCapDevice | SheetRegion;

export interface DeviceReport {
  devices: ExtractedDevice[];
  notes: string[];
}

// ---------------------------------------------------------------------------

interface GateProbe {
  isGate: boolean;
  tox: number;
  mat: "poly" | "metal";
}

/** Does column c look like a gate stack: Si → (thin oxide) → conductor? */
function probeGate(s: WaferState, c: number, maxTox: number): GateProbe {
  const stack = s.stacks[c];
  let tox = 0;
  for (const l of stack) {
    if (l.t < EPS_T) continue;
    if (l.mat === "oxide") {
      tox += l.t;
      continue;
    }
    if ((l.mat === "poly" || l.mat === "metal") && l.t > 0.03 && tox > 0.002 && tox <= maxTox) {
      return { isGate: true, tox, mat: l.mat };
    }
    break;
  }
  return { isGate: false, tox: 0, mat: "poly" };
}

/** Column where metal sits directly on silicon (an ohmic contact, optimistically). */
function isContact(s: WaferState, c: number): boolean {
  for (const l of s.stacks[c]) {
    if (l.t < EPS_T) continue;
    return l.mat === "metal";
  }
  return false;
}

function typeAt(s: WaferState, c: number, depth: number): "n" | "p" {
  return netDoping(s, c, s.siTop[c] + depth) >= 0 ? "n" : "p";
}

function concAt(s: WaferState, c: number, depth: number): number {
  return netDoping(s, c, s.siTop[c] + depth);
}

/** Channel width from the layout: y-span of the gate-defining rect at the cutline. */
function widthFromLayout(layout: Layout, xCenter: number): number {
  const candidates = ["poly", "gate", "metal"];
  let w: number | null = null;
  for (const layerId of candidates) {
    for (const r of layout.rects[layerId] ?? []) {
      const x0 = Math.min(r.x0, r.x1);
      const x1 = Math.max(r.x0, r.x1);
      const y0 = Math.min(r.y0, r.y1);
      const y1 = Math.max(r.y0, r.y1);
      if (x0 <= xCenter && xCenter <= x1 && y0 <= layout.cutY && layout.cutY <= y1) {
        const span = y1 - y0;
        w = w === null ? span : Math.min(w, span);
      }
    }
  }
  // clip by the active region if one covers the gate
  for (const r of layout.rects["active"] ?? []) {
    const x0 = Math.min(r.x0, r.x1);
    const x1 = Math.max(r.x0, r.x1);
    if (x0 <= xCenter && xCenter <= x1) {
      const span = Math.abs(r.y1 - r.y0);
      w = w === null ? span : Math.min(w, span);
    }
  }
  return w ?? 10;
}

// ---------------------------------------------------------------------------

export function extractDevices(s: WaferState, layout: Layout): DeviceReport {
  const notes: string[] = [];
  const devices: ExtractedDevice[] = [];
  const maxGateTox = 0.25;

  // --- find candidate gate runs ---
  const probes: GateProbe[] = [];
  for (let c = 0; c < s.cols; c++) probes.push(probeGate(s, c, maxGateTox));

  const gateCols = new Array<boolean>(s.cols).fill(false);
  const runs: Array<{ c0: number; c1: number }> = [];
  let runStart = -1;
  for (let c = 0; c <= s.cols; c++) {
    const g = c < s.cols && probes[c].isGate;
    if (g && runStart < 0) runStart = c;
    if (!g && runStart >= 0) {
      if ((c - runStart) * s.dx >= 0.4) runs.push({ c0: runStart, c1: c - 1 });
      runStart = -1;
    }
  }

  for (const run of runs) {
    const cc = Math.floor((run.c0 + run.c1) / 2);
    const probe = probes[cc];
    const lDrawn = (run.c1 - run.c0 + 1) * s.dx;

    // body: shallowest depth under the gate center that still has "body" sign
    // (i.e. not the S/D lateral tail)
    const surfType = typeAt(s, cc, 0.05);

    // source/drain: surface type just outside the gate edges
    const margin = Math.max(2, Math.round(0.3 / s.dx));
    const cL = Math.max(0, run.c0 - margin);
    const cR = Math.min(s.cols - 1, run.c1 + margin);
    const tL = typeAt(s, cL, 0.05);
    const tR = typeAt(s, cR, 0.05);

    const sdType = tL === tR ? tL : null;
    let bodyDoping = 0;
    let bodyType: "n" | "p" | null = null;
    for (const depth of [0.12, 0.25, 0.45, 0.8]) {
      const n = concAt(s, cc, depth);
      const t = n >= 0 ? "n" : "p";
      if (sdType === null || t !== sdType) {
        bodyType = t;
        bodyDoping = Math.abs(n);
        break;
      }
    }

    const isMosfet = sdType !== null && bodyType !== null && sdType !== bodyType;

    if (!isMosfet) {
      // MOS capacitor: conductor over oxide with no junction-isolated S/D
      const w = widthFromLayout(layout, (cc + 0.5) * s.dx);
      const toxCm = probe.tox * 1e-4;
      const capPerCm2 = 3.45e-13 / toxCm;
      const capFfPerUm2 = capPerCm2 * 1e15 * 1e-8;
      const areaUm2 = lDrawn * w;
      const nb = Math.max(Math.abs(concAt(s, cc, 0.4)), 1e13);
      const params: MosParams = {
        isN: (concAt(s, cc, 0.4) < 0),
        toxUm: probe.tox,
        bodyDoping: nb,
        gateMaterial: probe.mat,
        qf: s.qf,
        lUm: lDrawn,
        wUm: w,
        mobility: 400,
      };
      const d = mosDerive(params);
      devices.push({
        kind: "moscap",
        c0: run.c0,
        c1: run.c1,
        gateMat: probe.mat,
        toxUm: probe.tox,
        capFfPerUm2,
        wUm: w,
        totalFf: capFfPerUm2 * areaUm2,
        vfb: d.vfb,
      });
      for (let c = run.c0; c <= run.c1; c++) gateCols[c] = true;
      continue;
    }

    // --- MOSFET ---
    const polarity = sdType === "n" ? "n" : "p";
    const punchThrough = surfType === sdType;

    // Metal routing crossing a degenerate diffusion looks gate-like but isn't a
    // device — the "channel" is just the diffusion itself. Skip those.
    if (punchThrough && Math.abs(concAt(s, cc, 0.05)) > 1e18) continue;

    // S/D junction depth a little outside the gate
    const cOut = Math.min(s.cols - 1, run.c1 + Math.round(0.6 / s.dx));
    const xj = junctionDepth(s, cOut);

    const lateral = xj ? 0.7 * xj : 0.05;
    const lEff = Math.max(lDrawn - 2 * lateral, 0.08);
    const w = widthFromLayout(layout, (cc + 0.5) * s.dx);

    const qualityPenalty = s.qf > 4e11 ? 0.55 : 1; // charged interfaces scatter carriers
    const mobility = (polarity === "n" ? 400 : 160) * qualityPenalty;

    const params: MosParams = {
      isN: polarity === "n",
      toxUm: probe.tox,
      bodyDoping: Math.max(bodyDoping, 1e14),
      gateMaterial: probe.mat,
      qf: s.qf,
      lUm: lEff,
      wUm: w,
      mobility,
    };
    const derived = mosDerive(params);
    const vdd = probe.tox > 0.06 ? 10 : 5;

    // are the S/D regions actually contacted by metal?
    let contacted = false;
    for (let c = 0; c < s.cols; c++) {
      if (isContact(s, c) && typeAt(s, c, 0.05) === sdType) {
        contacted = true;
        break;
      }
    }

    devices.push({
      kind: "mosfet",
      polarity,
      c0: run.c0,
      c1: run.c1,
      gateMat: probe.mat,
      toxUm: probe.tox,
      lDrawn,
      lEff,
      wUm: w,
      bodyDoping,
      sdXj: xj,
      params,
      derived,
      vdd,
      punchThrough,
      sdContacted: contacted,
    });
    for (let c = run.c0; c <= run.c1; c++) gateCols[c] = true;

    if (punchThrough) {
      notes.push(
        `⚠ channel under the ${(lDrawn).toFixed(1)} µm gate is the same type as the S/D — lateral diffusion shorted it (punch-through). Shorten the drive-in or draw a longer gate.`,
      );
    }
    if (!contacted) {
      notes.push("⚠ source/drain regions are not contacted by metal — probe pads won't work.");
    }
  }

  // --- doped sheet regions at the surface (outside gates) ---
  const sub = s.substrate.type;
  let regStart = -1;
  const isSheetCol = (c: number): boolean => {
    if (gateCols[c]) return false;
    const n = concAt(s, c, 0.05);
    const t = n >= 0 ? "n" : "p";
    return t !== sub || Math.abs(n) > 20 * s.substrate.conc;
  };
  for (let c = 0; c <= s.cols; c++) {
    const inReg = c < s.cols && isSheetCol(c);
    if (inReg && regStart < 0) regStart = c;
    if (!inReg && regStart >= 0) {
      const c0 = regStart;
      const c1 = c - 1;
      regStart = -1;
      if ((c1 - c0 + 1) * s.dx < 0.8) continue;
      const cc = Math.floor((c0 + c1) / 2);
      const surfaceNet = concAt(s, cc, 0.03);
      const type: "n" | "p" = surfaceNet >= 0 ? "n" : "p";
      // sheet conductance: integrate q·µ(N)·N over the layer of matching type
      let g = 0;
      let peak = 0;
      const dz = 0.01;
      for (let z = 0.005; z < 5; z += dz) {
        const net = concAt(s, cc, z);
        if ((net >= 0 ? "n" : "p") !== type) break;
        const nAbs = Math.abs(net);
        peak = Math.max(peak, nAbs);
        g += Q * bulkMobility(type === "n", nAbs) * nAbs * (dz * 1e-4);
      }
      if (g <= 0 || peak < 1e17) continue;
      devices.push({
        kind: "sheet",
        c0,
        c1,
        type,
        rs: 1 / g,
        xj: junctionDepth(s, cc),
        peak,
      });
    }
  }

  if (s.qf > 4e11) {
    notes.push(
      `interface charge is high (Qf = ${s.qf.toExponential(1)} cm⁻²) — thresholds are shifted. A forming-gas anneal (425 °C) would passivate it.`,
    );
  }
  if (!devices.some((d) => d.kind === "mosfet")) {
    notes.push("no MOSFET found: need a poly or metal gate over thin oxide with opposite-type source/drain on both sides.");
  }

  devices.sort((a, b) => a.c0 - b.c0);
  return { devices, notes: [...new Set(notes)] };
}

// ---------------------------------------------------------------------------
// I-V curve generation for the charts
// ---------------------------------------------------------------------------

export interface IvCurves {
  idVg: { vg: number; id: number }[]; // at |Vds| = vdd
  idVgLin: { vg: number; id: number }[]; // at |Vds| = 0.1
  idVd: { vg: number; points: { vd: number; id: number }[] }[];
  vdd: number;
}

// ---------------------------------------------------------------------------
// CMOS inverter: solve the static transfer curve from the two extracted devices
// ---------------------------------------------------------------------------

export interface VtcResult {
  points: { vin: number; vout: number }[];
  vdd: number;
  vm: number; // switching threshold where Vout = Vin
}

/** Numerically solve Idn(Vin,Vout) = Idp(Vin,Vout) for each Vin (bisection on Vout). */
export function inverterVtc(nmos: MosfetDevice, pmos: MosfetDevice, vdd = 5): VtcResult {
  const idn = (vin: number, vout: number) =>
    Math.max(mosId(nmos.params, nmos.derived, vin, vout), 0);
  const idp = (vin: number, vout: number) =>
    Math.max(-mosId(pmos.params, pmos.derived, vin - vdd, vout - vdd), 0);

  const points: { vin: number; vout: number }[] = [];
  const N = 120;
  for (let i = 0; i <= N; i++) {
    const vin = (vdd * i) / N;
    // f(vout) = pull-down minus pull-up; monotonically increasing in vout
    const f = (vout: number) => idn(vin, vout) - idp(vin, vout);
    let lo = 0;
    let hi = vdd;
    if (f(lo) >= 0) {
      points.push({ vin, vout: 0 });
      continue;
    }
    if (f(hi) <= 0) {
      points.push({ vin, vout: vdd });
      continue;
    }
    for (let k = 0; k < 48; k++) {
      const mid = (lo + hi) / 2;
      if (f(mid) < 0) lo = mid;
      else hi = mid;
    }
    points.push({ vin, vout: (lo + hi) / 2 });
  }

  // switching threshold: Vout crosses Vin
  let vm = vdd / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const fa = a.vout - a.vin;
    const fb = b.vout - b.vin;
    if (fa >= 0 && fb < 0) {
      const t = fa / (fa - fb);
      vm = a.vin + t * (b.vin - a.vin);
      break;
    }
  }
  return { points, vdd, vm };
}

export function mosCurves(dev: MosfetDevice): IvCurves {
  const { params, derived, vdd } = dev;
  const sgn = params.isN ? 1 : -1;
  const nPts = 81;

  const sweepVg = (vds: number) => {
    const pts: { vg: number; id: number }[] = [];
    for (let i = 0; i < nPts; i++) {
      const vg = sgn * (vdd * i) / (nPts - 1);
      pts.push({ vg, id: mosId(params, derived, vg, vds) });
    }
    return pts;
  };

  const idVg = sweepVg(sgn * vdd);
  const idVgLin = sweepVg(sgn * 0.1);

  const idVd: IvCurves["idVd"] = [];
  const vthMag = Math.abs(derived.vth);
  for (let k = 1; k <= 5; k++) {
    const vgMag = vthMag + (k * (vdd - vthMag)) / 5;
    if (!isFinite(vgMag) || vgMag > vdd * 1.6) continue;
    const points: { vd: number; id: number }[] = [];
    for (let i = 0; i < nPts; i++) {
      const vd = sgn * (vdd * i) / (nPts - 1);
      points.push({ vd, id: mosId(params, derived, sgn * vgMag, vd) });
    }
    idVd.push({ vg: sgn * vgMag, points });
  }
  return { idVg, idVgLin, idVd, vdd };
}
