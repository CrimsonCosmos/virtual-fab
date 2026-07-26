// Virtual Fab — preset process flows + mask layouts
//
// Each preset is a complete runnable flow. Numbers were chosen so the physics
// models land on sensible values (e.g. the NMOS flow grows ~40 nm of gate oxide
// and extracts Vth ≈ +1 V; the garage PMOS lands several volts negative until
// the forming-gas anneal cleans up the interface charge).

import { Layout, Recipe, RecipeStep, Step, uid } from "./types";

export interface Preset {
  id: string;
  name: string;
  short: string;
  description: string;
  talkingPoints: string[];
  recipe: Recipe;
  layout: Layout;
}

function mk(steps: Step[]): RecipeStep[] {
  return steps.map((step) => ({ id: uid("st"), step, enabled: true }));
}

const DIE = { dieW: 48, dieH: 32, cutY: 16 };

// ---------------------------------------------------------------------------
// 1. Self-aligned poly-gate NMOS — the canonical textbook flow
// ---------------------------------------------------------------------------

const nmos: Preset = {
  id: "nmos",
  name: "NMOS — self-aligned poly gate",
  short: "The canonical LOCOS + poly-gate flow. 29 steps, Vth ≈ +1 V.",
  description:
    "Full LOCOS isolation with a self-aligned polysilicon gate: the poly itself masks the source/drain implant, so the S/D always lines up with the gate no matter how the litho is aligned. This is the flow that made MOS scaling work.",
  talkingPoints: [
    "The nitride blocks oxidation over the active area (LOCOS) — watch the bird's beak grow at its edges.",
    "The As⁺ S/D implant is masked by the gate itself: zero alignment error between gate and channel.",
    "Try adding misalignment to the poly litho step — the transistor still works. That's the whole point of self-alignment.",
    "The activation anneal diffuses the S/D laterally under the gate: Leff < Ldrawn.",
  ],
  recipe: {
    name: "NMOS self-aligned",
    substrate: { type: "p", conc: 5e16 },
    steps: mk([
      { kind: "oxidize", ambient: "dry", tempC: 950, minutes: 30 }, // ~34 nm pad
      { kind: "deposit", mat: "nitride", nm: 100, method: "LPCVD" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "active", invert: false, alignUm: 0 },
      { kind: "etch", target: "nitride", mode: "all", nm: 0, aniso: 0.95 },
      { kind: "implant", species: "B", keV: 50, dose: 8e12 }, // channel-stop, resist still on
      { kind: "strip-resist" },
      { kind: "oxidize", ambient: "wet", tempC: 1000, minutes: 150 }, // ~0.7 µm LOCOS
      { kind: "etch", target: "nitride", mode: "all", nm: 0, aniso: 0 }, // hot phosphoric
      { kind: "etch", target: "oxide", mode: "timed", nm: 45, aniso: 0 }, // HF: strip pad ox
      { kind: "oxidize", ambient: "dry", tempC: 1000, minutes: 25 }, // ~40 nm gate oxide
      { kind: "deposit", mat: "poly", nm: 400, method: "LPCVD" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "poly", invert: false, alignUm: 0 },
      { kind: "etch", target: "poly", mode: "all", nm: 0, aniso: 0.95 },
      { kind: "strip-resist" },
      { kind: "implant", species: "As", keV: 80, dose: 5e15 }, // self-aligned S/D
      { kind: "anneal", tempC: 950, minutes: 20 }, // activation
      { kind: "deposit", mat: "oxide", nm: 500, method: "CVD" }, // ILD
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "contact", invert: true, alignUm: 0 },
      { kind: "etch", target: "oxide", mode: "all", nm: 0, aniso: 0.9 },
      { kind: "strip-resist" },
      { kind: "deposit", mat: "metal", nm: 700, method: "Sputter" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "metal", invert: false, alignUm: 0 },
      { kind: "etch", target: "metal", mode: "all", nm: 0, aniso: 0.6 },
      { kind: "strip-resist" },
      { kind: "forming-gas" },
    ]),
  },
  layout: {
    ...DIE,
    rects: {
      active: [{ x0: 8, y0: 10, x1: 40, y1: 22 }],
      poly: [{ x0: 22, y0: 6, x1: 25, y1: 26 }],
      contact: [
        { x0: 11, y0: 13, x1: 15, y1: 19 },
        { x0: 33, y0: 13, x1: 37, y1: 19 },
      ],
      metal: [
        { x0: 9, y0: 11, x1: 17, y1: 21 },
        { x0: 31, y0: 11, x1: 39, y1: 21 },
      ],
    },
  },
};

// ---------------------------------------------------------------------------
// 2. Garage PMOS — metal gate, wet etches, predep doping (hobbyist-fab style)
// ---------------------------------------------------------------------------

const pmos: Preset = {
  id: "pmos-garage",
  name: "Garage PMOS — metal gate",
  short: "1960s-style Al-gate PMOS, buildable in a garage. Watch Vth move with Qf.",
  description:
    "The kind of flow you can run without an ion implanter: everything is furnace oxidations, wet BHF etches (see the undercut), boron predeposition from a solid source, and evaporated aluminum. It's essentially the pre-1970 industry process — and the style of process a certain garage fab made famous again.",
  talkingPoints: [
    "No implanter: source/drain comes from solid-solubility boron predep + drive-in. Junctions are ~1.5 µm deep.",
    "Wet-etched windows undercut the resist by roughly the film thickness — you can see it at every oxide edge.",
    "The Al gate must physically overlap the S/D diffusions, because nothing is self-aligned here.",
    "Before the forming-gas sinter, fixed charge (Qf ≈ 8e11 cm⁻²) pushes Vth to about −4 V. The sinter pulls it back near −1.5 V. This is why early MOS was PMOS: that same charge makes NMOS depletion-mode.",
  ],
  recipe: {
    name: "Garage PMOS",
    substrate: { type: "n", conc: 1e15 },
    steps: mk([
      { kind: "oxidize", ambient: "wet", tempC: 1050, minutes: 40 }, // ~0.4 µm field
      { kind: "spin-resist", nm: 1000 },
      { kind: "litho", maskLayer: "sd", invert: true, alignUm: 0 },
      { kind: "etch", target: "oxide", mode: "all", nm: 0, aniso: 0.05 }, // BHF
      { kind: "strip-resist" },
      { kind: "predep", species: "B", tempC: 950, minutes: 30 }, // Q ≈ 1e15 cm⁻²
      { kind: "anneal", tempC: 1100, minutes: 60 }, // drive-in
      { kind: "oxidize", ambient: "dry", tempC: 1100, minutes: 10 }, // reseal S/D
      { kind: "spin-resist", nm: 1000 },
      { kind: "litho", maskLayer: "gate", invert: true, alignUm: 0 },
      { kind: "etch", target: "oxide", mode: "all", nm: 0, aniso: 0.05 },
      { kind: "strip-resist" },
      { kind: "oxidize", ambient: "dry", tempC: 1100, minutes: 40 }, // ~90 nm gate oxide
      { kind: "spin-resist", nm: 1000 },
      { kind: "litho", maskLayer: "contact", invert: true, alignUm: 0 },
      { kind: "etch", target: "oxide", mode: "all", nm: 0, aniso: 0.05 },
      { kind: "strip-resist" },
      { kind: "deposit", mat: "metal", nm: 1000, method: "Evaporate" },
      { kind: "spin-resist", nm: 1000 },
      { kind: "litho", maskLayer: "metal", invert: false, alignUm: 0 },
      { kind: "etch", target: "metal", mode: "all", nm: 0, aniso: 0.05 }, // wet Al etch
      { kind: "strip-resist" },
      { kind: "forming-gas" },
    ]),
  },
  layout: {
    ...DIE,
    rects: {
      sd: [
        { x0: 10, y0: 12, x1: 18, y1: 20 },
        { x0: 30, y0: 12, x1: 38, y1: 20 },
      ],
      gate: [{ x0: 17.5, y0: 13, x1: 30.5, y1: 19 }],
      contact: [
        { x0: 12, y0: 13.5, x1: 16, y1: 18.5 },
        { x0: 32, y0: 13.5, x1: 36, y1: 18.5 },
      ],
      metal: [
        { x0: 8, y0: 11, x1: 16.8, y1: 21 },
        { x0: 17.8, y0: 13, x1: 30.2, y1: 19 },
        { x0: 31.2, y0: 11, x1: 40, y1: 21 },
      ],
    },
  },
};

// ---------------------------------------------------------------------------
// 3. CMOS inverter — n-well, both transistor types, one cutline
// ---------------------------------------------------------------------------

const cmos: Preset = {
  id: "cmos",
  name: "CMOS inverter — n-well",
  short: "41 steps, both device types. Extracts the pair and solves the inverter VTC.",
  description:
    "A full n-well CMOS flow: implant + drive the well (watch the junction contour outline the tub), LOCOS isolation, one shared poly level, then separate n⁺ and p⁺ source/drain implants each masked by resist. The metal strip in the middle ties the two drains together — that node is Vout. With both transistors extracted, the tool solves the static inverter transfer curve from their actual models.",
  talkingPoints: [
    "The n-well is just a phosphorus implant plus a long 1150 °C drive — the junction dots outline the diffused tub.",
    "The n⁺ and p⁺ implants use complementary resist block masks — each transistor's S/D is still self-aligned to the shared poly level.",
    "The S/D implants dope the poly gates too — n⁺ gate over NMOS, p⁺ gate over PMOS (dual work functions for free). That's why the thresholds land at ≈ +0.8/−1.2 V instead of the deep PMOS you'd get from an all-n⁺-gate process.",
    "The VTC is solved numerically from the two extracted square-law models: Idn(Vin,Vout) = Idp(Vin,Vout). Move a gate length and watch VM shift.",
  ],
  recipe: {
    name: "CMOS inverter",
    substrate: { type: "p", conc: 4e16 },
    steps: mk([
      { kind: "oxidize", ambient: "dry", tempC: 950, minutes: 30 }, // pad
      { kind: "spin-resist", nm: 1000 },
      { kind: "litho", maskLayer: "well", invert: true, alignUm: 0 },
      { kind: "implant", species: "P", keV: 150, dose: 2e13 },
      { kind: "strip-resist" },
      { kind: "anneal", tempC: 1150, minutes: 180 }, // well drive-in
      { kind: "deposit", mat: "nitride", nm: 100, method: "LPCVD" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "active", invert: false, alignUm: 0 },
      { kind: "etch", target: "nitride", mode: "all", nm: 0, aniso: 0.95 },
      { kind: "implant", species: "B", keV: 50, dose: 6e12 }, // field
      { kind: "strip-resist" },
      { kind: "oxidize", ambient: "wet", tempC: 1000, minutes: 150 }, // LOCOS
      { kind: "etch", target: "nitride", mode: "all", nm: 0, aniso: 0 },
      { kind: "etch", target: "oxide", mode: "timed", nm: 45, aniso: 0 },
      { kind: "oxidize", ambient: "dry", tempC: 1000, minutes: 25 }, // gate oxide
      { kind: "deposit", mat: "poly", nm: 400, method: "LPCVD" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "poly", invert: false, alignUm: 0 },
      { kind: "etch", target: "poly", mode: "all", nm: 0, aniso: 0.95 },
      { kind: "strip-resist" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "nplus", invert: true, alignUm: 0 }, // open NMOS side
      { kind: "implant", species: "As", keV: 80, dose: 5e15 },
      { kind: "strip-resist" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "pplus", invert: true, alignUm: 0 }, // open PMOS side
      { kind: "implant", species: "B", keV: 30, dose: 3e15 },
      { kind: "strip-resist" },
      { kind: "anneal", tempC: 950, minutes: 20 },
      { kind: "deposit", mat: "oxide", nm: 500, method: "CVD" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "contact", invert: true, alignUm: 0 },
      { kind: "etch", target: "oxide", mode: "all", nm: 0, aniso: 0.9 },
      { kind: "strip-resist" },
      { kind: "deposit", mat: "metal", nm: 700, method: "Sputter" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "metal", invert: false, alignUm: 0 },
      { kind: "etch", target: "metal", mode: "all", nm: 0, aniso: 0.6 },
      { kind: "strip-resist" },
      { kind: "forming-gas" },
    ]),
  },
  layout: {
    ...DIE,
    rects: {
      well: [{ x0: 25, y0: 3, x1: 47, y1: 29 }],
      active: [
        { x0: 3, y0: 10, x1: 21, y1: 22 },
        { x0: 28, y0: 10, x1: 45, y1: 22 },
      ],
      poly: [
        { x0: 10.5, y0: 6, x1: 13, y1: 26 },
        { x0: 35, y0: 6, x1: 37.5, y1: 26 },
      ],
      nplus: [{ x0: 0, y0: 0, x1: 24, y1: 32 }],
      pplus: [{ x0: 24, y0: 0, x1: 48, y1: 32 }],
      contact: [
        { x0: 4.5, y0: 13, x1: 8, y1: 19 },
        { x0: 15.5, y0: 13, x1: 19, y1: 19 },
        { x0: 30, y0: 13, x1: 33.5, y1: 19 },
        { x0: 40, y0: 13, x1: 43.5, y1: 19 },
      ],
      metal: [
        { x0: 3, y0: 11, x1: 9, y1: 21 }, // GND / NMOS source
        { x0: 14.5, y0: 11, x1: 34.5, y1: 21 }, // Vout: ties both drains
        { x0: 39, y0: 11, x1: 46, y1: 21 }, // VDD / PMOS source
      ],
    },
  },
};

// ---------------------------------------------------------------------------
// 4. MOS capacitor — the simplest possible device
// ---------------------------------------------------------------------------

const moscap: Preset = {
  id: "moscap",
  name: "MOS capacitor",
  short: "7 steps. Metal / 48 nm oxide / silicon — the device every fab qualifies first.",
  description:
    "A metal plate over thermally grown oxide. This is the first structure any new fab builds, because C–V on a MOS cap tells you your oxide thickness, doping, and interface charge — the health of the whole line.",
  talkingPoints: [
    "Capacitance per area = εox/tox: the report reads out fF/µm² straight from the grown thickness.",
    "The flatband voltage shifts with fixed charge — toggle the forming-gas step and watch it move.",
  ],
  recipe: {
    name: "MOS cap",
    substrate: { type: "p", conc: 1e16 },
    steps: mk([
      { kind: "oxidize", ambient: "dry", tempC: 1000, minutes: 40 }, // ~48 nm
      { kind: "deposit", mat: "metal", nm: 500, method: "Evaporate" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "metal", invert: false, alignUm: 0 },
      { kind: "etch", target: "metal", mode: "all", nm: 0, aniso: 0.3 },
      { kind: "strip-resist" },
      { kind: "forming-gas" },
    ]),
  },
  layout: {
    ...DIE,
    rects: {
      metal: [{ x0: 16, y0: 10, x1: 32, y1: 22 }],
    },
  },
};

// ---------------------------------------------------------------------------
// 4. Diffused resistor
// ---------------------------------------------------------------------------

const resistor: Preset = {
  id: "resistor",
  name: "Diffused resistor",
  short: "An n⁺ phosphorus-predep bar with metal contacts. Reads out Ω/□.",
  description:
    "A strip of phosphorus diffusion contacted at both ends. The extraction integrates the actual doping profile (with concentration-dependent mobility) to get sheet resistance — the same Irvin-curve calculation a fab does after every diffusion.",
  talkingPoints: [
    "Sheet resistance comes from ∫q·µ(N)·N dz over the simulated profile, not a lookup table.",
    "Longer drive-in → deeper junction → lower Ω/□. Try it.",
  ],
  recipe: {
    name: "Diffused resistor",
    substrate: { type: "p", conc: 1e15 },
    steps: mk([
      { kind: "oxidize", ambient: "wet", tempC: 1000, minutes: 60 }, // ~0.4 µm field
      { kind: "spin-resist", nm: 1000 },
      { kind: "litho", maskLayer: "sd", invert: true, alignUm: 0 },
      { kind: "etch", target: "oxide", mode: "all", nm: 0, aniso: 0.05 },
      { kind: "strip-resist" },
      { kind: "predep", species: "P", tempC: 950, minutes: 20 },
      { kind: "oxidize", ambient: "dry", tempC: 1000, minutes: 30 }, // seal + drive
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "contact", invert: true, alignUm: 0 },
      { kind: "etch", target: "oxide", mode: "all", nm: 0, aniso: 0.05 },
      { kind: "strip-resist" },
      { kind: "deposit", mat: "metal", nm: 700, method: "Sputter" },
      { kind: "spin-resist", nm: 800 },
      { kind: "litho", maskLayer: "metal", invert: false, alignUm: 0 },
      { kind: "etch", target: "metal", mode: "all", nm: 0, aniso: 0.3 },
      { kind: "strip-resist" },
      { kind: "forming-gas" },
    ]),
  },
  layout: {
    ...DIE,
    rects: {
      sd: [{ x0: 8, y0: 14, x1: 40, y1: 18 }],
      contact: [
        { x0: 10, y0: 14.5, x1: 14, y1: 17.5 },
        { x0: 34, y0: 14.5, x1: 38, y1: 17.5 },
      ],
      metal: [
        { x0: 8, y0: 12, x1: 16, y1: 20 },
        { x0: 32, y0: 12, x1: 40, y1: 20 },
      ],
    },
  },
};

// ---------------------------------------------------------------------------
// 5. Blank sandbox
// ---------------------------------------------------------------------------

const blank: Preset = {
  id: "blank",
  name: "Blank wafer (sandbox)",
  short: "Empty p-type wafer. Build your own flow from scratch.",
  description: "Start from bare silicon and design your own process.",
  talkingPoints: [],
  recipe: {
    name: "Sandbox",
    substrate: { type: "p", conc: 1e15 },
    steps: mk([]),
  },
  layout: {
    ...DIE,
    rects: {},
  },
};

export const PRESETS: Preset[] = [nmos, pmos, cmos, moscap, resistor, blank];

export function clonePreset(p: Preset): { recipe: Recipe; layout: Layout } {
  return {
    recipe: {
      name: p.recipe.name,
      substrate: { ...p.recipe.substrate },
      steps: p.recipe.steps.map((rs) => ({ id: uid("st"), step: { ...rs.step }, enabled: rs.enabled })),
    },
    layout: {
      dieW: p.layout.dieW,
      dieH: p.layout.dieH,
      cutY: p.layout.cutY,
      rects: Object.fromEntries(
        Object.entries(p.layout.rects).map(([k, v]) => [k, v.map((r) => ({ ...r }))]),
      ),
    },
  };
}
