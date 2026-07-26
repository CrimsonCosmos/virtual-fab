// Virtual Fab — shared types
// Coordinate convention: z is in µm, positive DOWN, z = 0 at the original wafer surface.
// Each column tracks the silicon top (z, moves down as Si is consumed/etched) and a
// stack of thin-film layers sitting above it (listed bottom → top).

export type Material = "si" | "oxide" | "nitride" | "poly" | "resist" | "metal";

export type Species = "B" | "P" | "As";
export type DopantType = "p" | "n";

export const SPECIES_TYPE: Record<Species, DopantType> = {
  B: "p",
  P: "n",
  As: "n",
};

export interface Layer {
  mat: Material;
  t: number; // thickness, µm
}

// One implant or predeposition event. Vertical profile is a Gaussian per column:
// C(z) = dose[c] / (sqrt(2π)·σ_cm) · exp(-(z - peak[c])² / 2σ²)
// σ grows with every furnace step (σ² += 2Dt), lateral spread is applied by
// convolving dose[] across columns.
export interface DopeContribution {
  id: string;
  label: string;
  species: Species;
  type: DopantType;
  dose: Float64Array; // per column, cm⁻²  (effective dose that made it into the silicon)
  peak: Float64Array; // per column, absolute z in µm (positive down)
  sigma: number;      // vertical straggle, µm
}

export interface WaferState {
  cols: number;
  dx: number;    // µm per column
  width: number; // µm, = cols * dx
  substrate: { type: DopantType; conc: number }; // background doping, cm⁻³
  siTop: Float64Array; // absolute z of the silicon surface per column, µm
  stacks: Layer[][];   // per column, bottom → top
  doping: DopeContribution[];
  qf: number; // fixed oxide charge density, cm⁻² (drops after forming-gas anneal)
  thermalDt: Record<Species, number>; // cumulative Dt per species, µm² (thermal budget)
}

// ---- Mask layout (top view) ----

export interface MaskRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number; // µm, in die coordinates
}

export interface MaskLayerDef {
  id: string;
  name: string;
  color: string;
  hatch?: boolean;
  /** GDSII stream layer number used when exporting the layout. */
  gds: number;
}

export interface Layout {
  dieW: number; // µm
  dieH: number; // µm
  rects: Record<string, MaskRect[]>; // keyed by mask layer id
  cutY: number; // y of the cross-section cutline, µm
}

// ---- Process steps ----

export type Step =
  | { kind: "oxidize"; ambient: "dry" | "wet"; tempC: number; minutes: number }
  | { kind: "deposit"; mat: "oxide" | "nitride" | "poly" | "metal"; nm: number; method: string }
  | { kind: "spin-resist"; nm: number }
  | { kind: "litho"; maskLayer: string; invert: boolean; alignUm: number }
  | { kind: "etch"; target: Material; mode: "all" | "timed"; nm: number; aniso: number }
  | { kind: "strip-resist" }
  | { kind: "implant"; species: Species; keV: number; dose: number }
  | { kind: "predep"; species: Species; tempC: number; minutes: number }
  | { kind: "anneal"; tempC: number; minutes: number }
  | { kind: "cmp"; removeUm: number }
  | { kind: "forming-gas" };

export type StepKind = Step["kind"];

export interface RecipeStep {
  id: string;
  step: Step;
  enabled: boolean;
}

export interface Recipe {
  name: string;
  substrate: { type: DopantType; conc: number };
  steps: RecipeStep[];
}

// Result of running one step: the (new) state plus human-readable report lines
// for the fab traveler log.
export interface StepResult {
  state: WaferState;
  report: string[];
}

export interface Snapshot {
  state: WaferState;
  report: string[];
  stepId: string;
  label: string;
}

// ---- Display metadata ----

export const MATERIAL_INFO: Record<Material, { name: string; color: string }> = {
  si:     { name: "Silicon",      color: "#3d4756" },
  oxide:  { name: "SiO₂",         color: "#7ec8d8" },
  nitride:{ name: "Si₃N₄",        color: "#b48ee0" },
  poly:   { name: "Polysilicon",  color: "#e08d4f" },
  resist: { name: "Photoresist",  color: "#d64f8e" },
  metal:  { name: "Aluminum",     color: "#c9ccd4" },
};

export const SPECIES_INFO: Record<Species, { name: string; color: string }> = {
  B:  { name: "Boron (p)",      color: "#ff7a90" },
  P:  { name: "Phosphorus (n)", color: "#6ab0ff" },
  As: { name: "Arsenic (n)",    color: "#39d4c0" },
};

// GDS layer numbers loosely follow the classic MOSIS SCMOS convention so the
// exported file reads sensibly in any layout tool.
export const MASK_LAYERS: MaskLayerDef[] = [
  { id: "well",    name: "n-well",           color: "#5f79b8", gds: 1 },
  { id: "active",  name: "Active (nitride)", color: "#4caf7d", gds: 2 },
  { id: "sd",      name: "Source/Drain",     color: "#ff7a90", gds: 3 },
  { id: "poly",    name: "Poly gate",        color: "#e08d4f", gds: 4 },
  { id: "gate",    name: "Gate window",      color: "#7ec8d8", gds: 7 },
  { id: "nplus",   name: "n⁺ select",        color: "#6ab0ff", gds: 5 },
  { id: "pplus",   name: "p⁺ select",        color: "#ff9a6a", gds: 6 },
  { id: "contact", name: "Contact",          color: "#f5d76e", gds: 8 },
  { id: "metal",   name: "Metal",            color: "#c9ccd4", gds: 10 },
];

export function maskLayerById(id: string): MaskLayerDef {
  return MASK_LAYERS.find((l) => l.id === id) ?? { id, name: id, color: "#999", gds: 99 };
}

let uidCounter = 0;
export function uid(prefix = "s"): string {
  uidCounter += 1;
  return `${prefix}${Date.now().toString(36)}${uidCounter}`;
}
