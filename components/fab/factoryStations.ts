// Virtual Fab — 3-D factory floor station data.
// Pure data, no Three.js dependency, so the info panel can reuse it directly.

export type StationKind =
  | "litho"
  | "furnace"
  | "implant"
  | "etch"
  | "cvd"
  | "cmp"
  | "metrology"
  | "dicing"
  | "die-attach"
  | "wire-bond"
  | "mold"
  | "test";

export type StationCategory = "frontend" | "packaging";

export interface Station {
  id: StationKind;
  name: string;
  toolType: string;
  category: StationCategory;
  color: string;
  description: string;
  linkToFab?: boolean;
  x: number;
  z: number;
}

const FRONTEND = "#7ec8d8";
const PACKAGING = "#eeaf61";

// Two rows forming a closed loop: front-end (wafer fab) along the top,
// packaging/assembly along the bottom, connected at both ends.
export const STATIONS: Station[] = [
  {
    id: "litho",
    name: "Photolithography",
    toolType: "DUV Stepper",
    category: "frontend",
    color: FRONTEND,
    description:
      "Projects the mask pattern onto photoresist through a reduction lens, then develops it. Every self-aligned gate in the fab starts with a stepper exposure here.",
    linkToFab: true,
    x: -32,
    z: -13,
  },
  {
    id: "furnace",
    name: "Diffusion Furnace",
    toolType: "Horizontal Tube Furnace",
    category: "frontend",
    color: FRONTEND,
    description:
      "Thermal oxidation and dopant drive-in at 900–1150°C. The Deal–Grove oxide growth and 2Dt dopant diffusion in the process simulator both happen in tubes just like these.",
    linkToFab: true,
    x: -19,
    z: -13,
  },
  {
    id: "implant",
    name: "Ion Implantation",
    toolType: "Medium-Current Implanter",
    category: "frontend",
    color: FRONTEND,
    description:
      "Accelerates dopant ions — boron, phosphorus, arsenic — to tens or hundreds of keV and fires them into the wafer, producing the Gaussian Rp/ΔRp profile the simulator plots.",
    linkToFab: true,
    x: -6,
    z: -13,
  },
  {
    id: "etch",
    name: "Plasma Etch",
    toolType: "Reactive Ion Etcher",
    category: "frontend",
    color: FRONTEND,
    description:
      "Directional plasma strips exposed film to define gates and contacts. The anisotropy dial in the recipe editor is exactly the vertical-RIE-vs-isotropic-wet tradeoff happening in this chamber.",
    linkToFab: true,
    x: 7,
    z: -13,
  },
  {
    id: "cvd",
    name: "Deposition",
    toolType: "LPCVD Reactor",
    category: "frontend",
    color: FRONTEND,
    description:
      "Low-pressure chemical vapor deposition blankets the wafer in a conformal film — polysilicon, nitride, or oxide — one atomic layer at a time.",
    linkToFab: true,
    x: 20,
    z: -13,
  },
  {
    id: "cmp",
    name: "Planarization",
    toolType: "CMP Polisher",
    category: "frontend",
    color: FRONTEND,
    description:
      "Chemical-mechanical polishing removes the high points of the wafer topography, flattening it before the next metal or gate level goes down.",
    linkToFab: true,
    x: 33,
    z: -13,
  },
  {
    id: "metrology",
    name: "Metrology & Inspection",
    toolType: "CD-SEM / Ellipsometer",
    category: "frontend",
    color: FRONTEND,
    description:
      "Measures film thickness, critical dimension, and overlay after nearly every step. This is how a real fab catches a process drifting before a whole lot is scrapped.",
    x: 33,
    z: 13,
  },
  {
    id: "dicing",
    name: "Wafer Dicing",
    toolType: "Dicing Saw",
    category: "packaging",
    color: PACKAGING,
    description:
      "A diamond blade — or increasingly a laser — singulates the finished, tested wafer into individual die along the scribe lines between chips.",
    x: 20,
    z: 13,
  },
  {
    id: "die-attach",
    name: "Die Attach",
    toolType: "Die Bonder",
    category: "packaging",
    color: PACKAGING,
    description: "A pick-and-place arm lifts each known-good die and epoxies it onto a lead frame or substrate.",
    x: 7,
    z: 13,
  },
  {
    id: "wire-bond",
    name: "Wire Bonding",
    toolType: "Ball Bonder",
    category: "packaging",
    color: PACKAGING,
    description:
      "Ultrasonically bonds fine gold or copper wire from the die's bond pads out to the package leads — one wire at a time, hundreds of times a minute.",
    x: -6,
    z: 13,
  },
  {
    id: "mold",
    name: "Encapsulation",
    toolType: "Transfer Molding Press",
    category: "packaging",
    color: PACKAGING,
    description: "Injects epoxy mold compound around the die and bond wires under heat and pressure, forming the plastic package body.",
    x: -19,
    z: 13,
  },
  {
    id: "test",
    name: "Final Test & Mark",
    toolType: "Test Handler",
    category: "packaging",
    color: PACKAGING,
    description:
      "Electrically tests every packaged part at speed and temperature, bins the failures, then laser-marks the part number on the survivors before they ship.",
    x: -32,
    z: 13,
  },
];

export function stationById(id: StationKind): Station {
  return STATIONS.find((s) => s.id === id)!;
}
