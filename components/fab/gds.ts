// Virtual Fab — GDSII stream writer.
//
// Emits a real, spec-conformant GDSII binary (the format mask shops, e-beam
// writers, and every layout tool since 1978 consume) from the mask layout.
// One top structure, one BOUNDARY per drawn rectangle, layers numbered per
// MASK_LAYERS. User unit = 1 µm, database unit = 1 nm — the de-facto default,
// and what KLayout assumes when you open the file.
//
// Record format: [2-byte length incl. header][1-byte record type][1-byte data
// type][payload], all big-endian. Reference: Calma GDSII Stream Format Manual
// (release 6.0), faithfully mirrored by the KLayout/gdstk writers.

import { Layout, MASK_LAYERS } from "./types";

// record type << 8 | data type
const HEADER = 0x0002;
const BGNLIB = 0x0102;
const LIBNAME = 0x0206;
const UNITS = 0x0305;
const ENDLIB = 0x0400;
const BGNSTR = 0x0502;
const STRNAME = 0x0606;
const ENDSTR = 0x0700;
const BOUNDARY = 0x0800;
const LAYER = 0x0d02;
const DATATYPE = 0x0e02;
const XY = 0x1003;
const ENDEL = 0x1100;

const DB_UNITS_PER_UM = 1000; // 1 nm database unit

class GdsStream {
  private chunks: Uint8Array[] = [];

  record(typeAndData: number, payload: Uint8Array = new Uint8Array(0)): void {
    const total = 4 + payload.length;
    const buf = new Uint8Array(total);
    const view = new DataView(buf.buffer);
    view.setUint16(0, total, false);
    view.setUint16(2, typeAndData, false);
    buf.set(payload, 4);
    this.chunks.push(buf);
  }

  int16s(values: number[]): Uint8Array {
    const buf = new Uint8Array(values.length * 2);
    const view = new DataView(buf.buffer);
    values.forEach((v, i) => view.setInt16(i * 2, v, false));
    return buf;
  }

  int32s(values: number[]): Uint8Array {
    const buf = new Uint8Array(values.length * 4);
    const view = new DataView(buf.buffer);
    values.forEach((v, i) => view.setInt32(i * 4, v, false));
    return buf;
  }

  /** GDSII 8-byte real: excess-64 base-16 exponent + 7-byte mantissa in [1/16, 1). */
  real8(value: number): Uint8Array {
    const buf = new Uint8Array(8);
    if (value === 0) return buf;
    let sign = 0;
    let v = value;
    if (v < 0) {
      sign = 0x80;
      v = -v;
    }
    let exponent = 64;
    while (v >= 1) {
      v /= 16;
      exponent += 1;
    }
    while (v < 1 / 16) {
      v *= 16;
      exponent -= 1;
    }
    buf[0] = sign | exponent;
    // 7-byte (56-bit) mantissa; split to stay inside float53 precision
    const hi = Math.floor(v * 2 ** 24); // top 24 bits
    const rem = v * 2 ** 24 - hi;
    const lo = Math.floor(rem * 2 ** 32); // remaining 32 bits
    buf[1] = (hi >>> 16) & 0xff;
    buf[2] = (hi >>> 8) & 0xff;
    buf[3] = hi & 0xff;
    buf[4] = (lo >>> 24) & 0xff;
    buf[5] = (lo >>> 16) & 0xff;
    buf[6] = (lo >>> 8) & 0xff;
    buf[7] = lo & 0xff;
    return buf;
  }

  ascii(s: string): Uint8Array {
    // GDSII strings are padded to even length with a NUL
    const padded = s.length % 2 === 1 ? s + "\0" : s;
    const buf = new Uint8Array(padded.length);
    for (let i = 0; i < padded.length; i++) buf[i] = padded.charCodeAt(i) & 0x7f;
    return buf;
  }

  concat(): Uint8Array {
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }
}

function nowStamp(): number[] {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()];
}

/**
 * Serialize the mask layout to a GDSII stream. Coordinates are flipped in y so
 * the die reads the same way up in a layout viewer as it does in the mask
 * editor (GDS is y-up, the editor is y-down).
 */
export function writeGds(layout: Layout, cellName = "VIRTUAL_FAB"): Uint8Array {
  const g = new GdsStream();
  const stamp = nowStamp();

  g.record(HEADER, g.int16s([600])); // stream version 6
  g.record(BGNLIB, g.int16s([...stamp, ...stamp]));
  g.record(LIBNAME, g.ascii("VIRTUALFAB.DB"));
  g.record(UNITS, new Uint8Array([...g.real8(1 / DB_UNITS_PER_UM), ...g.real8(1e-9)]));

  g.record(BGNSTR, g.int16s([...stamp, ...stamp]));
  g.record(STRNAME, g.ascii(cellName));

  const emitRect = (gdsLayer: number, x0: number, y0: number, x1: number, y1: number) => {
    const xa = Math.round(Math.min(x0, x1) * DB_UNITS_PER_UM);
    const xb = Math.round(Math.max(x0, x1) * DB_UNITS_PER_UM);
    // y-flip into GDS space
    const ya = Math.round((layout.dieH - Math.max(y0, y1)) * DB_UNITS_PER_UM);
    const yb = Math.round((layout.dieH - Math.min(y0, y1)) * DB_UNITS_PER_UM);
    if (xb - xa < 1 || yb - ya < 1) return; // degenerate
    g.record(BOUNDARY);
    g.record(LAYER, g.int16s([gdsLayer]));
    g.record(DATATYPE, g.int16s([0]));
    // closed 5-point loop, counterclockwise
    g.record(XY, g.int32s([xa, ya, xb, ya, xb, yb, xa, yb, xa, ya]));
    g.record(ENDEL);
  };

  // die outline on layer 0 for reference
  emitRect(0, 0, 0, layout.dieW, layout.dieH);

  for (const def of MASK_LAYERS) {
    for (const r of layout.rects[def.id] ?? []) {
      emitRect(def.gds, r.x0, r.y0, r.x1, r.y1);
    }
  }

  g.record(ENDSTR);
  g.record(ENDLIB);
  return g.concat();
}

/** Human-readable run sheet listing the layer map — shipped alongside the GDS. */
export function gdsLayerMapText(layout: Layout): string {
  const lines = [
    "Virtual Fab — GDSII export layer map",
    `die: ${layout.dieW} x ${layout.dieH} um, user unit 1 um, database unit 1 nm`,
    "",
    "gds layer  purpose",
    "        0  die outline (reference only)",
  ];
  for (const def of MASK_LAYERS) {
    const n = (layout.rects[def.id] ?? []).length;
    if (n > 0) lines.push(`${String(def.gds).padStart(9)}  ${def.name} (${n} rect${n === 1 ? "" : "s"})`);
  }
  return lines.join("\n") + "\n";
}
