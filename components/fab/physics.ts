// Virtual Fab — physics models
//
// Demo-grade but real: the functional forms and activation energies here are the
// standard ones from Deal & Grove (1965), LSS range theory, and the classic
// process/device texts (Jaeger, Campbell, Sze). Units: µm for lengths unless noted,
// cm⁻³/cm⁻² for concentrations/doses, eV for energies.

import type { Species } from "./types";

export const KB = 8.617e-5; // Boltzmann, eV/K
export const Q = 1.602e-19; // C
export const NI = 1.45e10; // intrinsic carrier conc of Si at 300 K, cm⁻³
export const EPS_OX = 3.45e-13; // F/cm  (3.9 · ε0)
export const EPS_SI = 1.04e-12; // F/cm  (11.7 · ε0)
export const VT_300 = 0.02585; // thermal voltage kT/q at 300 K

export function kelvin(tempC: number): number {
  return tempC + 273.15;
}

// ---------------------------------------------------------------------------
// Thermal oxidation — Deal–Grove: x² + A·x = B·(t + τ)
// B  = parabolic rate constant (µm²/hr), B/A = linear rate constant (µm/hr).
// Coefficients for (100) silicon. Dry oxidation gets the standard 25 nm
// rapid-initial-growth offset folded into τ.
// ---------------------------------------------------------------------------

interface OxCoeffs {
  B: number; // µm²/hr
  BA: number; // µm/hr
  xInit: number; // effective initial thickness offset, µm
}

export function oxidationCoeffs(ambient: "dry" | "wet", tempC: number): OxCoeffs {
  const kT = KB * kelvin(tempC);
  if (ambient === "dry") {
    return {
      B: 772 * Math.exp(-1.23 / kT),
      BA: (6.23e6 / 1.68) * Math.exp(-2.0 / kT), // (111) value / 1.68 for (100)
      xInit: 0.025,
    };
  }
  return {
    B: 386 * Math.exp(-0.78 / kT),
    BA: (1.63e8 / 1.68) * Math.exp(-2.05 / kT),
    xInit: 0,
  };
}

/** Final oxide thickness (µm) after oxidizing for `minutes` starting from `xi` µm of existing oxide. */
export function dealGrove(ambient: "dry" | "wet", tempC: number, minutes: number, xi: number): number {
  const { B, BA, xInit } = oxidationCoeffs(ambient, tempC);
  const A = B / BA;
  const x0 = Math.max(xi, ambient === "dry" ? xInit : 0);
  const tau = (x0 * x0 + A * x0) / B;
  const t = minutes / 60 + tau;
  const x = (A / 2) * (Math.sqrt(1 + (4 * B * t) / (A * A)) - 1);
  return Math.max(x, xi);
}

/** Fraction of grown oxide thickness that comes from consumed silicon. */
export const SI_CONSUMED_RATIO = 0.46;

// ---------------------------------------------------------------------------
// Ion implantation — projected range Rp and straggle ΔRp in silicon.
// Power-law fits to LSS/SRIM tables; good to ~15% over 10–200 keV, which is
// plenty for a visual simulator.
// ---------------------------------------------------------------------------

const RANGE_FITS: Record<Species, { a: number; b: number; c: number; d: number }> = {
  // Rp = a·E^b (µm, E in keV), ΔRp = c·E^d
  B:  { a: 0.0045,  b: 0.912, c: 0.00524, d: 0.55 },
  P:  { a: 0.00123, b: 1.0,   c: 0.00050, d: 0.95 },
  As: { a: 0.000816, b: 0.926, c: 0.00028, d: 0.90 },
};

export function implantRange(species: Species, keV: number): { rp: number; drp: number } {
  const f = RANGE_FITS[species];
  const rp = f.a * Math.pow(keV, f.b);
  const drp = Math.max(f.c * Math.pow(keV, f.d), rp * 0.18);
  return { rp, drp };
}

// Relative stopping power of overlayers vs. crystalline Si (mass-density scaled).
export const STOPPING: Record<string, number> = {
  oxide: 1.0,
  nitride: 1.35,
  poly: 1.0,
  resist: 0.7,
  metal: 1.8,
};

// ---------------------------------------------------------------------------
// Diffusion — intrinsic diffusivities D = D0·exp(-Ea/kT), cm²/s.
// ---------------------------------------------------------------------------

const DIFF: Record<Species, { d0: number; ea: number }> = {
  B:  { d0: 0.76, ea: 3.46 },
  P:  { d0: 3.85, ea: 3.66 },
  As: { d0: 22.9, ea: 4.10 },
};

export function diffusivity(species: Species, tempC: number): number {
  const { d0, ea } = DIFF[species];
  return d0 * Math.exp(-ea / (KB * kelvin(tempC)));
}

/** Dt for a furnace step, in µm² (1 cm² = 1e8 µm²). */
export function dtUm2(species: Species, tempC: number, minutes: number): number {
  return diffusivity(species, tempC) * minutes * 60 * 1e8;
}

// Solid solubility limits used for predeposition, cm⁻³ (≈1000–1100 °C values).
export const SOLID_SOLUBILITY: Record<Species, number> = {
  B: 3.3e20,
  P: 1.2e21,
  As: 2.0e21,
};

/** Dose delivered by a constant-source (solid-solubility) predep: Q = 2·Cs·sqrt(Dt/π), cm⁻². */
export function predepDose(species: Species, tempC: number, minutes: number): number {
  const dtCm2 = diffusivity(species, tempC) * minutes * 60; // cm²
  return 2 * SOLID_SOLUBILITY[species] * Math.sqrt(dtCm2 / Math.PI);
}

// ---------------------------------------------------------------------------
// Small math helpers
// ---------------------------------------------------------------------------

/** Abramowitz–Stegun complementary error function (|err| < 1.5e-7). */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

export function gaussian(z: number, peak: number, sigma: number): number {
  const u = (z - peak) / sigma;
  return Math.exp(-0.5 * u * u);
}

/** In-place Gaussian blur of a Float64Array with σ expressed in array-index units. */
export function blur1d(arr: Float64Array, sigmaIdx: number): void {
  if (sigmaIdx <= 0.01) return;
  const n = arr.length;
  const radius = Math.max(1, Math.ceil(sigmaIdx * 3));
  const kernel = new Float64Array(2 * radius + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-0.5 * (i / sigmaIdx) * (i / sigmaIdx));
    kernel[i + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const src = arr.slice();
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = Math.min(n - 1, Math.max(0, i + k)); // clamp edges (mirror-ish)
      acc += src[j] * kernel[k + radius];
    }
    arr[i] = acc;
  }
}

// ---------------------------------------------------------------------------
// MOSFET first-order device math
// ---------------------------------------------------------------------------

export interface MosParams {
  isN: boolean; // NMOS (n-channel) if true
  toxUm: number;
  bodyDoping: number; // cm⁻³ (magnitude)
  gateMaterial: "poly" | "metal";
  qf: number; // fixed charge, cm⁻²
  lUm: number; // effective channel length
  wUm: number; // width
  mobility: number; // cm²/V·s effective channel mobility
}

export interface MosDerived {
  cox: number; // F/cm²
  phiF: number; // V (magnitude)
  gamma: number; // V^0.5
  vfb: number; // V
  vth: number; // V (signed: negative for PMOS)
  ss: number; // subthreshold swing, mV/dec
  kPrime: number; // µCox·W/L, A/V²
}

export function mosDerive(p: MosParams): MosDerived {
  const toxCm = p.toxUm * 1e-4;
  const cox = EPS_OX / toxCm;
  const nb = Math.max(p.bodyDoping, 1e13);
  const phiF = VT_300 * Math.log(nb / NI);

  // Work functions (eV): χ_Si = 4.05, Eg/2 = 0.56
  const phiSemiconductor = p.isN
    ? 4.05 + 0.56 + phiF // p-body
    : 4.05 + 0.56 - phiF; // n-body
  const phiGate = p.gateMaterial === "poly" ? (p.isN ? 4.05 : 5.17) : 4.28; // n+/p+ poly or Al
  const qfShift = (p.qf * Q) / cox; // fixed charge is positive → shifts VFB negative
  const vfb = phiGate - phiSemiconductor - qfShift;

  const gamma = Math.sqrt(2 * Q * EPS_SI * nb) / cox;
  const vth = p.isN
    ? vfb + 2 * phiF + gamma * Math.sqrt(2 * phiF)
    : vfb - 2 * phiF - gamma * Math.sqrt(2 * phiF);

  const cdep = Math.sqrt((Q * EPS_SI * nb) / (4 * phiF));
  const n = 1 + cdep / cox;
  const ss = n * VT_300 * Math.LN10 * 1000; // mV/dec

  const kPrime = p.mobility * cox * (p.wUm / p.lUm);
  return { cox, phiF, gamma, vfb, vth, ss, kPrime };
}

/** Drain current (A). Signed voltages; for PMOS pass negative vgs/vds. */
export function mosId(p: MosParams, d: MosDerived, vgs: number, vds: number): number {
  const sgn = p.isN ? 1 : -1;
  const vgsE = sgn * vgs;
  const vdsE = sgn * vds;
  const vthE = sgn * d.vth;
  const vov = vgsE - vthE;
  const lambda = 0.06 / Math.max(p.lUm, 0.2); // channel-length modulation
  const nFac = d.ss / (VT_300 * Math.LN10 * 1000);

  if (vdsE < 0) return 0;
  if (vov <= 0) {
    // subthreshold, matched at Vov = 0 to ~the square-law edge current
    const i0 = 0.5 * d.kPrime * Math.pow(nFac * VT_300, 2) * Math.exp(vov / (nFac * VT_300));
    return sgn * i0 * (1 - Math.exp(-vdsE / VT_300));
  }
  let i: number;
  if (vdsE < vov) {
    i = d.kPrime * (vov * vdsE - 0.5 * vdsE * vdsE) * (1 + lambda * vdsE);
  } else {
    i = 0.5 * d.kPrime * vov * vov * (1 + lambda * vdsE);
  }
  // add the subthreshold floor so log plots are continuous
  const iSub = 0.5 * d.kPrime * Math.pow(nFac * VT_300, 2);
  return sgn * (i + iSub);
}

/** Rough mobility vs. total doping for sheet-resistance estimates (electrons/holes). */
export function bulkMobility(isElectron: boolean, conc: number): number {
  const muMin = isElectron ? 68 : 45;
  const muMax = isElectron ? 1350 : 480;
  const nRef = isElectron ? 9.2e16 : 2.2e17;
  const alpha = isElectron ? 0.71 : 0.72;
  return muMin + (muMax - muMin) / (1 + Math.pow(conc / nRef, alpha));
}

// ---------------------------------------------------------------------------
// Formatting helpers shared by the UI
// ---------------------------------------------------------------------------

export function fmtLen(um: number): string {
  if (um >= 1) return `${um.toFixed(2)} µm`;
  return `${(um * 1000).toFixed(0)} nm`;
}

export function fmtSci(v: number, digits = 1): string {
  if (v === 0) return "0";
  const exp = Math.floor(Math.log10(Math.abs(v)));
  const mant = v / Math.pow(10, exp);
  return `${mant.toFixed(digits)}e${exp}`;
}

export function fmtCurrent(a: number): string {
  const abs = Math.abs(a);
  if (abs >= 1e-3) return `${(a * 1e3).toFixed(2)} mA`;
  if (abs >= 1e-6) return `${(a * 1e6).toFixed(2)} µA`;
  if (abs >= 1e-9) return `${(a * 1e9).toFixed(2)} nA`;
  return `${(a * 1e12).toFixed(2)} pA`;
}
