import { create } from "zustand";
import type { Room, ServerEvent, ClientEvent } from "./types";

type GameState = {
  room: Room | null;
  ws: WebSocket | null;
  connect: (roomId: string, playerId: string) => void;
  send: (evt: ClientEvent) => void;
  updateFromServer: (evt: ServerEvent) => void;
};

export const useGameStore = create<GameState>()((set, get) => ({
  room: null,
  ws: null,
  connect: (roomId, playerId) => {
    const ws = new WebSocket(
      `${location.origin.replace("http", "ws")}/ws?roomId=${roomId}&playerId=${playerId}`
    );
    ws.onmessage = (e) => {
      const evt: ServerEvent = JSON.parse(e.data);
      get().updateFromServer(evt);
    };
    set({ ws });
  },
  send: (evt) => {
    const ws = get().ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(evt));
    }
  },
  updateFromServer: (evt) => {
    if (evt.kind === "state") set({ room: evt.room });
    if (evt.kind === "state_patch") {
      // 差分適用はここで実装する
    }
    if (evt.kind === "phase_change") {
      set((s) => (s.room ? { room: { ...s.room, phase: evt.phase } } : s));
    }
    if (evt.kind === "timer") {
      set((s) =>
        s.room
          ? { room: { ...s.room, blindIndex: evt.blindIndex, blindNextAt: evt.nextAt } }
          : s
      );
    }
  },
}));
