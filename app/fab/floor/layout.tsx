import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Virtual Fab — 3-D Cleanroom Floor",
  description:
    "Walk a stylized 3-D semiconductor fab: wafer lots gliding between litho, furnace, implant, and etch bays, through dicing, wire bonding, and molding on the packaging line.",
  openGraph: {
    title: "Virtual Fab — 3-D Cleanroom Floor",
    description: "A walkable 3-D fab floor — front-end wafer fabrication through back-end packaging and test.",
  },
};

export default function FabFloorLayout({ children }: { children: React.ReactNode }) {
  return children;
}
