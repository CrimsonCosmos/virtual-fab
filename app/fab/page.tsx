"use client";
import Link from "next/link";
import FabTool from "../../components/fab/FabTool";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

export default function FabPage() {
  return (
    <div className="page">
      <header className="hero">Virtual Fab</header>

      <div className="container" style={{ maxWidth: "1420px", margin: "0 auto" }}>
        <p style={{ color: "rgba(255,255,255,0.85)", maxWidth: 900, lineHeight: 1.6, marginTop: 0 }}>
          A semiconductor fab in your browser: draw the mask layout, run the process — oxidation,
          lithography, implantation, diffusion, etch, metallization — and watch the wafer
          cross-section evolve step by step. When the flow finishes, the tool extracts the
          transistors you actually built and plots their I–V curves. All physics runs client-side.
        </p>

        <Link
          href="/fab/floor"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            marginBottom: 18,
            padding: "12px 18px",
            borderRadius: 12,
            background: "linear-gradient(120deg, rgba(126,200,216,0.16), rgba(238,175,97,0.12))",
            border: "1px solid rgba(126,200,216,0.35)",
            textDecoration: "none",
            color: "#fff",
          }}
        >
          <span style={{ fontSize: 13.5, lineHeight: 1.4 }}>
            <b style={{ color: "#7ec8d8" }}>New:</b> walk the whole fab in 3-D — wafer lots gliding between
            litho, furnace, implant, and etch bays, through dicing, wire bonding, and molding.
          </span>
          <span
            style={{
              fontFamily: MONO,
              fontSize: 12.5,
              padding: "6px 12px",
              borderRadius: 7,
              background: "#7ec8d8",
              color: "#0b2530",
              flexShrink: 0,
            }}
          >
            Open the 3-D floor →
          </span>
        </Link>

        <FabTool />

        <section
          style={{
            marginTop: 20,
            background: "rgba(13,17,26,0.82)",
            border: "1px solid rgba(255,255,255,0.11)",
            borderRadius: 12,
            padding: "16px 20px",
            color: "rgba(255,255,255,0.8)",
            fontSize: 13.5,
            lineHeight: 1.65,
          }}
        >
          <h2 style={{ fontSize: 16, margin: "0 0 10px", color: "#eeaf61" }}>What&apos;s under the hood</h2>
          <p style={{ marginTop: 0 }}>
            This is a 1.5-D process simulator: the wafer is discretized into ~500 vertical columns
            along the A–A′ cutline, masks are sampled from the 2-D layout at that line, and every
            process step transforms the column stacks with real (if first-order) models:
          </p>
          <ul style={{ paddingLeft: 20, margin: "8px 0" }}>
            <li>
              <b>Thermal oxidation</b> — Deal–Grove, <span style={{ fontFamily: MONO }}>x² + Ax = B(t+τ)</span>, with
              published (100)-Si rate constants (dry: B·exp(−1.23 eV/kT); wet: B·exp(−0.78 eV/kT)),
              the 25 nm dry-oxidation offset, 0.46× silicon consumption, nitride masking (LOCOS),
              and a smoothed bird&apos;s beak at mask edges.
            </li>
            <li>
              <b>Ion implantation</b> — Gaussian profiles at the LSS projected range (power-law fits of
              Rp, ΔRp for B, P, As), stopping through overlayers by density-scaled thickness — which is
              what makes the poly gate self-aligning.
            </li>
            <li>
              <b>Diffusion</b> — every furnace step adds 2Dt to every dopant&apos;s σ² using Arrhenius
              diffusivities (e.g. boron D₀=0.76 cm²/s, Eₐ=3.46 eV), with ~0.8× lateral spread — so gate
              oxidation after the S/D exists costs you channel length. Predeposition uses the
              solid-solubility constant-source dose Q = 2Cs√(Dt/π).
            </li>
            <li>
              <b>Etch</b> — anisotropy parameter blends vertical RIE and isotropic wet etching; the
              isotropic component undercuts the mask, which is why the garage-PMOS windows flare out.
            </li>
            <li>
              <b>Device extraction</b> — finds conductor/thin-oxide/silicon gate stacks, checks for
              opposite-type S/D, then computes V_T = V_FB + 2φ_F + γ√(2φ_F) from the <i>simulated</i>{" "}
              t_ox, body doping and Qf; L_eff subtracts the simulated lateral junction; sheet
              resistances integrate q·µ(N)·N over the actual profile.
            </li>
          </ul>
          <p style={{ marginBottom: 0, color: "rgba(255,255,255,0.55)", fontSize: 12.5 }}>
            Honest scope: demo-grade TCAD, not calibrated silicon. It ignores segregation,
            oxidation-enhanced/transient-enhanced diffusion, 2-D oxidant flow, crystal orientation
            effects and much else — the goal is to make the <i>couplings</i> between process steps
            visible and quantitatively reasonable, in a tool you can poke at live.
          </p>
        </section>
      </div>

      <div className="container" style={{ maxWidth: "1420px", margin: "2rem auto 0", textAlign: "center" }}>
        <Link href="/" prefetch={false} style={{ color: "#fff", textDecoration: "underline", textShadow: "0 1px 3px rgba(0,0,0,.55)" }}>
          ← Back to home
        </Link>
      </div>
    </div>
  );
}
