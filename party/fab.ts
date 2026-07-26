import type * as Party from "partykit/server";

// Virtual Fab — shared design sessions.
//
// One PartyKit room per session id. The room holds the authoritative design
// document (recipe + mask layout) with a monotonically increasing revision,
// persisted to durable room storage so a session survives everyone leaving
// and coming back days later. Sync model is deliberately simple: full-document
// last-write-wins, debounced client-side — the doc is a few tens of KB and
// edits happen at human speed, so operational transforms would be overkill.

interface FabDoc {
  recipe: unknown;
  layout: unknown;
  presetId?: string;
}

interface StoredState {
  doc: FabDoc;
  rev: number;
  updatedAt: string;
}

const MAX_DOC_BYTES = 512 * 1024;

function looksLikeDoc(d: unknown): d is FabDoc {
  if (!d || typeof d !== "object") return false;
  const doc = d as { recipe?: { steps?: unknown }; layout?: { rects?: unknown } };
  return Array.isArray(doc.recipe?.steps) && typeof doc.layout?.rects === "object" && doc.layout?.rects !== null;
}

export default class FabSessionServer implements Party.Server {
  state: StoredState | null = null;
  loaded = false;

  constructor(readonly room: Party.Room) {}

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.state = (await this.room.storage.get<StoredState>("state")) ?? null;
    this.loaded = true;
  }

  peerCount(): number {
    return [...this.room.getConnections()].length;
  }

  broadcastPeers(): void {
    this.room.broadcast(JSON.stringify({ type: "peers", count: this.peerCount() }));
  }

  async onConnect(connection: Party.Connection) {
    await this.ensureLoaded();
    connection.send(
      JSON.stringify({
        type: "init",
        doc: this.state?.doc ?? null,
        rev: this.state?.rev ?? 0,
        peers: this.peerCount(),
      }),
    );
    this.broadcastPeers();
  }

  async onMessage(message: string | ArrayBuffer | ArrayBufferView, sender: Party.Connection) {
    if (typeof message !== "string" || message.length > MAX_DOC_BYTES) return;
    let parsed: { type?: string; doc?: unknown };
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }
    if (parsed.type !== "update" || !looksLikeDoc(parsed.doc)) return;

    await this.ensureLoaded();
    const rev = (this.state?.rev ?? 0) + 1;
    this.state = { doc: parsed.doc, rev, updatedAt: new Date().toISOString() };
    await this.room.storage.put("state", this.state);

    this.room.broadcast(JSON.stringify({ type: "update", doc: parsed.doc, rev }), [sender.id]);
  }

  onClose() {
    this.broadcastPeers();
  }

  onError() {
    this.broadcastPeers();
  }
}
