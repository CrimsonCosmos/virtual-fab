"use client";
// Virtual Fab — extracted-device report panel.

import { useMemo, useState } from "react";
import { DeviceReport, ExtractedDevice, MosfetDevice, inverterVtc, mosCurves } from "./device";
import { fmtLen, fmtSci } from "./physics";
import { IvChart, VtcChart } from "./Charts";
import { WaferState } from "./types";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, fontFamily: MONO, padding: "1.5px 0" }}>
      <span style={{ color: "rgba(255,255,255,0.55)" }}>{k}</span>
      <span style={{ color: "rgba(255,255,255,0.92)" }}>{v}</span>
    </div>
  );
}

function devTitle(d: ExtractedDevice, dx: number): string {
  const span = `x ${(d.c0 * dx).toFixed(0)}–${((d.c1 + 1) * dx).toFixed(0)} µm`;
  if (d.kind === "mosfet") return `${d.polarity.toUpperCase()}MOS (${d.gateMat} gate) · ${span}`;
  if (d.kind === "moscap") return `MOS capacitor · ${span}`;
  return `${d.type}${d.peak > 1e19 ? "⁺" : ""} diffusion · ${span}`;
}

function MosfetCard({ dev, dx }: { dev: MosfetDevice; dx: number }) {
  const curves = useMemo(() => mosCurves(dev), [dev]);
  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "4px 0 6px" }}>
        <span style={{ fontSize: 26, fontWeight: 700, color: dev.punchThrough ? "#ff7a90" : "#7ec8d8", fontFamily: MONO }}>
          V_T = {dev.derived.vth.toFixed(2)} V
        </span>
        {dev.punchThrough ? (
          <span style={{ fontSize: 11, color: "#ff7a90" }}>channel shorted!</span>
        ) : null}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 16 }}>
        <div>
          <Row k="t_ox (under gate)" v={fmtLen(dev.toxUm)} />
          <Row k="L drawn / L eff" v={`${dev.lDrawn.toFixed(2)} / ${dev.lEff.toFixed(2)} µm`} />
          <Row k="W (from layout)" v={`${dev.wUm.toFixed(1)} µm`} />
          <Row k="body doping" v={`${fmtSci(dev.bodyDoping)} cm⁻³`} />
        </div>
        <div>
          <Row k="S/D junction xⱼ" v={dev.sdXj ? fmtLen(dev.sdXj) : "—"} />
          <Row k="C_ox" v={`${(dev.derived.cox * 1e15 * 1e-8).toFixed(2)} fF/µm²`} />
          <Row k="subthreshold" v={`${dev.derived.ss.toFixed(0)} mV/dec`} />
          <Row k="V_FB" v={`${dev.derived.vfb.toFixed(2)} V`} />
        </div>
      </div>
      {!dev.sdContacted ? (
        <div style={{ fontSize: 11, color: "#eeaf61", marginTop: 4 }}>⚠ S/D not contacted by metal</div>
      ) : null}
      <div style={{ marginTop: 8 }}>
        <IvChart curves={curves} polarity={dev.polarity} vth={dev.derived.vth} />
      </div>
    </>
  );
}

export default function DevicePanel({
  report,
  state,
  onHover,
}: {
  report: DeviceReport;
  state: WaferState;
  onHover: (extent: [number, number] | null) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const dx = state.dx;

  const mosfets = report.devices.filter((d) => d.kind === "mosfet");
  // default to the first transistor; fall back to the first device
  const firstMosfet = report.devices.findIndex((d) => d.kind === "mosfet");
  const openIdx = open ?? (firstMosfet >= 0 ? firstMosfet : 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {report.notes.map((n, i) => (
        <div
          key={i}
          style={{
            fontSize: 11.5,
            lineHeight: 1.45,
            color: n.startsWith("⚠") ? "#ffcf9e" : "rgba(255,255,255,0.65)",
            background: "rgba(238,175,97,0.07)",
            border: "1px solid rgba(238,175,97,0.2)",
            borderRadius: 7,
            padding: "6px 9px",
          }}
        >
          {n}
        </div>
      ))}

      {report.devices.length === 0 ? (
        <div style={{ fontSize: 12, color: "rgba(255,255,255,0.5)", padding: "12px 4px" }}>
          Nothing electrically interesting yet — run more of the flow.
        </div>
      ) : null}

      {report.devices.map((d, i) => {
        const isOpen = openIdx === i;
        return (
          <div
            key={i}
            onPointerEnter={() => onHover([d.c0, d.c1])}
            onPointerLeave={() => onHover(null)}
            style={{
              border: "1px solid rgba(255,255,255,0.11)",
              borderRadius: 8,
              background: "rgba(255,255,255,0.03)",
              padding: "7px 10px",
            }}
          >
            <button
              onClick={() => setOpen(isOpen ? -1 : i)}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                cursor: "pointer",
                fontSize: 12.5,
                color: "rgba(255,255,255,0.9)",
                fontFamily: MONO,
                background: "none",
                border: "none",
                padding: 0,
                width: "100%",
                textAlign: "left",
              }}
            >
              <span>{devTitle(d, dx)}</span>
              <span style={{ opacity: 0.5, fontSize: 11 }}>{isOpen ? "▾" : "▸"}</span>
            </button>
            {isOpen ? (
              <div style={{ marginTop: 4 }}>
                {d.kind === "mosfet" ? (
                  <MosfetCard dev={d} dx={dx} />
                ) : d.kind === "moscap" ? (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 16 }}>
                    <div>
                      <Row k="t_ox" v={fmtLen(d.toxUm)} />
                      <Row k="C″" v={`${d.capFfPerUm2.toFixed(2)} fF/µm²`} />
                    </div>
                    <div>
                      <Row k="C total (layout W)" v={`${d.totalFf.toFixed(0)} fF`} />
                      <Row k="V_FB" v={`${d.vfb.toFixed(2)} V`} />
                    </div>
                  </div>
                ) : (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 16 }}>
                    <div>
                      <Row k="sheet ρ" v={`${d.rs < 10000 ? d.rs.toFixed(0) : fmtSci(d.rs)} Ω/□`} />
                      <Row k="junction xⱼ" v={d.xj ? fmtLen(d.xj) : "—"} />
                    </div>
                    <div>
                      <Row k="peak conc" v={`${fmtSci(d.peak)} cm⁻³`} />
                      <Row k="length" v={`${((d.c1 - d.c0 + 1) * dx).toFixed(1)} µm`} />
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        );
      })}

      <InverterCard mosfets={mosfets as MosfetDevice[]} />

      {mosfets.length > 0 ? (
        <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.4)", lineHeight: 1.5 }}>
          Square-law + subthreshold model from extracted t_ox, body doping, L_eff and Qf.
          Hover a device to highlight it on the cross-section.
        </div>
      ) : null}
    </div>
  );
}

function InverterCard({ mosfets }: { mosfets: MosfetDevice[] }) {
  const nmos = mosfets.find((m) => m.polarity === "n" && !m.punchThrough);
  const pmos = mosfets.find((m) => m.polarity === "p" && !m.punchThrough);
  const vtc = useMemo(() => (nmos && pmos ? inverterVtc(nmos, pmos, 5) : null), [nmos, pmos]);
  if (!vtc || !nmos || !pmos) return null;
  return (
    <div
      style={{
        border: "1px solid rgba(126,200,216,0.35)",
        borderRadius: 8,
        background: "rgba(126,200,216,0.06)",
        padding: "8px 10px",
      }}
    >
      <div style={{ fontSize: 12.5, color: "#bfe8f2", fontFamily: MONO, marginBottom: 4 }}>
        ⚡ CMOS pair detected — inverter transfer curve
      </div>
      <div style={{ fontSize: 11, color: "rgba(255,255,255,0.6)", lineHeight: 1.5, marginBottom: 6 }}>
        Solved from the two extracted devices: NMOS V_T={nmos.derived.vth.toFixed(2)} V,
        PMOS V_T={pmos.derived.vth.toFixed(2)} V. Switching threshold V_M={vtc.vm.toFixed(2)} V.
      </div>
      <VtcChart vtc={vtc} />
    </div>
  );
}
