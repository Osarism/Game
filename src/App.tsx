import { useEffect, useMemo, useRef, useState } from "react";
import "./index.css";

type Rank = "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "T" | "J" | "Q" | "K" | "A";
type Suit = "S" | "H" | "D" | "C";
type Card = { rank: Rank; suit: Suit };
type Phase = "waiting" | "playing" | "betting" | "showdown" | "round_end" | "game_over";
type RoundStatus = "active" | "stayed" | "folded" | "busted" | "called" | "out";
type BetChoice = "call" | "fold" | null;

type Player = {
  id: string;
  name: string;
  chips: number;
  card: Card | null;
  exchangeCount: number;
  status: RoundStatus;
  betChoice: BetChoice;
  isCpu: boolean;
  eliminated: boolean;
};

type RoomState = {
  id: string;
  phase: Phase;
  blindIndex: number;
  blindInterval: number;
  blindEndsAt: number;
  pot: number;
  carryOver: number;
  resultText: string;
  players: Player[];
  eliminationOrder: string[];
};

type ServerEvent =
  | { kind: "welcome"; playerId: string; roomId: string }
  | { kind: "room_state"; room: RoomState }
  | { kind: "error"; message: string };

type ClientEvent =
  | { kind: "create_room"; name: string; roomId?: string; blindInterval: number; cpuCount: number }
  | { kind: "join_room"; name: string; roomId: string }
  | { kind: "rejoin"; roomId: string; playerId: string }
  | { kind: "action"; roomId: string; playerId: string; action: "exchange" | "stay" | "call" | "fold" | "next_round" };

const BLIND_SEQUENCE = [3, 4, 5, 6, 8, 10, 15, 20, 30, 40, 50, 60, 80, 100];

const wsUrl =
  (import.meta as ImportMeta & { env: { VITE_WS_URL?: string } }).env.VITE_WS_URL ??
  `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

function App() {
  const [view, setView] = useState<"lobby" | "room">("lobby");
  const [name, setName] = useState("");
  const [roomInput, setRoomInput] = useState("");
  const [blindInterval, setBlindInterval] = useState(5);
  const [cpuCount, setCpuCount] = useState(5);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [timer, setTimer] = useState(0);
  const [showBbAll, setShowBbAll] = useState(false);
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const canCreate = name.trim().length > 0;
  const canJoin = name.trim().length > 0 && roomInput.trim().length > 0;
  const blind = room ? BLIND_SEQUENCE[Math.min(room.blindIndex, BLIND_SEQUENCE.length - 1)] : 3;
  const selfPlayer = room?.players.find((player) => player.id === playerId);
  const isSpectator = !!selfPlayer?.eliminated;

  const ranking = useMemo(() => {
    if (!room || room.phase !== "game_over") return [];
    const champion = room.players.find((player) => !player.eliminated && player.chips > 0);
    const orderedIds = champion
      ? [champion.id, ...room.eliminationOrder.slice().reverse()]
      : room.eliminationOrder.slice().reverse();
    return orderedIds.map((id, index) => {
      const player = room.players.find((entry) => entry.id === id);
      return { rank: index + 1, name: player?.name ?? id };
    });
  }, [room]);

  useEffect(() => {
    if (!room) return;
    const update = () => {
      const diff = Math.max(0, Math.floor((room.blindEndsAt - Date.now()) / 1000));
      setTimer(diff);
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [room?.blindEndsAt, room?.blindIndex]);

  useEffect(() => {
    const storedRoom = localStorage.getItem("ip_room");
    const storedPlayer = localStorage.getItem("ip_player");
    if (!storedRoom || !storedPlayer) return;
    connectAndSend({ kind: "rejoin", roomId: storedRoom, playerId: storedPlayer });
  }, []);

  const formatTimer = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const handleMessage = (data: ServerEvent) => {
    if (data.kind === "welcome") {
      setPlayerId(data.playerId);
      localStorage.setItem("ip_player", data.playerId);
      localStorage.setItem("ip_room", data.roomId);
    }
    if (data.kind === "room_state") {
      setRoom(data.room);
      setView("room");
    }
    if (data.kind === "error") {
      setError(data.message);
    }
  };

  const connectAndSend = (payload: ClientEvent) => {
    const existing = wsRef.current;
    if (existing && existing.readyState === WebSocket.OPEN) {
      existing.send(JSON.stringify(payload));
      return;
    }
    if (connecting) return;
    setConnecting(true);
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    ws.onopen = () => {
      setConnecting(false);
      ws.send(JSON.stringify(payload));
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data) as ServerEvent;
      handleMessage(message);
    };
    ws.onclose = () => {
      setConnecting(false);
    };
    ws.onerror = () => {
      setConnecting(false);
      setError("Connection error");
    };
  };

  const sendAction = (action: "exchange" | "stay" | "call" | "fold" | "next_round") => {
    if (!room || !playerId) return;
    connectAndSend({ kind: "action", roomId: room.id, playerId, action });
  };

  const handleCreate = () => {
    if (!canCreate) return;
    connectAndSend({
      kind: "create_room",
      name: name.trim(),
      roomId: roomInput.trim() || undefined,
      blindInterval,
      cpuCount,
    });
  };

  const handleJoin = () => {
    if (!canJoin) return;
    connectAndSend({
      kind: "join_room",
      name: name.trim(),
      roomId: roomInput.trim(),
    });
  };

  const toggleMode = () => {
    setShowBbAll((prev) => !prev);
  };

  const phaseLabel = (() => {
    if (!room) return "WAITING";
    if (room.phase === "playing") return "PLAYING";
    if (room.phase === "betting") return "BETTING";
    if (room.phase === "showdown") return "SHOWDOWN";
    if (room.phase === "round_end") return "RESULT";
    if (room.phase === "game_over") return "GAME OVER";
    return "WAITING";
  })();

  const statusLabel = (status: RoundStatus) => {
    if (status === "active") return "PLAY";
    if (status === "stayed") return "STAY";
    if (status === "called") return "CALL";
    if (status === "folded") return "FOLD";
    if (status === "busted") return "BUST";
    return "OUT";
  };

  const players = room?.players ?? [];

  return (
    <div className="app">
      {view === "lobby" ? (
        <div className="panel lobby">
          <div className="panel-inner lobby-grid">
            <div className="brand">
              <div className="brand-title">INDIAN POKER</div>
              <div className="brand-sub">ROOM CREATE / JOIN</div>
            </div>

            <div className="field">
              <label htmlFor="name">NAME</label>
              <input
                id="name"
                className="input"
                placeholder="Player Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="room">ROOM ID</label>
              <input
                id="room"
                className="input"
                placeholder="Leave blank to create"
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="cpu">CPU PLAYERS</label>
              <input
                id="cpu"
                className="slider"
                type="range"
                min={1}
                max={11}
                value={cpuCount}
                onChange={(e) => setCpuCount(Number(e.target.value))}
              />
              <div className="subline">{cpuCount} players</div>
            </div>

            <div className="field">
              <label htmlFor="blind">BLIND INTERVAL</label>
              <input
                id="blind"
                className="slider"
                type="range"
                min={1}
                max={15}
                value={blindInterval}
                onChange={(e) => setBlindInterval(Number(e.target.value))}
              />
              <div className="subline">{blindInterval} min</div>
            </div>

            <div className="btn-row">
              <button type="button" className="btn primary" onClick={handleCreate} disabled={!canCreate || connecting}>
                CREATE
              </button>
              <button type="button" className="btn" onClick={handleJoin} disabled={!canJoin || connecting}>
                JOIN
              </button>
            </div>

            {error && <div className="hint">{error}</div>}
            <div className="hint">Create: NAME only. Join: NAME + ROOM ID.</div>
          </div>
        </div>
      ) : (
        <div className="room">
          <div className="room-header">
            <div>
              <div className="room-title">INDIAN POKER</div>
              <div className="subline">
                Tap card to toggle STACK / BB {isSpectator ? "| SPECTATOR MODE" : ""}
              </div>
            </div>
            <div className="room-metrics">
              <div className="metric">
                <div className="metric-label">ROOM</div>
                <div className="metric-value">#{room?.id ?? "----"}</div>
              </div>
              <div className="metric">
                <div className="metric-label">BLIND</div>
                <div className="metric-value accent">{blind}</div>
              </div>
              <div className="metric">
                <div className="metric-label">POT</div>
                <div className="metric-value accent">{room?.pot ?? 0}</div>
              </div>
              <div className="metric">
                <div className="metric-label">NEXT</div>
                <div className="metric-value">{formatTimer(timer)}</div>
              </div>
            </div>
          </div>

          <div className="room-body panel">
            <div className="panel-inner">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div className="subline">PHASE: {phaseLabel}</div>
                <div className="subline">CARRY: {room?.carryOver ?? 0}</div>
              </div>
              <div className="player-grid">
                {players.map((player) => {
                  const isBb = showBbAll;
                  const valueText = isBb ? `${(player.chips / blind).toFixed(1)} BB` : `${player.chips} CHIPS`;
                  const revealSelfCard =
                    isSpectator ||
                    room?.phase === "showdown" ||
                    room?.phase === "round_end" ||
                    room?.phase === "game_over";
                  const isSelf = player.id === playerId;
                  const cardText = isSelf
                    ? revealSelfCard
                      ? player.card?.rank ?? "--"
                      : "??"
                    : player.card?.rank ?? "--";
                  const showReady =
                    room?.phase === "betting" && player.status === "stayed" && player.betChoice !== null;
                  return (
                    <div
                      key={player.id}
                      className={`player-card ${isSelf ? "self" : ""}`}
                      onClick={toggleMode}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") toggleMode();
                      }}
                    >
                      <div className="player-head">
                        <span className="player-name">{player.name}</span>
                        <span className="player-head-right">
                          {showReady && <span className="ready-mark" aria-label="ready" />}
                          <span className={`status-pill ${player.status}`}>{statusLabel(player.status)}</span>
                        </span>
                      </div>
                      <div className="player-card-value">{cardText}</div>
                      <div className="player-meta">
                        <span className={`stack-value ${isBb ? "bb" : ""}`}>{valueText}</span>
                        <span>
                          {player.exchangeCount}/{2}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {room?.resultText && <div className="result">{room.resultText}</div>}

          <div className="room-actions">
            <button
              type="button"
              className="action-btn"
              onClick={() => sendAction("exchange")}
              disabled={
                isSpectator ||
                room?.phase !== "playing" ||
                !selfPlayer ||
                selfPlayer.status !== "active" ||
                selfPlayer.exchangeCount >= 2 ||
                selfPlayer.chips < blind
              }
            >
              EXCHANGE
            </button>
            <button
              type="button"
              className="action-btn primary"
              onClick={() => sendAction("stay")}
              disabled={isSpectator || room?.phase !== "playing" || !selfPlayer || selfPlayer.status !== "active"}
            >
              STAY
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => sendAction("call")}
              disabled={
                isSpectator ||
                room?.phase !== "betting" ||
                !selfPlayer ||
                selfPlayer.status !== "stayed" ||
                selfPlayer.chips < blind ||
                !!selfPlayer.betChoice
              }
            >
              CALL
            </button>
            <button
              type="button"
              className="action-btn danger"
              onClick={() => sendAction("fold")}
              disabled={
                isSpectator ||
                room?.phase !== "betting" ||
                !selfPlayer ||
                selfPlayer.status !== "stayed" ||
                !!selfPlayer.betChoice
              }
            >
              FOLD
            </button>
          </div>

          {room?.phase === "round_end" && (
            <div className="btn-row" style={{ width: "100%" }}>
              <button type="button" className="btn primary" onClick={() => sendAction("next_round")}>
                NEXT ROUND
              </button>
            </div>
          )}

          {room?.phase === "game_over" && (
            <div className="btn-row" style={{ width: "100%" }}>
              <button type="button" className="btn primary" onClick={() => window.location.reload()}>
                NEW GAME
              </button>
              <button type="button" className="btn" onClick={() => window.location.reload()}>
                BACK TO LOBBY
              </button>
            </div>
          )}

          {room?.phase === "game_over" && ranking.length > 0 && (
            <div className="panel" style={{ marginTop: 12 }}>
              <div className="panel-inner">
                <div className="subline" style={{ marginBottom: 8 }}>
                  FINAL RANKING
                </div>
                <div style={{ display: "grid", gap: 6 }}>
                  {ranking.map((entry) => (
                    <div key={entry.rank} className="subline">
                      {entry.rank}. {entry.name}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default App;
