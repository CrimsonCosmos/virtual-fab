// Virtual Fab — shared-session client. Wraps a PartySocket connection to the
// "fab" party (party/fab.ts). Sync model matches the server: debounced
// full-document updates, last-write-wins, revision counter for echo handling.

import PartySocket from "partysocket";
import { Layout, Recipe } from "./types";

const PARTYKIT_HOST = process.env.NEXT_PUBLIC_PARTYKIT_HOST || "localhost:1999";
const PUSH_DEBOUNCE_MS = 400;

export interface FabDoc {
  recipe: Recipe;
  layout: Layout;
  presetId?: string;
}

type ServerMessage =
  | { type: "init"; doc: FabDoc | null; rev: number; peers: number }
  | { type: "update"; doc: FabDoc; rev: number }
  | { type: "peers"; count: number };

export interface FabSession {
  id: string;
  /** Push the local doc to the room (debounced). No-op for docs we just received. */
  push: (doc: FabDoc) => void;
  disconnect: () => void;
}

export interface FabSessionCallbacks {
  /** The room already had a doc (or another peer sent one) — apply it locally. */
  onRemoteDoc: (doc: FabDoc) => void;
  /** Room was empty on join — we are the first writer, seed it with our doc. */
  onEmptyRoom: () => void;
  onPeers: (count: number) => void;
  onStatus: (status: "connecting" | "open" | "closed") => void;
}

export function newSessionId(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/O/1/l/i ambiguity
  let id = "";
  for (let i = 0; i < 8; i++) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  return id;
}

export function connectFabSession(id: string, cb: FabSessionCallbacks): FabSession {
  const socket = new PartySocket({ host: PARTYKIT_HOST, party: "fab", room: id });

  let lastReceived = ""; // serialized doc we last applied from remote — never push it back
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  cb.onStatus("connecting");
  socket.addEventListener("open", () => cb.onStatus("open"));
  socket.addEventListener("close", () => cb.onStatus("closed"));

  socket.addEventListener("message", (event: MessageEvent) => {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    switch (msg.type) {
      case "init":
        cb.onPeers(msg.peers);
        if (msg.doc) {
          lastReceived = JSON.stringify(msg.doc);
          cb.onRemoteDoc(msg.doc);
        } else {
          cb.onEmptyRoom();
        }
        break;
      case "update":
        lastReceived = JSON.stringify(msg.doc);
        cb.onRemoteDoc(msg.doc);
        break;
      case "peers":
        cb.onPeers(msg.count);
        break;
    }
  });

  const flush = () => {
    timer = null;
    if (pending === null || socket.readyState !== socket.OPEN) return;
    socket.send(`{"type":"update","doc":${pending}}`);
    pending = null;
  };

  return {
    id,
    push: (doc: FabDoc) => {
      const serialized = JSON.stringify(doc);
      if (serialized === lastReceived) return; // echo of a remote apply
      pending = serialized;
      if (!timer) timer = setTimeout(flush, PUSH_DEBOUNCE_MS);
    },
    disconnect: () => {
      if (timer) clearTimeout(timer);
      socket.close();
    },
  };
}
