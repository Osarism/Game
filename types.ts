// カードは A,K,Q,J,T,9,8,7,6,5,4,3,2
export type Card = "A"|"K"|"Q"|"J"|"T"|"9"|"8"|"7"|"6"|"5"|"4"|"3"|"2";

export type Phase = "waiting" | "exchanging" | "showdown" | "settle" | "next";

export type Player = {
  id: string;
  name: string;
  seat: number;
  chips: number;
  card: Card | null;
  exchangeCount: number;
  stayed: boolean;
  folded: boolean;
  busted: boolean;
  connected: boolean;
  lastActionAt: number;
};

export type Room = {
  id: string;
  blindSequence: number[];
  blindIndex: number;
  blindIntervalMs: number;
  blindNextAt: number;
  pot: number;
  carryOver: number;
  phase: Phase;
  deck: Card[];
  players: Player[];
  readyCount: number;
  cursor: string;
};

export type ClientEvent =
  | { kind: "ready"; requestId: string }
  | { kind: "exchange"; requestId: string; count: 1 }
  | { kind: "stay"; requestId: string }
  | { kind: "enter_showdown"; requestId: string }
  | { kind: "fold"; requestId: string }
  | { kind: "reconnect"; requestId: string; sessionId: string };

export type ServerEvent =
  | { kind: "state"; room: Room }
  | { kind: "state_patch"; diff: any; cursor: string }
  | { kind: "timer"; blindIndex: number; nextAt: number }
  | { kind: "action_result"; requestId: string; ok: boolean; error?: ErrorCode }
  | { kind: "phase_change"; phase: Phase; startsAt: number; endsAt: number }
  | { kind: "chat"; playerId: string; text: string };

export type ErrorCode =
  | "INVALID_PHASE"
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "SESSION_INVALID"
  | "EXCHANGE_LIMIT"
  | "ALREADY_STAY"
  | "ALREADY_FOLDED"
  | "BUSTED"
  | "INSUFFICIENT_CHIPS"
  | "NO_CARD";
