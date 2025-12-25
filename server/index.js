import http from "http";
import { WebSocketServer } from "ws";
import { randomUUID } from "crypto";

const PORT = Number(process.env.PORT || 8080);
const BLIND_SEQUENCE = [3, 4, 5, 6, 8, 10, 15, 20, 30, 40, 50, 60, 80, 100];
const MAX_EXCHANGE = 2;
const INITIAL_CHIPS = 50;
const MAX_PLAYERS = 12;
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const SUITS = ["S", "H", "D", "C"];

const rooms = new Map();

const makeDeck = () => SUITS.flatMap((suit) => RANKS.map((rank) => ({ rank, suit })));

const shuffle = (list) => {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

const rankValue = (rank) => RANKS.indexOf(rank);

const currentBlind = (room) => BLIND_SEQUENCE[Math.min(room.blindIndex, BLIND_SEQUENCE.length - 1)];

const toRoomState = (room) => ({
  id: room.id,
  phase: room.phase,
  blindIndex: room.blindIndex,
  blindInterval: room.blindInterval,
  blindEndsAt: room.blindEndsAt,
  pot: room.pot,
  carryOver: room.carryOver,
  resultText: room.resultText,
  players: room.players.map((player) => ({
    id: player.id,
    name: player.name,
    chips: player.chips,
    card: player.card,
    exchangeCount: player.exchangeCount,
    status: player.status,
    betChoice: player.betChoice,
    isCpu: player.isCpu,
    eliminated: player.eliminated,
  })),
  eliminationOrder: room.eliminationOrder,
});

const broadcastRoom = (wss, room) => {
  const payload = JSON.stringify({ kind: "room_state", room: toRoomState(room) });
  wss.clients.forEach((client) => {
    if (client.readyState !== 1) return;
    if (client.roomId !== room.id) return;
    client.send(payload);
  });
};

const applyElimination = (room) => {
  const newlyEliminated = [];
  room.players = room.players.map((player) => {
    if (player.eliminated) return player;
    if (player.chips <= 0) {
      newlyEliminated.push(player.id);
      return { ...player, eliminated: true, status: "out", betChoice: null };
    }
    return player;
  });
  if (newlyEliminated.length > 0) {
    room.eliminationOrder.push(...newlyEliminated);
  }
};

const startRound = (room) => {
  room.deck = shuffle(makeDeck());
  room.pot = room.carryOver;
  room.carryOver = 0;
  room.resultText = "";
  const blind = currentBlind(room);
  const newlyEliminated = [];
  room.players = room.players.map((player) => {
    if (player.eliminated) {
      return { ...player, status: "out", card: null, exchangeCount: 0, betChoice: null };
    }
    if (player.chips <= 0) {
      newlyEliminated.push(player.id);
      return { ...player, eliminated: true, status: "out", card: null, exchangeCount: 0, betChoice: null };
    }
    const pay = Math.min(player.chips, blind);
    const chipsAfterPay = player.chips - pay;
    room.pot += pay;
    if (chipsAfterPay <= 0) {
      newlyEliminated.push(player.id);
      return {
        ...player,
        chips: chipsAfterPay,
        eliminated: true,
        status: "out",
        card: null,
        exchangeCount: 0,
        betChoice: null,
      };
    }
    return {
      ...player,
      chips: chipsAfterPay,
      card: room.deck.pop() ?? null,
      exchangeCount: 0,
      status: "active",
      betChoice: null,
    };
  });
  if (newlyEliminated.length > 0) {
    room.eliminationOrder.push(...newlyEliminated);
  }
  room.phase = "playing";
  runCpuPlay(room);
  advancePhase(room);
};

const applyBustPenalty = (room, player) => {
  const blind = currentBlind(room);
  const penalty = Math.min(player.chips, blind);
  room.pot += penalty;
  const chipsAfter = player.chips - penalty;
  return {
    ...player,
    chips: chipsAfter,
    status: "busted",
    eliminated: false,
    betChoice: null,
  };
};

const exchangePlayer = (room, playerId) => {
  if (room.phase !== "playing") return;
  const blind = currentBlind(room);
  room.players = room.players.map((player) => {
    if (player.id !== playerId) return player;
    if (player.status !== "active" || player.exchangeCount >= MAX_EXCHANGE) return player;
    if (player.chips < blind) return player;
    const newCard = room.deck.pop() ?? null;
    if (!newCard) return player;
    const chipsAfterPay = player.chips - blind;
    room.pot += blind;
    const updated = {
      ...player,
      chips: chipsAfterPay,
      card: newCard,
      exchangeCount: player.exchangeCount + 1,
    };
    if (newCard.rank === "A") {
      return applyBustPenalty(room, updated);
    }
    return updated;
  });
  applyElimination(room);
};

const stayPlayer = (room, playerId) => {
  if (room.phase !== "playing") return;
  room.players = room.players.map((player) =>
    player.id === playerId && player.status === "active"
      ? { ...player, status: "stayed", betChoice: null }
      : player
  );
};

const chooseBet = (room, playerId, choice) => {
  if (room.phase !== "betting") return;
  room.players = room.players.map((player) => {
    if (player.id !== playerId) return player;
    if (player.status !== "stayed") return player;
    if (player.betChoice) return player;
    return { ...player, betChoice: choice };
  });
};

const runCpuPlay = (room) => {
  if (room.phase !== "playing") return;
  const blind = currentBlind(room);
  room.players = room.players.map((player) => {
    if (!player.isCpu || player.eliminated || player.status !== "active") return player;
    let chips = player.chips;
    let exchangeCount = player.exchangeCount;
    let card = player.card;
    while (exchangeCount < MAX_EXCHANGE && Math.random() < 0.4) {
      if (chips < blind) break;
      chips -= blind;
      room.pot += blind;
      const drawn = room.deck.pop();
      if (!drawn) break;
      card = drawn;
      exchangeCount += 1;
      if (drawn.rank === "A") {
        const penalty = Math.min(chips, blind);
        chips -= penalty;
        room.pot += penalty;
        return {
          ...player,
          chips,
          card,
          exchangeCount,
          status: "busted",
          eliminated: false,
          betChoice: null,
        };
      }
    }
    return {
      ...player,
      chips,
      card,
      exchangeCount,
      status: "stayed",
      betChoice: null,
    };
  });
  applyElimination(room);
};

const runCpuBetting = (room) => {
  if (room.phase !== "betting") return;
  const blind = currentBlind(room);
  room.players = room.players.map((player) => {
    if (!player.isCpu || player.eliminated) return player;
    if (player.status !== "stayed") return player;
    if (player.betChoice) return player;
    const value = player.card ? rankValue(player.card.rank) : 0;
    const shouldCall = value >= rankValue("T") || Math.random() < 0.2;
    const choice = shouldCall && player.chips >= blind ? "call" : "fold";
    return { ...player, betChoice: choice };
  });
};

const revealBetting = (room) => {
  const blind = currentBlind(room);
  room.players = room.players.map((player) => {
    if (player.eliminated || player.status !== "stayed") {
      return { ...player, betChoice: null };
    }
    const choice = player.betChoice ?? "fold";
    if (choice === "call" && player.chips >= blind) {
      room.pot += blind;
      return { ...player, chips: player.chips - blind, status: "called", betChoice: null };
    }
    return { ...player, status: "folded", betChoice: null };
  });
  applyElimination(room);
  room.phase = "showdown";
};

const resolveShowdown = (room) => {
  const contenders = room.players.filter((player) => !player.eliminated && player.status === "called");
  if (contenders.length === 0) {
    room.carryOver += room.pot;
    room.pot = 0;
    room.resultText = "NO CALLS - POT CARRIED";
    room.phase = "round_end";
    return;
  }
  const bestValue = Math.max(...contenders.map((player) => (player.card ? rankValue(player.card.rank) : 0)));
  const winners = contenders.filter(
    (player) => player.card && rankValue(player.card.rank) === bestValue
  );
  const share = Math.floor(room.pot / winners.length);
  const remainder = room.pot - share * winners.length;
  const winnerIds = winners.map((winner) => winner.id);
  room.players = room.players.map((player) =>
    winnerIds.includes(player.id) ? { ...player, chips: player.chips + share } : player
  );
  room.pot = 0;
  room.carryOver = remainder;
  room.resultText = winners.length > 1 ? "SPLIT POT" : `WINNER: ${winners[0].name.toUpperCase()}`;
  room.phase = "round_end";
};

const advancePhase = (room) => {
  if (room.phase === "playing") {
    const activeLeft = room.players.filter((p) => !p.eliminated && p.status === "active");
    if (activeLeft.length === 0) {
      room.phase = "betting";
      runCpuBetting(room);
    }
  }
  if (room.phase === "betting") {
    const eligible = room.players.filter((p) => !p.eliminated && p.status === "stayed");
    if (eligible.length === 0) {
      room.phase = "showdown";
    } else if (eligible.every((p) => p.betChoice !== null)) {
      revealBetting(room);
    }
  }
  if (room.phase === "showdown") {
    resolveShowdown(room);
  }
};

const nextRound = (room) => {
  const activePlayers = room.players.filter((player) => !player.eliminated && player.chips > 0);
  if (activePlayers.length <= 1) {
    const champion = activePlayers[0];
    room.resultText = champion ? `CHAMPION: ${champion.name.toUpperCase()}` : "NO WINNER";
    room.phase = "game_over";
    return;
  }
  startRound(room);
};

const ensureBlindTimer = (room) => {
  if (!room.blindEndsAt) {
    room.blindEndsAt = Date.now() + room.blindInterval * 60 * 1000;
  }
};

const server = http.createServer();
const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws) => {
  ws.on("message", (data) => {
    const message = JSON.parse(data.toString());
    if (message.kind === "create_room") {
      const id = message.roomId && message.roomId.trim() ? message.roomId.trim() : `${Math.floor(10000 + Math.random() * 90000)}`;
      if (rooms.has(id)) {
        ws.send(JSON.stringify({ kind: "error", message: "Room already exists" }));
        return;
      }
      const room = {
        id,
        phase: "waiting",
        blindIndex: 0,
        blindInterval: message.blindInterval,
        blindEndsAt: Date.now() + message.blindInterval * 60 * 1000,
        pot: 0,
        carryOver: 0,
        resultText: "",
        players: [],
        deck: [],
        eliminationOrder: [],
      };
      const playerId = randomUUID();
      room.players.push({
        id: playerId,
        name: message.name,
        chips: INITIAL_CHIPS,
        card: null,
        exchangeCount: 0,
        status: "active",
        betChoice: null,
        isCpu: false,
        eliminated: false,
      });
      const cpuCount = Math.min(message.cpuCount || 0, MAX_PLAYERS - 1);
      for (let i = 0; i < cpuCount; i += 1) {
        room.players.push({
          id: `cpu-${i + 1}-${id}`,
          name: `CPU-${i + 1}`,
          chips: INITIAL_CHIPS,
          card: null,
          exchangeCount: 0,
          status: "active",
          betChoice: null,
          isCpu: true,
          eliminated: false,
        });
      }
      rooms.set(id, room);
      ws.roomId = id;
      ws.playerId = playerId;
      ensureBlindTimer(room);
      startRound(room);
      ws.send(JSON.stringify({ kind: "welcome", playerId, roomId: id }));
      broadcastRoom(wss, room);
      return;
    }
    if (message.kind === "join_room") {
      const room = rooms.get(message.roomId);
      if (!room) {
        ws.send(JSON.stringify({ kind: "error", message: "Room not found" }));
        return;
      }
      const humanCount = room.players.filter((player) => !player.isCpu).length;
      if (humanCount >= MAX_PLAYERS) {
        ws.send(JSON.stringify({ kind: "error", message: "Room full" }));
        return;
      }
      const playerId = randomUUID();
      room.players.push({
        id: playerId,
        name: message.name,
        chips: INITIAL_CHIPS,
        card: null,
        exchangeCount: 0,
        status: "active",
        betChoice: null,
        isCpu: false,
        eliminated: false,
      });
      ws.roomId = room.id;
      ws.playerId = playerId;
      ws.send(JSON.stringify({ kind: "welcome", playerId, roomId: room.id }));
      broadcastRoom(wss, room);
      return;
    }
    if (message.kind === "rejoin") {
      const room = rooms.get(message.roomId);
      if (!room) {
        ws.send(JSON.stringify({ kind: "error", message: "Room not found" }));
        return;
      }
      const player = room.players.find((entry) => entry.id === message.playerId);
      if (!player) {
        ws.send(JSON.stringify({ kind: "error", message: "Player not found" }));
        return;
      }
      ws.roomId = room.id;
      ws.playerId = player.id;
      ws.send(JSON.stringify({ kind: "welcome", playerId: player.id, roomId: room.id }));
      ws.send(JSON.stringify({ kind: "room_state", room: toRoomState(room) }));
      return;
    }
    if (message.kind === "action") {
      const room = rooms.get(message.roomId);
      if (!room) {
        ws.send(JSON.stringify({ kind: "error", message: "Room not found" }));
        return;
      }
      if (message.playerId !== ws.playerId) {
        ws.send(JSON.stringify({ kind: "error", message: "Invalid player" }));
        return;
      }
      if (message.action === "exchange") {
        exchangePlayer(room, message.playerId);
      }
      if (message.action === "stay") {
        stayPlayer(room, message.playerId);
      }
      if (message.action === "call") {
        chooseBet(room, message.playerId, "call");
      }
      if (message.action === "fold") {
        chooseBet(room, message.playerId, "fold");
      }
      if (message.action === "next_round") {
        nextRound(room);
      }
      advancePhase(room);
      broadcastRoom(wss, room);
      return;
    }
  });
});

setInterval(() => {
  const now = Date.now();
  rooms.forEach((room) => {
    if (room.phase === "game_over") return;
    if (now >= room.blindEndsAt) {
      room.blindIndex = Math.min(room.blindIndex + 1, BLIND_SEQUENCE.length - 1);
      room.blindEndsAt = now + room.blindInterval * 60 * 1000;
      broadcastRoom(wss, room);
    }
  });
}, 1000);

server.listen(PORT, () => {
  console.log(`ws server running on ${PORT}`);
});
