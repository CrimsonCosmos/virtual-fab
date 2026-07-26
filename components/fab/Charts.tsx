"use client";
// Virtual Fab — SVG charts: 1-D doping profile at the probe, MOSFET I-V curves.

import { useState } from "react";
import { WaferState } from "./types";
import { netDoping } from "./engine";
import { IvCurves, VtcResult } from "./device";
import { fmtCurrent } from "./physics";

const AXIS = "rgba(255,255,255,0.45)";
const GRID = "rgba(255,255,255,0.09)";
const TXT = "rgba(255,255,255,0.6)";
const FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";

// ---------------------------------------------------------------------------
// Doping profile
// ---------------------------------------------------------------------------

export function ProfileChart({ state, probeX }: { state: WaferState; probeX: number }) {
  const W = 460;
  const H = 240;
  const padL = 44;
  const padR = 10;
  const padT = 12;
  const padB = 30;
  const c = Math.min(state.cols - 1, Math.max(0, Math.floor(probeX / state.dx)));
  const zSurf = state.siTop[c];
  const depthMax = 3;
  const logMin = 14;
  const logMax = 21;

  const X = (d: number) => padL + (d / depthMax) * (W - padL - padR);
  const Y = (lg: number) =>
    padT + (1 - (lg - logMin) / (logMax - logMin)) * (H - padT - padB);

  const N = 170;
  const segs: { d: string; n: boolean }[] = [];
  let cur = "";
  let curN: boolean | null = null;
  const junctions: number[] = [];
  let prevNet = 0;
  for (let i = 0; i <= N; i++) {
    const depth = (i / N) * depthMax;
    const net = netDoping(state, c, zSurf + Math.max(depth, 0.002));
    const isN = net >= 0;
    const lg = Math.min(logMax, Math.max(logMin, Math.log10(Math.abs(net) + 1)));
    const pt = `${X(depth).toFixed(1)},${Y(lg).toFixed(1)}`;
    if (curN === null || isN !== curN) {
      if (cur) segs.push({ d: cur, n: curN! });
      cur = `M${pt}`;
      curN = isN;
    } else {
      cur += ` L${pt}`;
    }
    if (i > 0 && ((prevNet > 0 && net < 0) || (prevNet < 0 && net > 0))) {
      junctions.push(depth);
    }
    prevNet = net;
  }
  if (cur && curN !== null) segs.push({ d: cur, n: curN });

  const subLg = Math.log10(state.substrate.conc);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", display: "block" }}>
      {/* grid */}
      {Array.from({ length: logMax - logMin + 1 }, (_, i) => logMin + i).map((lg) => (
        <g key={lg}>
          <line x1={padL} x2={W - padR} y1={Y(lg)} y2={Y(lg)} stroke={GRID} />
          <text x={padL - 4} y={Y(lg) + 3} fill={TXT} fontSize={8.5} fontFamily={FONT} textAnchor="end">
            1e{lg}
          </text>
        </g>
      ))}
      {[0, 0.5, 1, 1.5, 2, 2.5, 3].map((d) => (
        <g key={d}>
          <line x1={X(d)} x2={X(d)} y1={padT} y2={H - padB} stroke={GRID} />
          <text x={X(d)} y={H - padB + 12} fill={TXT} fontSize={8.5} fontFamily={FONT} textAnchor="middle">
            {d}
          </text>
        </g>
      ))}
      {/* substrate level */}
      <line x1={padL} x2={W - padR} y1={Y(subLg)} y2={Y(subLg)} stroke="rgba(255,255,255,0.25)" strokeDasharray="3 4" />
      {/* junctions */}
      {junctions.map((d, i) => (
        <g key={i}>
          <line x1={X(d)} x2={X(d)} y1={padT} y2={H - padB} stroke="rgba(238,175,97,0.75)" strokeDasharray="4 3" />
          <text x={X(d) + 3} y={padT + 10} fill="#eeaf61" fontSize={8.5} fontFamily={FONT}>
            xⱼ={d.toFixed(2)}
          </text>
        </g>
      ))}
      {/* profile segments */}
      {segs.map((s, i) => (
        <path key={i} d={s.d} fill="none" stroke={s.n ? "#6ab0ff" : "#ff7a90"} strokeWidth={1.8} />
      ))}
      <text x={(padL + W - padR) / 2} y={H - 4} fill={TXT} fontSize={9.5} fontFamily={FONT} textAnchor="middle">
        depth below Si surface (µm) — probe at x = {probeX.toFixed(1)} µm
      </text>
      <text x={11} y={padT + 8} fill={TXT} fontSize={9.5} fontFamily={FONT} transform={`rotate(-90 11 ${padT + 8})`} textAnchor="end">
        |net doping| cm⁻³
      </text>
      <g fontFamily={FONT} fontSize={9}>
        <rect x={W - 108} y={padT + 2} width={10} height={3} fill="#6ab0ff" />
        <text x={W - 94} y={padT + 7} fill={TXT}>n-type</text>
        <rect x={W - 108} y={padT + 14} width={10} height={3} fill="#ff7a90" />
        <text x={W - 94} y={padT + 19} fill={TXT}>p-type</text>
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// MOSFET I-V
// ---------------------------------------------------------------------------

const FAMILY_COLORS = ["#eeaf61", "#f4a263", "#fb9062", "#f57767", "#ee5d6c"];

export function IvChart({ curves, polarity, vth }: { curves: IvCurves; polarity: "n" | "p"; vth: number }) {
  const [logScale, setLogScale] = useState(false);
  const W = 460;
  const H = 250;
  const half = W / 2;
  const padL = 40;
  const padR = 8;
  const padT = 22;
  const padB = 30;

  const mag = (v: number) => Math.abs(v);

  // ---- Id–Vds family (left) ----
  let idMax = 1e-12;
  for (const fam of curves.idVd) for (const p of fam.points) idMax = Math.max(idMax, mag(p.id));
  for (const p of curves.idVg) idMax = Math.max(idMax, mag(p.id));
  const Xd = (v: number) => padL + (mag(v) / curves.vdd) * (half - padL - padR);
  const Yd = (i: number) => padT + (1 - mag(i) / (idMax * 1.05)) * (H - padT - padB);

  // ---- Id–Vgs (right) ----
  const logMin = -12;
  const logMax = Math.ceil(Math.log10(idMax));
  const Xg = (v: number) => half + padL + (mag(v) / curves.vdd) * (half - padL - padR);
  const YgLin = (i: number) => padT + (1 - mag(i) / (idMax * 1.05)) * (H - padT - padB);
  const YgLog = (i: number) => {
    const lg = Math.max(logMin, Math.log10(Math.max(mag(i), 1e-14)));
    return padT + (1 - (lg - logMin) / (logMax - logMin)) * (H - padT - padB);
  };
  const Yg = logScale ? YgLog : YgLin;

  const pathOf = (pts: { x: number; y: number }[]) =>
    pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  const neg = polarity === "p" ? "−" : "";

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", display: "block" }}>
        {/* left: output curves */}
        <text x={padL} y={12} fill={TXT} fontSize={10} fontFamily={FONT}>
          I_D vs {neg}V_DS
        </text>
        <rect x={padL} y={padT} width={half - padL - padR} height={H - padT - padB} fill="none" stroke={AXIS} strokeWidth={0.6} />
        {curves.idVd.map((fam, i) => (
          <path
            key={i}
            d={pathOf(fam.points.map((p) => ({ x: Xd(p.vd), y: Yd(p.id) })))}
            fill="none"
            stroke={FAMILY_COLORS[i % FAMILY_COLORS.length]}
            strokeWidth={1.6}
          />
        ))}
        {curves.idVd.map((fam, i) => {
          const last = fam.points[fam.points.length - 1];
          return (
            <text key={i} x={half - padR - 2} y={Yd(last.id) - 3} fill={FAMILY_COLORS[i % FAMILY_COLORS.length]} fontSize={8} fontFamily={FONT} textAnchor="end">
              {neg}V_G={mag(fam.vg).toFixed(1)}
            </text>
          );
        })}
        <text x={(padL + half - padR) / 2} y={H - padB + 14} fill={TXT} fontSize={9} fontFamily={FONT} textAnchor="middle">
          {neg}V_DS (V), 0 → {curves.vdd}
        </text>
        <text x={12} y={padT + 6} fill={TXT} fontSize={9} fontFamily={FONT} transform={`rotate(-90 12 ${padT + 6})`} textAnchor="end">
          |I_D| (max {fmtCurrent(idMax)})
        </text>

        {/* right: transfer curve */}
        <text x={half + padL} y={12} fill={TXT} fontSize={10} fontFamily={FONT}>
          I_D vs {neg}V_GS at {neg}V_DS={curves.vdd} {logScale ? "(log)" : "(lin)"}
        </text>
        <rect x={half + padL} y={padT} width={half - padL - padR} height={H - padT - padB} fill="none" stroke={AXIS} strokeWidth={0.6} />
        {logScale &&
          Array.from({ length: logMax - logMin + 1 }, (_, i) => logMin + i)
            .filter((lg) => lg % 2 === 0)
            .map((lg) => (
              <g key={lg}>
                <line x1={half + padL} x2={W - padR} y1={YgLog(Math.pow(10, lg))} y2={YgLog(Math.pow(10, lg))} stroke={GRID} />
                <text x={half + padL - 3} y={YgLog(Math.pow(10, lg)) + 3} fill={TXT} fontSize={7.5} fontFamily={FONT} textAnchor="end">
                  1e{lg}
                </text>
              </g>
            ))}
        <path
          d={pathOf(curves.idVg.map((p) => ({ x: Xg(p.vg), y: Yg(p.id) })))}
          fill="none"
          stroke="#7ec8d8"
          strokeWidth={1.8}
        />
        {/* Vth marker */}
        <line x1={Xg(vth)} x2={Xg(vth)} y1={padT} y2={H - padB} stroke="rgba(238,175,97,0.7)" strokeDasharray="4 3" />
        <text x={Xg(vth) + 3} y={H - padB - 6} fill="#eeaf61" fontSize={8.5} fontFamily={FONT}>
          V_T={vth.toFixed(2)}
        </text>
        <text x={half + (padL + half - padR) / 2} y={H - padB + 14} fill={TXT} fontSize={9} fontFamily={FONT} textAnchor="middle">
          {neg}V_GS (V), 0 → {curves.vdd}
        </text>
      </svg>
      <button
        onClick={() => setLogScale((v) => !v)}
        style={{
          background: "rgba(255,255,255,0.08)",
          border: "1px solid rgba(255,255,255,0.15)",
          color: "rgba(255,255,255,0.8)",
          borderRadius: 6,
          padding: "3px 10px",
          fontSize: 11,
          cursor: "pointer",
          fontFamily: FONT,
        }}
      >
        {logScale ? "linear scale" : "log scale (see subthreshold slope)"}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CMOS inverter voltage transfer curve
// ---------------------------------------------------------------------------

export function VtcChart({ vtc }: { vtc: VtcResult }) {
  const W = 460;
  const H = 260;
  const padL = 40;
  const padR = 12;
  const padT = 14;
  const padB = 32;
  const X = (v: number) => padL + (v / vtc.vdd) * (W - padL - padR);
  const Y = (v: number) => padT + (1 - v / vtc.vdd) * (H - padT - padB);

  const path = vtc.points
    .map((p, i) => `${i ? "L" : "M"}${X(p.vin).toFixed(1)},${Y(p.vout).toFixed(1)}`)
    .join(" ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", display: "block" }}>
      {[0, 1, 2, 3, 4, 5].filter((v) => v <= vtc.vdd).map((v) => (
        <g key={v}>
          <line x1={X(v)} x2={X(v)} y1={padT} y2={H - padB} stroke={GRID} />
          <line x1={padL} x2={W - padR} y1={Y(v)} y2={Y(v)} stroke={GRID} />
          <text x={X(v)} y={H - padB + 13} fill={TXT} fontSize={9} fontFamily={FONT} textAnchor="middle">{v}</text>
          <text x={padL - 5} y={Y(v) + 3} fill={TXT} fontSize={9} fontFamily={FONT} textAnchor="end">{v}</text>
        </g>
      ))}
      {/* Vout = Vin reference */}
      <line x1={X(0)} y1={Y(0)} x2={X(vtc.vdd)} y2={Y(vtc.vdd)} stroke="rgba(255,255,255,0.22)" strokeDasharray="3 4" />
      <path d={path} fill="none" stroke="#7ec8d8" strokeWidth={2.2} />
      {/* VM marker */}
      <line x1={X(vtc.vm)} x2={X(vtc.vm)} y1={padT} y2={H - padB} stroke="rgba(238,175,97,0.75)" strokeDasharray="4 3" />
      <text x={X(vtc.vm) + 4} y={padT + 11} fill="#eeaf61" fontSize={9.5} fontFamily={FONT}>
        V_M={vtc.vm.toFixed(2)} V
      </text>
      <text x={(padL + W - padR) / 2} y={H - 5} fill={TXT} fontSize={10} fontFamily={FONT} textAnchor="middle">
        V_in (V) — static transfer curve at V_DD={vtc.vdd} V
      </text>
      <text x={12} y={padT + 8} fill={TXT} fontSize={10} fontFamily={FONT} transform={`rotate(-90 12 ${padT + 8})`} textAnchor="end">
        V_out (V)
      </text>
    </svg>
  );
}
