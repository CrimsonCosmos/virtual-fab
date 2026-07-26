"use client";
import Link from "next/link";
import { useState } from "react";
import FactoryFloor from "../../../components/fab/FactoryFloor";
import { stationById, StationKind } from "../../../components/fab/factoryStations";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

export default function FabFloorPage() {
  const [hover, setHover] = useState<StationKind | null>(null);
  const [selected, setSelected] = useState<StationKind | null>(null);
  const sel = selected ? stationById(selected) : null;
  const hoverStation = hover ? stationById(hover) : null;

  return (
    <div className="page">
      <header className="hero">Virtual Fab — 3-D Floor</header>

      <div className="container" style={{ maxWidth: "1500px", margin: "0 auto" }}>
        <p style={{ color: "rgba(255,255,255,0.85)", maxWidth: 900, lineHeight: 1.6, marginTop: 0 }}>
          The whole line, walked as a building: wafer lots glide on an overhead rail between the
          front-end fab bays — photolithography, diffusion furnace, ion implant, plasma etch,
          deposition, CMP, metrology — then hand off to the back-end assembly line: dicing, die
          attach, wire bonding, molding, and final test. Drag to orbit, scroll to zoom, click any
          tool for what it actually does.
        </p>

        <div
          style={{
            position: "relative",
            width: "100%",
            height: "75vh",
            minHeight: 480,
            borderRadius: 12,
            overflow: "hidden",
            border: "1px solid rgba(255,255,255,0.12)",
            background: "#0a0d14",
          }}
        >
          <FactoryFloor onHoverStation={setHover} onSelectStation={setSelected} />

          {hoverStation && !sel ? (
            <div
              style={{
                position: "absolute",
                top: 12,
                left: 12,
                fontSize: 12,
                fontFamily: MONO,
                color: "rgba(255,255,255,0.85)",
                background: "rgba(6,9,15,0.72)",
                padding: "5px 10px",
                borderRadius: 7,
                pointerEvents: "none",
              }}
            >
              {hoverStation.name} — click for details
            </div>
          ) : null}

          {!hoverStation && !sel ? (
            <div
              style={{
                position: "absolute",
                top: 12,
                left: 12,
                fontSize: 11.5,
                fontFamily: MONO,
                color: "rgba(255,255,255,0.5)",
                background: "rgba(6,9,15,0.6)",
                padding: "5px 10px",
                borderRadius: 7,
                pointerEvents: "none",
              }}
            >
              drag to orbit · scroll to zoom · click a tool
            </div>
          ) : null}

          {sel ? (
            <div
              style={{
                position: "absolute",
                top: 12,
                right: 12,
                width: "min(340px, calc(100% - 24px))",
                background: "rgba(8,11,18,0.92)",
                border: `1px solid ${sel.color}55`,
                borderRadius: 12,
                padding: "14px 16px",
                color: "rgba(255,255,255,0.9)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 600 }}>{sel.name}</div>
                  <div style={{ fontSize: 11.5, color: sel.color, fontFamily: MONO, marginTop: 2 }}>{sel.toolType}</div>
                </div>
                <button
                  onClick={() => setSelected(null)}
                  style={{
                    background: "rgba(255,255,255,0.08)",
                    border: "1px solid rgba(255,255,255,0.2)",
                    color: "rgba(255,255,255,0.7)",
                    borderRadius: 6,
                    width: 24,
                    height: 24,
                    cursor: "pointer",
                    lineHeight: 1,
                    flexShrink: 0,
                  }}
                  aria-label="Close"
                >
                  ×
                </button>
              </div>
              <div
                style={{
                  display: "inline-block",
                  marginTop: 8,
                  fontSize: 10,
                  fontFamily: MONO,
                  padding: "2px 8px",
                  borderRadius: 5,
                  background: sel.category === "frontend" ? "rgba(126,200,216,0.18)" : "rgba(238,175,97,0.18)",
                  color: sel.category === "frontend" ? "#bfe8f2" : "#ffd9a0",
                }}
              >
                {sel.category === "frontend" ? "front-end · wafer fab" : "back-end · packaging"}
              </div>
              <p style={{ fontSize: 12.5, lineHeight: 1.55, color: "rgba(255,255,255,0.75)", margin: "10px 0 0" }}>
                {sel.description}
              </p>
              {sel.linkToFab ? (
                <Link
                  href="/fab"
                  style={{
                    display: "inline-block",
                    marginTop: 10,
                    fontSize: 12,
                    fontFamily: MONO,
                    color: "#0b2530",
                    background: sel.color,
                    padding: "5px 10px",
                    borderRadius: 6,
                    textDecoration: "none",
                  }}
                >
                  Open this stage in the 2-D simulator →
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12, fontSize: 12, color: "rgba(255,255,255,0.5)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 9, height: 9, borderRadius: 2, background: "#7ec8d8", display: "inline-block" }} />
            front-end (wafer fab)
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 9, height: 9, borderRadius: 2, background: "#eeaf61", display: "inline-block" }} />
            back-end (packaging &amp; test)
          </span>
          <span>white boxes on the rail are wafer-lot carriers</span>
        </div>
      </div>

      <div className="container" style={{ maxWidth: "1500px", margin: "2rem auto 0", textAlign: "center", display: "flex", gap: 16, justifyContent: "center", flexWrap: "wrap" }}>
        <Link href="/fab" style={{ color: "#fff", textDecoration: "underline", textShadow: "0 1px 3px rgba(0,0,0,.55)" }}>
          ← Back to the 2-D process simulator
        </Link>
        <Link href="/" prefetch={false} style={{ color: "#fff", textDecoration: "underline", textShadow: "0 1px 3px rgba(0,0,0,.55)" }}>
          ← Back to home
        </Link>
      </div>
    </div>
  );
}
