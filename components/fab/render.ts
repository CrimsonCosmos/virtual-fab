// Virtual Fab — cross-section canvas renderer
//
// Draws the wafer state: substrate, film stacks, doped-region shading (alpha
// scaled by log concentration), metallurgical junction contours, axes and a
// probe marker. Pure functions of (canvas, state, opts) so React just calls
// draw() whenever the snapshot changes.

import { Material, MATERIAL_INFO, WaferState } from "./types";
import { netDoping } from "./engine";

export interface ViewWindow {
  zTop: number; // µm (absolute z at the top edge of the plot; negative = above wafer surface)
  zBot: number; // µm at the bottom edge
}

export interface RenderOpts {
  probeX: number | null; // µm
  showDoping: boolean;
  showJunctions: boolean;
  highlightCols?: [number, number][] | null; // e.g. extracted device extents
}

export function computeView(state: WaferState): ViewWindow {
  let zTop = 0;
  let zBotSurf = 0;
  for (let c = 0; c < state.cols; c++) {
    let z = state.siTop[c];
    zBotSurf = Math.max(zBotSurf, z);
    for (const l of state.stacks[c]) z -= l.t;
    zTop = Math.min(zTop, z);
  }
  return { zTop: zTop - 0.35, zBot: zBotSurf + 3.0 };
}

const AIR_TOP = "#0b0f16";
const AIR_BOT = "#101623";
const SI_COLOR = "#333d4d";
const GRID = "rgba(255,255,255,0.08)";
const AXIS_TEXT = "rgba(255,255,255,0.55)";

export function drawCrossSection(
  canvas: HTMLCanvasElement,
  state: WaferState,
  opts: RenderOpts,
): ViewWindow {
  const ctx = canvas.getContext("2d");
  const view = computeView(state);
  if (!ctx) return view;

  const W = canvas.width;
  const H = canvas.height;
  const dpr = W / Math.max(1, canvas.clientWidth || W);

  const padL = 34 * dpr;
  const padR = 8 * dpr;
  const padT = 6 * dpr;
  const padB = 22 * dpr;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const sx = plotW / state.width;
  const sy = plotH / (view.zBot - view.zTop);
  const X = (um: number) => padL + um * sx;
  const Y = (z: number) => padT + (z - view.zTop) * sy;

  // --- background (air) ---
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, AIR_TOP);
  bg.addColorStop(1, AIR_BOT);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const colW = Math.ceil(sx * state.dx) + 1;

  // --- silicon substrate ---
  ctx.fillStyle = SI_COLOR;
  for (let c = 0; c < state.cols; c++) {
    const x = X(c * state.dx);
    ctx.fillRect(x, Y(state.siTop[c]), colW, Y(view.zBot) - Y(state.siTop[c]));
  }

  // --- doped region shading ---
  if (opts.showDoping) {
    const NZ = 110;
    const zSpanBelow = view.zBot;
    for (let c = 0; c < state.cols; c++) {
      const x = X(c * state.dx);
      const zSurf = state.siTop[c];
      const cellH = ((zSpanBelow - zSurf) / NZ) * sy + 1.5;
      for (let k = 0; k < NZ; k++) {
        const z = zSurf + ((k + 0.5) * (zSpanBelow - zSurf)) / NZ;
        const net = netDoping(state, c, z);
        const mag = Math.abs(net);
        if (mag < 3e15) continue;
        // skip cells that are just background substrate
        if (
          (net >= 0) === (state.substrate.type === "n") &&
          mag < state.substrate.conc * 3
        )
          continue;
        const alpha = Math.min(0.72, 0.13 + 0.6 * (Math.log10(mag) - 15.5) / 5.5);
        if (alpha <= 0.02) continue;
        ctx.fillStyle =
          net >= 0 ? `rgba(80,150,255,${alpha})` : `rgba(255,95,105,${alpha})`;
        ctx.fillRect(x, Y(z) - cellH / 2, colW, cellH);
      }
    }
  }

  // --- film stacks ---
  for (let c = 0; c < state.cols; c++) {
    const x = X(c * state.dx);
    let z = state.siTop[c];
    for (const l of state.stacks[c]) {
      if (l.t <= 0) continue;
      const zTopLayer = z - l.t;
      const yTop = Y(zTopLayer);
      const yBot = Y(z);
      ctx.fillStyle = layerFill(l.mat);
      ctx.fillRect(x, yTop, colW, Math.max(yBot - yTop, 0.75 * dpr));
      z = zTopLayer;
    }
  }

  // --- surface topography line ---
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 1 * dpr;
  ctx.beginPath();
  for (let c = 0; c < state.cols; c++) {
    let z = state.siTop[c];
    for (const l of state.stacks[c]) z -= l.t;
    const x = X((c + 0.5) * state.dx);
    if (c === 0) ctx.moveTo(x, Y(z));
    else ctx.lineTo(x, Y(z));
  }
  ctx.stroke();

  // --- junction contours ---
  if (opts.showJunctions) {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (let c = 0; c < state.cols; c++) {
      const zSurf = state.siTop[c] + 0.002;
      let prev = netDoping(state, c, zSurf);
      const dz = 0.02;
      let found = 0;
      for (let z = zSurf + dz; z < view.zBot && found < 3; z += dz) {
        const n = netDoping(state, c, z);
        if ((prev > 0 && n < 0) || (prev < 0 && n > 0)) {
          ctx.fillRect(X((c + 0.5) * state.dx), Y(z - dz / 2), 1.5 * dpr, 1.5 * dpr);
          found++;
        }
        prev = n;
      }
    }
  }

  // --- device highlights ---
  if (opts.highlightCols) {
    ctx.strokeStyle = "rgba(238,175,97,0.9)";
    ctx.setLineDash([4 * dpr, 3 * dpr]);
    ctx.lineWidth = 1.2 * dpr;
    for (const [c0, c1] of opts.highlightCols) {
      const x0 = X(c0 * state.dx);
      const x1 = X((c1 + 1) * state.dx);
      ctx.strokeRect(x0, padT + 2 * dpr, x1 - x0, plotH - 4 * dpr);
    }
    ctx.setLineDash([]);
  }

  // --- axes ---
  ctx.font = `${10 * dpr}px ui-monospace, monospace`;
  ctx.fillStyle = AXIS_TEXT;
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.textAlign = "center";
  for (let um = 0; um <= state.width; um += 5) {
    const x = X(um);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, H - padB);
    ctx.stroke();
    ctx.fillText(`${um}`, x, H - padB + 12 * dpr);
  }
  ctx.fillText("x (µm)", padL + plotW / 2, H - 3 * dpr);

  ctx.textAlign = "right";
  const zStart = Math.ceil(view.zTop);
  for (let z = zStart; z <= view.zBot; z += 1) {
    const y = Y(z);
    if (y < padT || y > H - padB) continue;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillText(`${z}`, padL - 4 * dpr, y + 3 * dpr);
  }
  // original-surface marker (z = 0)
  ctx.strokeStyle = "rgba(255,255,255,0.16)";
  ctx.setLineDash([2 * dpr, 4 * dpr]);
  ctx.beginPath();
  ctx.moveTo(padL, Y(0));
  ctx.lineTo(W - padR, Y(0));
  ctx.stroke();
  ctx.setLineDash([]);

  // --- probe marker ---
  if (opts.probeX !== null) {
    const x = X(opts.probeX);
    ctx.strokeStyle = "rgba(238,175,97,0.95)";
    ctx.lineWidth = 1.2 * dpr;
    ctx.setLineDash([5 * dpr, 4 * dpr]);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, H - padB);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(238,175,97,0.95)";
    ctx.textAlign = "left";
    ctx.fillText("probe", x + 3 * dpr, padT + 10 * dpr);
  }

  return view;
}

function layerFill(mat: Material): string {
  const c = MATERIAL_INFO[mat].color;
  if (mat === "resist") return hexToRgba(c, 0.66);
  return c;
}

function hexToRgba(hex: string, a: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${a})`;
}

// ---------------------------------------------------------------------------
// Hover pick: what is at (xUm, z)? Used by the tooltip readout.
// ---------------------------------------------------------------------------

export interface PickInfo {
  xUm: number;
  z: number;
  what: string;
  doping: number | null;
}

export function pick(state: WaferState, xUm: number, z: number): PickInfo | null {
  const c = Math.floor(xUm / state.dx);
  if (c < 0 || c >= state.cols) return null;
  if (z >= state.siTop[c]) {
    return { xUm, z, what: "silicon", doping: netDoping(state, c, z) };
  }
  let zCursor = state.siTop[c];
  for (const l of state.stacks[c]) {
    const zTopLayer = zCursor - l.t;
    if (z >= zTopLayer && z < zCursor) {
      return { xUm, z, what: MATERIAL_INFO[l.mat].name, doping: null };
    }
    zCursor = zTopLayer;
  }
  return { xUm, z, what: "—", doping: null };
}

/** Convert a mouse event position (CSS px) to wafer coordinates. */
export function mouseToWafer(
  canvas: HTMLCanvasElement,
  state: WaferState,
  view: ViewWindow,
  clientX: number,
  clientY: number,
): { xUm: number; z: number } | null {
  const rect = canvas.getBoundingClientRect();
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  const padL = 34;
  const padR = 8;
  const padT = 6;
  const padB = 22;
  const plotW = rect.width - padL - padR;
  const plotH = rect.height - padT - padB;
  if (plotW <= 0 || plotH <= 0) return null;
  const xUm = ((px - padL) / plotW) * state.width;
  const z = view.zTop + ((py - padT) / plotH) * (view.zBot - view.zTop);
  if (xUm < 0 || xUm > state.width) return null;
  return { xUm, z };
}
