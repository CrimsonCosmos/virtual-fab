"use client";
// Virtual Fab — main tool component.
//
// Layout → process → device, all client-side:
//   · top: animated wafer cross-section along the A–A′ cutline + step timeline
//   · below: process recipe editor | mask layout editor | device extraction
//   · bottom: fab traveler log

import {
  PointerEvent as ReactPointerEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Layout, Recipe, Snapshot, MATERIAL_INFO, uid } from "./types";
import { runRecipe, stepLabel } from "./engine";
import { writeGds, gdsLayerMapText } from "./gds";
import { FabSession, connectFabSession, newSessionId } from "./collab";
import { drawCrossSection, mouseToWafer, pick, ViewWindow } from "./render";
import { extractDevices } from "./device";
import { fmtLen, fmtSci } from "./physics";
import { PRESETS, clonePreset } from "./presets";
import StepEditor, { STEP_CATEGORY } from "./StepEditor";
import MaskEditor from "./MaskEditor";
import DevicePanel from "./DevicePanel";
import { ProfileChart } from "./Charts";
import { runRecipeGrid } from "./grid3d";
import Chip3D from "./Chip3D";

const STORAGE_KEY = "virtual-fab-v1";
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

const getSessionId = () => {
  let id = sessionStorage.getItem("sessionId");
  if (!id) {
    id = Math.random().toString(36).substring(2) + Date.now().toString(36);
    sessionStorage.setItem("sessionId", id);
  }
  return id;
};

const trackEvent = (name: string, data?: Record<string, unknown>) => {
  try {
    fetch("/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "event",
        name,
        category: "fab",
        path: "/fab",
        sessionId: getSessionId(),
        data,
      }),
    }).catch(() => {});
  } catch {
    /* SSR / storage blocked */
  }
};

interface HoverInfo {
  px: number;
  py: number;
  text: string;
}

const cardStyle: React.CSSProperties = {
  background: "rgba(13,17,26,0.82)",
  border: "1px solid rgba(255,255,255,0.11)",
  borderRadius: 12,
  padding: "12px 14px",
  contain: "paint",
};

const h3Style: React.CSSProperties = {
  margin: "0 0 8px",
  fontSize: 13,
  letterSpacing: 0.4,
  textTransform: "uppercase",
  color: "rgba(255,255,255,0.65)",
};

export default function FabTool() {
  const initial = useMemo(() => clonePreset(PRESETS[0]), []);
  const [presetId, setPresetId] = useState<string>(PRESETS[0].id);
  const [recipe, setRecipe] = useState<Recipe>(initial.recipe);
  const [layout, setLayout] = useState<Layout>(initial.layout);
  const [hydrated, setHydrated] = useState(false);

  const [cursor, setCursor] = useState<number>(9999); // clamped to last snapshot
  const [playing, setPlaying] = useState(false);
  const [probeX, setProbeX] = useState<number>(23.5);
  const [showDoping, setShowDoping] = useState(true);
  const [showJunctions, setShowJunctions] = useState(true);
  const [tab, setTab] = useState<"devices" | "profile" | "chip3d">("devices");
  const [visited3d, setVisited3d] = useState(false);

  // ---- shared live session (PartyKit) ----
  const sessionRef = useRef<FabSession | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [peers, setPeers] = useState(1);
  const [connStatus, setConnStatus] = useState<"connecting" | "open" | "closed">("closed");
  const [copied, setCopied] = useState(false);
  const docRef = useRef({ recipe, layout, presetId });
  docRef.current = { recipe, layout, presetId };
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [highlight, setHighlight] = useState<[number, number] | null>(null);

  const joinSession = useCallback((id: string) => {
    sessionRef.current?.disconnect();
    const session = connectFabSession(id, {
      onRemoteDoc: (doc) => {
        setRecipe(doc.recipe);
        setLayout(doc.layout);
        if (typeof doc.presetId === "string") setPresetId(doc.presetId);
        setCursor(9999);
      },
      onEmptyRoom: () => {
        // first one in seeds the room with whatever we have locally
        session.push(docRef.current);
      },
      onPeers: setPeers,
      onStatus: setConnStatus,
    });
    sessionRef.current = session;
    setSessionId(id);
    const url = new URL(window.location.href);
    url.searchParams.set("s", id);
    window.history.replaceState(null, "", url.toString());
  }, []);

  const leaveSession = useCallback(() => {
    sessionRef.current?.disconnect();
    sessionRef.current = null;
    setSessionId(null);
    setPeers(1);
    setConnStatus("closed");
    const url = new URL(window.location.href);
    url.searchParams.delete("s");
    window.history.replaceState(null, "", url.toString());
  }, []);

  // ---- restore from localStorage, then auto-join a shared session from the URL ----
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s?.v === 1 && Array.isArray(s.recipe?.steps) && s.layout?.rects) {
          setPresetId(s.presetId ?? "nmos");
          setRecipe(s.recipe);
          setLayout(s.layout);
        }
      }
    } catch {
      /* ignore corrupt storage */
    }
    setHydrated(true);
    trackEvent("page_view");
    const shared = new URLSearchParams(window.location.search).get("s");
    if (shared && /^[a-z0-9]{4,32}$/.test(shared)) {
      joinSession(shared);
      trackEvent("session_join", { id: shared });
    }
    return () => sessionRef.current?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- broadcast local edits to the shared session ----
  useEffect(() => {
    if (!hydrated || !sessionId) return;
    sessionRef.current?.push({ recipe, layout, presetId });
  }, [hydrated, sessionId, recipe, layout, presetId]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, presetId, recipe, layout }));
    } catch {
      /* quota */
    }
  }, [hydrated, presetId, recipe, layout]);

  // ---- simulation ----
  const dRecipe = useDeferredValue(recipe);
  const dLayout = useDeferredValue(layout);
  const snapshots: Snapshot[] = useMemo(() => runRecipe(dRecipe, dLayout), [dRecipe, dLayout]);
  const idx = Math.min(cursor, snapshots.length - 1);
  const snap = snapshots[idx];
  const atEnd = idx === snapshots.length - 1;

  const deviceReport = useMemo(() => extractDevices(snap.state, dLayout), [snap, dLayout]);

  // 3-D chip grid is more expensive than the cutline sim, so only compute it
  // once the tab has actually been opened (then keep it live).
  const gridState = useMemo(() => {
    if (!visited3d) return null;
    return runRecipeGrid(dRecipe, dLayout, idx);
  }, [visited3d, dRecipe, dLayout, idx]);

  // ---- playback ----
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setCursor((c) => {
        const cur = Math.min(c, snapshots.length - 1);
        if (cur + 1 >= snapshots.length) {
          setPlaying(false);
          return cur;
        }
        return cur + 1;
      });
    }, 600);
    return () => clearInterval(t);
  }, [playing, snapshots.length]);

  // ---- canvas ----
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<ViewWindow | null>(null);

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (cv.width !== w * dpr || cv.height !== h * dpr) {
      cv.width = w * dpr;
      cv.height = h * dpr;
    }
    viewRef.current = drawCrossSection(cv, snap.state, {
      probeX,
      showDoping,
      showJunctions,
      highlightCols: highlight ? [highlight] : null,
    });
  }, [snap, probeX, showDoping, showJunctions, highlight]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [draw]);

  const onCanvasMove = (e: ReactPointerEvent) => {
    const cv = canvasRef.current;
    const view = viewRef.current;
    if (!cv || !view) return;
    const pos = mouseToWafer(cv, snap.state, view, e.clientX, e.clientY);
    if (!pos) {
      setHover(null);
      return;
    }
    const info = pick(snap.state, pos.xUm, pos.z);
    if (!info) {
      setHover(null);
      return;
    }
    const rect = cv.getBoundingClientRect();
    let text = `x=${pos.xUm.toFixed(1)} z=${pos.z.toFixed(2)} µm · ${info.what}`;
    if (info.doping !== null) {
      const n = info.doping;
      text += ` · ${fmtSci(Math.abs(n))} ${n >= 0 ? "n" : "p"}`;
    }
    setHover({ px: e.clientX - rect.left, py: e.clientY - rect.top, text });
  };

  // ---- actions ----
  const applyPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id) ?? PRESETS[0];
    const c = clonePreset(p);
    setPresetId(p.id);
    setRecipe(c.recipe);
    setLayout(c.layout);
    setCursor(9999);
    setProbeX(23.5);
    trackEvent("preset", { id });
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportGds = () => {
    const cell = presetId.toUpperCase().replace(/[^A-Z0-9]/g, "_");
    downloadBlob(new Blob([writeGds(layout, cell) as unknown as BlobPart], { type: "application/octet-stream" }), `virtual-fab-${presetId}.gds`);
    const traveler = [
      gdsLayerMapText(layout),
      "process traveler",
      `substrate: ${recipe.substrate.type}-type, ${recipe.substrate.conc.toExponential(1)} cm^-3`,
      "",
      ...recipe.steps.filter((rs) => rs.enabled).map((rs, i) => `${String(i + 1).padStart(3)}. ${stepLabel(rs.step)}`),
    ].join("\n");
    downloadBlob(new Blob([traveler], { type: "text/plain" }), `virtual-fab-${presetId}-traveler.txt`);
    trackEvent("export_gds");
  };

  const exportJson = () => {
    const blob = new Blob(
      [JSON.stringify({ v: 1, app: "virtual-fab", presetId, recipe, layout }, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `virtual-fab-${presetId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    trackEvent("export");
  };

  const fileRef = useRef<HTMLInputElement>(null);
  const importJson = (file: File) => {
    file.text().then((text) => {
      try {
        const s = JSON.parse(text);
        if (!Array.isArray(s.recipe?.steps) || !s.layout?.rects) throw new Error("bad shape");
        for (const rs of s.recipe.steps) if (!rs.id) rs.id = uid("st");
        setRecipe(s.recipe);
        setLayout(s.layout);
        if (typeof s.presetId === "string") setPresetId(s.presetId);
        setCursor(9999);
        trackEvent("import");
      } catch {
        alert("That file doesn't look like a Virtual Fab recipe export.");
      }
    });
  };

  const jumpToStep = (stepId: string) => {
    const i = snapshots.findIndex((s) => s.stepId === stepId);
    if (i >= 0) setCursor(i);
  };

  const preset = PRESETS.find((p) => p.id === presetId);
  const td = snap.state.thermalDt;

  return (
    <div
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") setCursor((c) => Math.min(Math.min(c, snapshots.length - 1) + 1, snapshots.length - 1));
        else if (e.key === "ArrowLeft") setCursor((c) => Math.max(Math.min(c, snapshots.length - 1) - 1, 0));
        else if (e.key === " " && (e.target as HTMLElement).tagName !== "INPUT") {
          e.preventDefault();
          setPlaying((p) => !p);
        }
      }}
      style={{ outline: "none", display: "flex", flexDirection: "column", gap: 12 }}
    >
      {/* ---------- header controls ---------- */}
      <div style={{ ...cardStyle, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <select
          value={presetId}
          onChange={(e) => applyPreset(e.target.value)}
          style={{
            background: "rgba(0,0,0,0.4)",
            color: "#fff",
            border: "1px solid rgba(255,255,255,0.2)",
            borderRadius: 7,
            padding: "6px 10px",
            fontSize: 13,
            cursor: "pointer",
            maxWidth: "100%",
          }}
        >
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id} style={{ background: "#1a1a2e" }}>
              {p.name}
            </option>
          ))}
        </select>
        <div style={{ flex: 1, minWidth: 220, fontSize: 12, color: "rgba(255,255,255,0.6)", lineHeight: 1.4 }}>
          {preset?.short}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <HeaderBtn onClick={() => applyPreset(presetId)}>reset</HeaderBtn>
          <HeaderBtn onClick={exportJson}>export</HeaderBtn>
          <HeaderBtn onClick={() => fileRef.current?.click()}>import</HeaderBtn>
          <button
            onClick={exportGds}
            title="Download the mask set as a GDSII stream file (opens in KLayout) plus a process-traveler run sheet"
            style={{
              background: "rgba(126,200,216,0.16)",
              border: "1px solid rgba(126,200,216,0.5)",
              color: "#bfe8f2",
              borderRadius: 7,
              padding: "6px 12px",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            download .gds
          </button>
          {sessionId === null ? (
            <button
              onClick={() => {
                const id = newSessionId();
                joinSession(id);
                trackEvent("session_start", { id });
              }}
              title="Start a live session: everyone with the link edits this same design, and it persists on the server"
              style={{
                background: "rgba(238,175,97,0.16)",
                border: "1px solid rgba(238,175,97,0.55)",
                color: "#ffd9a0",
                borderRadius: 7,
                padding: "6px 12px",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              share live ⇄
            </button>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importJson(f);
              e.target.value = "";
            }}
          />
        </div>
        {sessionId !== null ? (
          <div
            style={{
              width: "100%",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              padding: "7px 10px",
              borderRadius: 8,
              background: "rgba(238,175,97,0.08)",
              border: "1px solid rgba(238,175,97,0.3)",
              fontSize: 12,
              fontFamily: MONO,
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: connStatus === "open" ? "#7CFF9C" : connStatus === "connecting" ? "#eeaf61" : "#ff7a90",
                display: "inline-block",
              }}
              title={`connection: ${connStatus}`}
            />
            <span style={{ color: "#ffd9a0" }}>live session {sessionId}</span>
            <span style={{ color: "rgba(255,255,255,0.55)" }}>
              {peers} editor{peers === 1 ? "" : "s"} connected · persists on the server
            </span>
            <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
              <HeaderBtn
                onClick={() => {
                  navigator.clipboard?.writeText(window.location.href).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  });
                }}
              >
                {copied ? "copied!" : "copy link"}
              </HeaderBtn>
              <HeaderBtn onClick={leaveSession}>leave</HeaderBtn>
            </span>
          </div>
        ) : null}
        {preset && preset.talkingPoints.length > 0 ? (
          <details style={{ width: "100%", marginTop: 2 }}>
            <summary style={{ cursor: "pointer", fontSize: 12, color: "#eeaf61" }}>
              why this flow is interesting
            </summary>
            <div style={{ fontSize: 12.5, color: "rgba(255,255,255,0.75)", lineHeight: 1.55, marginTop: 6 }}>
              {preset.description}
            </div>
            <ul style={{ margin: "6px 0 2px", paddingLeft: 18 }}>
              {preset.talkingPoints.map((tp, i) => (
                <li key={i} style={{ fontSize: 12, color: "rgba(255,255,255,0.65)", lineHeight: 1.5, marginBottom: 3 }}>
                  {tp}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      {/* ---------- cross-section ---------- */}
      <div style={{ ...cardStyle, padding: "10px 12px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 6 }}>
          <h3 style={h3Style}>
            Cross-section A–A′ · after step {idx}/{snapshots.length - 1}: <span style={{ color: "#eeaf61", textTransform: "none" }}>{snap.label}</span>
          </h3>
          <span style={{ fontSize: 10.5, color: "rgba(255,255,255,0.4)", fontFamily: MONO }}>
            click canvas to move the doping probe · ←/→ steps · space plays
          </span>
        </div>

        <div ref={wrapRef} style={{ position: "relative", width: "100%", height: "min(46vw, 400px)", minHeight: 260 }}>
          <canvas
            ref={canvasRef}
            style={{ width: "100%", height: "100%", display: "block", borderRadius: 8, cursor: "crosshair" }}
            onPointerMove={onCanvasMove}
            onPointerLeave={() => setHover(null)}
            onClick={(e) => {
              const cv = canvasRef.current;
              const view = viewRef.current;
              if (!cv || !view) return;
              const pos = mouseToWafer(cv, snap.state, view, e.clientX, e.clientY);
              if (pos) {
                setProbeX(Math.round(pos.xUm * 10) / 10);
                setTab("profile");
              }
            }}
          />
          {hover ? (
            <div
              style={{
                position: "absolute",
                left: Math.min(hover.px + 12, (wrapRef.current?.clientWidth ?? 400) - 230),
                top: hover.py + 10,
                background: "rgba(5,8,14,0.92)",
                border: "1px solid rgba(255,255,255,0.2)",
                color: "rgba(255,255,255,0.9)",
                borderRadius: 6,
                padding: "3px 8px",
                fontSize: 11,
                fontFamily: MONO,
                pointerEvents: "none",
                whiteSpace: "nowrap",
              }}
            >
              {hover.text}
            </div>
          ) : null}
        </div>

        {/* timeline */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
          <button
            onClick={() => {
              if (atEnd) setCursor(0);
              setPlaying((p) => !p);
              trackEvent("play");
            }}
            style={{
              background: playing ? "rgba(238,93,108,0.25)" : "rgba(126,200,216,0.18)",
              border: `1px solid ${playing ? "rgba(238,93,108,0.6)" : "rgba(126,200,216,0.5)"}`,
              color: "#fff",
              borderRadius: 7,
              width: 62,
              padding: "5px 0",
              fontSize: 12,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            {playing ? "pause" : atEnd ? "replay" : "play"}
          </button>
          <input
            type="range"
            min={0}
            max={snapshots.length - 1}
            value={idx}
            onChange={(e) => {
              setPlaying(false);
              setCursor(parseInt(e.target.value, 10));
            }}
            style={{ flex: 1, accentColor: "#eeaf61" }}
          />
        </div>
        <div style={{ display: "flex", gap: 3, overflowX: "auto", padding: "6px 0 2px" }}>
          {snapshots.map((s, i) => {
            const rs = recipe.steps.find((r) => r.id === s.stepId);
            const color = rs ? STEP_CATEGORY[rs.step.kind].color : "#8899aa";
            return (
              <button
                key={`${s.stepId}-${i}`}
                title={`${i}: ${s.label}`}
                onClick={() => {
                  setPlaying(false);
                  setCursor(i);
                }}
                style={{
                  width: 20,
                  height: 20,
                  flexShrink: 0,
                  borderRadius: 4,
                  fontSize: 9,
                  fontFamily: MONO,
                  cursor: "pointer",
                  color: i === idx ? "#000" : "rgba(255,255,255,0.75)",
                  background: i === idx ? color : `${color}33`,
                  border: `1px solid ${i === idx ? color : "transparent"}`,
                }}
              >
                {i}
              </button>
            );
          })}
        </div>

        {/* legend + toggles + thermal budget */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", alignItems: "center", marginTop: 6, fontSize: 10.5, color: "rgba(255,255,255,0.6)" }}>
          {Object.entries(MATERIAL_INFO)
            .filter(([m]) => m !== "si")
            .map(([m, info]) => (
              <span key={m} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <span style={{ width: 9, height: 9, background: info.color, borderRadius: 2, display: "inline-block" }} />
                {info.name}
              </span>
            ))}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span style={{ width: 9, height: 9, background: "rgba(80,150,255,0.6)", borderRadius: 2 }} /> n-doped
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span style={{ width: 9, height: 9, background: "rgba(255,95,105,0.6)", borderRadius: 2 }} /> p-doped
          </span>
          <label style={{ display: "inline-flex", gap: 4, alignItems: "center", cursor: "pointer" }}>
            <input type="checkbox" checked={showDoping} onChange={(e) => setShowDoping(e.target.checked)} /> doping
          </label>
          <label style={{ display: "inline-flex", gap: 4, alignItems: "center", cursor: "pointer" }}>
            <input type="checkbox" checked={showJunctions} onChange={(e) => setShowJunctions(e.target.checked)} /> junctions
          </label>
          <span style={{ marginLeft: "auto", fontFamily: MONO }}>
            thermal budget √2Dt — B: {fmtLen(Math.sqrt(2 * td.B))} · P: {fmtLen(Math.sqrt(2 * td.P))} · As: {fmtLen(Math.sqrt(2 * td.As))}
          </span>
        </div>
      </div>

      {/* ---------- workbench ---------- */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(330px, 1fr))", gap: 12, alignItems: "start" }}>
        <div style={cardStyle}>
          <h3 style={h3Style}>Process flow · {recipe.steps.filter((s) => s.enabled).length} steps</h3>
          <StepEditor recipe={recipe} onChange={setRecipe} activeStepId={snap.stepId} onJumpTo={jumpToStep} />
        </div>

        <div style={cardStyle}>
          <h3 style={h3Style}>Mask layout (top view)</h3>
          <MaskEditor
            layout={layout}
            onChange={setLayout}
            usedLayers={[...new Set(recipe.steps.filter((s) => s.step.kind === "litho").map((s) => (s.step as { maskLayer: string }).maskLayer))]}
          />
        </div>

        <div style={cardStyle}>
          <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
            <TabBtn active={tab === "devices"} onClick={() => setTab("devices")}>
              Devices ({deviceReport.devices.length})
            </TabBtn>
            <TabBtn active={tab === "profile"} onClick={() => setTab("profile")}>
              Doping profile
            </TabBtn>
            <TabBtn
              active={tab === "chip3d"}
              onClick={() => {
                setVisited3d(true);
                setTab("chip3d");
              }}
            >
              3-D chip
            </TabBtn>
          </div>
          {tab === "devices" ? (
            <DevicePanel report={deviceReport} state={snap.state} onHover={setHighlight} />
          ) : tab === "profile" ? (
            <>
              <ProfileChart state={snap.state} probeX={probeX} />
              <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.45)", marginTop: 4 }}>
                Click anywhere on the cross-section to move the probe.
              </div>
            </>
          ) : gridState ? (
            <>
              <Chip3D grid={gridState} />
              <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.45)", marginTop: 4 }}>
                Full-chip topography from the same physics, run on a {gridState.nx}×{gridState.ny} grid — computed fresh at each timeline step.
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* ---------- fab log ---------- */}
      <details style={{ ...cardStyle }} open>
        <summary style={{ cursor: "pointer", fontSize: 13, color: "rgba(255,255,255,0.75)", letterSpacing: 0.4, textTransform: "uppercase" }}>
          Fab traveler log
        </summary>
        <div style={{ marginTop: 8, maxHeight: 260, overflowY: "auto", fontFamily: MONO, fontSize: 11.5, lineHeight: 1.55 }}>
          {snapshots.slice(0, idx + 1).map((s, i) => (
            <div key={i} style={{ opacity: i === idx ? 1 : 0.62, marginBottom: 4 }}>
              <div style={{ color: "#eeaf61" }}>
                [{String(i).padStart(2, "0")}] {s.label}
              </div>
              {s.report.map((line, j) => (
                <div key={j} style={{ color: line.startsWith("⚠") ? "#ffcf9e" : "rgba(255,255,255,0.75)", paddingLeft: 26 }}>
                  {line}
                </div>
              ))}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

function HeaderBtn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        background: "rgba(255,255,255,0.08)",
        border: "1px solid rgba(255,255,255,0.2)",
        color: "rgba(255,255,255,0.85)",
        borderRadius: 7,
        padding: "6px 12px",
        fontSize: 12,
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}

function TabBtn({ children, active, onClick }: { children: React.ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        background: active ? "rgba(126,200,216,0.18)" : "rgba(255,255,255,0.05)",
        border: `1px solid ${active ? "rgba(126,200,216,0.55)" : "rgba(255,255,255,0.12)"}`,
        color: active ? "#bfe8f2" : "rgba(255,255,255,0.65)",
        borderRadius: 7,
        padding: "5px 12px",
        fontSize: 12,
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}
