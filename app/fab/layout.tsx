import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Virtual Fab — Semiconductor Process Simulator",
  description:
    "Draw mask layouts, run a physics-based fab process (Deal–Grove oxidation, litho, implants, diffusion, etch), watch the wafer cross-section evolve, and extract working MOSFETs with I–V curves. All in the browser.",
  openGraph: {
    title: "Virtual Fab — Semiconductor Process Simulator",
    description:
      "Layout → process → device: a browser-based semiconductor process simulator with real first-order physics.",
  },
};

export default function FabLayout({ children }: { children: React.ReactNode }) {
  return children;
}
