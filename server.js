const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const WINS_FILE = path.join(__dirname, "wins.json");
function readWins() { try { const data = JSON.parse(fs.readFileSync(WINS_FILE, "utf8")); return Array.isArray(data) ? data : []; } catch { return []; } }
function writeWins(data) { fs.writeFileSync(WINS_FILE, JSON.stringify(data, null, 2), "utf8"); }
function findWinRecord(data, name) { return data.find(item => String(item.name).toLocaleLowerCase() === String(name).trim().toLocaleLowerCase()); }
function ensurePlayerRecord(name) { const data = readWins(); if (!findWinRecord(data, name)) { data.push({ name: String(name).trim().slice(0,18), wins: 0 }); writeWins(data); } }
function addMatchWin(name) { const data = readWins(); let record = findWinRecord(data, name); if (!record) { record = { name: String(name).trim().slice(0,18), wins: 0 }; data.push(record); } record.wins += 1; writeWins(data); return record.wins; }

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true }));

const rooms = new Map();
const socketToRoom = new Map();
const waiting = new Set();
const MAX_PLAYERS = 12;
const MIN_PLAYERS = 3;

// More players add progressively lower-ranked village/court roles.
// Scores for non-Police/Kallan roles are defaults and can be edited here.
const ROLE_POOL = [
  { id: "king", name: "King", emoji: "ð", points: 1000, rank: 1 },
  { id: "queen", name: "Queen", emoji: "ð¸", points: 750, rank: 2 },
  { id: "minister", name: "Minister", emoji: "ð", points: 500, rank: 3 },
  { id: "police", name: "Police", emoji: "ð®", points: 250, rank: 4 },
  { id: "kallan", name: "Kallan", emoji: "ð¦¹", points: 0, rank: 5 },
  { id: "commander", name: "Commander", emoji: "ð¡ï¸", points: 200, rank: 6 },
  { id: "inspector", name: "Inspector", emoji: "ð", points: 175, rank: 7 },
  { id: "guard", name: "Guard", emoji: "âï¸", points: 150, rank: 8 },
  { id: "merchant", name: "Merchant", emoji: "ðª", points: 125, rank: 9 },
  { id: "village_head", name: "Village Head", emoji: "ð¡", points: 100, rank: 10 },
  { id: "soldier", name: "Soldier", emoji: "ð¥", points: 75, rank: 11 },
  { id: "villager", name: "Villager", emoji: "ð¾", points: 50, rank: 12 }
];

function code() {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}
function cleanName(value) {
  return String(value || "Player").trim().replace(/[<>]/g, "").slice(0, 18) || "Player";
}
function roomPublic(room) {
  return {
    code: room.code, hostId: room.hostId, status: room.status, totalRounds: room.totalRounds, round: room.round,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, ready: p.ready,
      isHost: p.id === room.hostId, connected: p.connected
    })),
    maxPlayers: MAX_PLAYERS, minPlayers: MIN_PLAYERS
  };
}
function broadcastRoom(room) {
  io.to(room.code).emit("room:update", roomPublic(room));
}
function emitPrivateRole(room, player) {
  if (player.role && room.status === "playing" && !room.revealed) {
    io.to(player.id).emit("game:yourRole", {
      role: { id: player.role.id, name: player.role.name, emoji: player.role.emoji, points: player.role.points },
      round: room.round
    });
  }
}
function createRoom(socket, name, isRandom = false, totalRounds = 5) {
  let roomCode;
  do { roomCode = code(); } while (rooms.has(roomCode));
  const room = {
    code: roomCode, hostId: socket.id, players: new Map(),
    status: "lobby", round: 0, revealed: false, policeGuess: null,
    isRandom, guessTimer: null, breakTimer: null, scores: new Map(), totalRounds: Math.max(1, Math.min(30, Number(totalRounds) || 5)), matchFinished: false
  };
  rooms.set(roomCode, room);
  addPlayer(room, socket, name);
  return room;
}
function addPlayer(room, socket, name) {
  if (room.players.size >= MAX_PLAYERS || room.status !== "lobby") return false;
  const player = { id: socket.id, name: cleanName(name), ready: false, connected: true, role: null };
  ensurePlayerRecord(player.name);
  room.players.set(socket.id, player);
  if (!room.scores.has(socket.id)) room.scores.set(socket.id, 0);
  socket.join(room.code);
  socketToRoom.set(socket.id, room.code);
  return true;
}
function leaveRoom(socket, reason = "left") {
  const roomCode = socketToRoom.get(socket.id);
  if (!roomCode) return;
  const room = rooms.get(roomCode);
  socketToRoom.delete(socket.id);
  waiting.delete(socket.id);
  if (!room) return;
  room.players.delete(socket.id);
  socket.leave(roomCode);
  if (room.players.size === 0) {
    if (room.guessTimer) clearTimeout(room.guessTimer);
    if (room.breakTimer) clearTimeout(room.breakTimer);
    rooms.delete(roomCode);
    return;
  }
  if (room.hostId === socket.id) room.hostId = room.players.keys().next().value;
  // A disconnect during a live round pauses the game rather than silently changing roles.
  if (room.status === "playing" && !room.revealed) {
    if (room.guessTimer) { clearTimeout(room.guessTimer); room.guessTimer = null; }
    room.status = "paused";
    io.to(room.code).emit("game:paused", { message: "A player left. The host can start a new round after everyone is back in the lobby." });
  }
  broadcastRoom(room);
  io.to(room.code).emit("notice", `${[...room.players.values()].find(p => p.id === socket.id)?.name || "A player"} ${reason}.`);
}
function startRound(room) {
  if (room.breakTimer) { clearTimeout(room.breakTimer); room.breakTimer = null; }
  if (room.players.size < MIN_PLAYERS || room.players.size > MAX_PLAYERS) return { ok: false, error: "A game needs 3â12 players." };
  const players = [...room.players.values()];
  let roles;
  if (players.length === 3) roles = ROLE_POOL.filter(r => ["king", "police", "kallan"].includes(r.id));
  else if (players.length === 4) roles = ROLE_POOL.filter(r => ["king", "queen", "police", "kallan"].includes(r.id));
  else roles = ROLE_POOL.slice(0, players.length);
  // Randomly distribute the selected hierarchy roles.
  for (let i = roles.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [roles[i], roles[j]] = [roles[j], roles[i]];
  }
  players.forEach((p, i) => { p.role = roles[i]; p.ready = false; });
  room.round += 1;
  room.status = "playing";
  room.revealed = false;
  room.policeGuess = null;
  players.forEach(p => emitPrivateRole(room, p));
  const policePlayer = players.find(p => p.role.id === "police");
  io.to(room.code).emit("game:policePublic", { playerId: policePlayer.id, name: policePlayer.name, seconds: 20 });
  io.to(room.code).emit("game:started", { round: room.round, playerCount: players.length, totalRounds: room.totalRounds, guessSeconds: 20 });
  broadcastRoom(room);
  if (room.guessTimer) clearTimeout(room.guessTimer);
  room.guessTimer = setTimeout(() => {
    if (room.status === "playing" && !room.revealed) finishGuess(room, policePlayer.id, null, true);
  }, 20000);
  return { ok: true };
}
function finishGuess(room, policeId, targetId, timedOut = false) {
  if (room.revealed || room.status !== "playing") return { ok: false, error: "This round has already been revealed." };
  const police = room.players.get(policeId);
  const target = targetId ? room.players.get(targetId) : null;
  const thief = [...room.players.values()].find(p => p.role?.id === "kallan");
  if (!police || police.role?.id !== "police") return { ok: false, error: "Only the Police can make the guess." };
  if (!timedOut && (!target || target.id === policeId)) return { ok: false, error: "Choose another player." };
  if (!thief) return { ok: false, error: "Kallan role was not found." };
  if (room.guessTimer) { clearTimeout(room.guessTimer); room.guessTimer = null; }
  const correct = !timedOut && target.id === thief.id;
  const roundPoints = {};
  for (const p of room.players.values()) {
    if (p.role.id === "police") roundPoints[p.id] = correct ? 250 : 0;
    else if (p.role.id === "kallan") roundPoints[p.id] = correct ? 0 : 250;
    else roundPoints[p.id] = p.role.points;
  }
  for (const [id, pts] of Object.entries(roundPoints)) room.scores.set(id, (room.scores.get(id) || 0) + pts);
  room.revealed = true;
  room.status = "results";
  room.policeGuess = { policeId, targetId: target?.id || null, correct, timedOut };
  const maxScore = Math.max(...[...room.players.keys()].map(id => room.scores.get(id) || 0));
  const matchComplete = room.round >= room.totalRounds;
  const matchWinners = matchComplete ? [...room.players.values()].filter(p => (room.scores.get(p.id) || 0) === maxScore) : [];
  const winnerWins = {};
  if (matchComplete) {
    room.matchFinished = true;
    matchWinners.forEach(p => { winnerWins[p.id] = addMatchWin(p.name); });
  }
  const allWins = readWins();
  const reveal = [...room.players.values()].map(p => ({
    id: p.id, name: p.name, role: { id: p.role.id, name: p.role.name, emoji: p.role.emoji, points: p.role.points },
    roundPoints: roundPoints[p.id], totalPoints: room.scores.get(p.id) || 0,
    wins: findWinRecord(allWins, p.name)?.wins || 0
  })).sort((a, b) => b.totalPoints - a.totalPoints);
  io.to(room.code).emit("game:results", {
    correct, timedOut, policeName: police.name, guessedName: target?.name || null, kallanName: thief.name,
    reveal, round: room.round, totalRounds: room.totalRounds, matchComplete,
    matchWinners: matchWinners.map(p => ({ id: p.id, name: p.name, wins: winnerWins[p.id] })),
    breakSeconds: matchComplete ? 0 : 10
  });
  broadcastRoom(room);
  if (!matchComplete) {
    room.breakTimer = setTimeout(() => {
      if (room.status === "results" && !room.matchFinished) startRound(room);
    }, 10000);
  }
  return { ok: true };
}

io.on("connection", socket => {
  socket.on("room:create", ({ name, totalRounds } = {}, cb = () => {}) => {
    if (socketToRoom.has(socket.id)) leaveRoom(socket);
    const room = createRoom(socket, name, false, totalRounds);
    broadcastRoom(room);
    cb({ ok: true, code: room.code, room: roomPublic(room) });
  });

  socket.on("room:join", ({ name, code: roomCode } = {}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || "").trim().toUpperCase());
    if (!room) return cb({ ok: false, error: "Room not found. Check the code." });
    if (room.status !== "lobby") return cb({ ok: false, error: "This game has already started." });
    if (room.players.size >= MAX_PLAYERS) return cb({ ok: false, error: "Room is full." });
    if (socketToRoom.has(socket.id)) leaveRoom(socket);
    addPlayer(room, socket, name);
    broadcastRoom(room);
    cb({ ok: true, code: room.code, room: roomPublic(room) });
  });

  socket.on("match:join", ({ name } = {}, cb = () => {}) => {
    if (socketToRoom.has(socket.id)) leaveRoom(socket);
    // Find a random public lobby with room for this player.
    let room = [...rooms.values()].find(r => r.isRandom && r.status === "lobby" && r.players.size < MAX_PLAYERS);
    if (!room) room = createRoom(socket, name, true);
    else addPlayer(room, socket, name);
    broadcastRoom(room);
    cb({ ok: true, code: room.code, room: roomPublic(room), waiting: room.players.size < MIN_PLAYERS });
    if (room.players.size >= MIN_PLAYERS) {
      // Random rooms start when the host presses Start, allowing others to join up to 12.
      io.to(room.code).emit("notice", "Players matched. The host can start when ready.");
    }
  });

  socket.on("player:ready", ({ ready } = {}) => {
    const room = rooms.get(socketToRoom.get(socket.id));
    const player = room?.players.get(socket.id);
    if (!room || room.status !== "lobby" || !player) return;
    player.ready = !!ready;
    broadcastRoom(room);
  });

  socket.on("game:start", (_data, cb = () => {}) => {
    const room = rooms.get(socketToRoom.get(socket.id));
    if (!room) return cb({ ok: false, error: "You are not in a room." });
    if (room.hostId !== socket.id) return cb({ ok: false, error: "Only the room host can start." });
    if (room.status !== "lobby") return cb({ ok: false, error: "The room is not in the lobby." });
    const result = startRound(room);
    cb(result);
  });

  socket.on("game:guess", ({ targetId } = {}, cb = () => {}) => {
    const room = rooms.get(socketToRoom.get(socket.id));
    if (!room || room.status !== "playing") return cb({ ok: false, error: "No active round." });
    cb(finishGuess(room, socket.id, targetId));
  });

  socket.on("match:restart", (_data, cb = () => {}) => {
    const room = rooms.get(socketToRoom.get(socket.id));
    if (!room || room.hostId !== socket.id) return cb({ ok: false, error: "Only the host can restart the match." });
    if (!room.matchFinished) return cb({ ok: false, error: "The match is not finished yet." });
    if (room.breakTimer) { clearTimeout(room.breakTimer); room.breakTimer = null; }
    room.players.forEach(p => { p.role = null; p.ready = false; });
    room.scores = new Map([...room.players.keys()].map(id => [id, 0]));
    room.round = 0; room.status = "lobby"; room.revealed = false; room.matchFinished = false;
    broadcastRoom(room); cb({ ok: true });
  });

  socket.on("game:next", (_data, cb = () => {}) => {
    const room = rooms.get(socketToRoom.get(socket.id));
    if (!room || room.hostId !== socket.id) return cb({ ok: false, error: "Only the host can start the next round." });
    if (room.status !== "results") return cb({ ok: false, error: "Finish the current round first." });
    const result = startRound(room);
    cb(result);
  });

  socket.on("room:leave", () => leaveRoom(socket));
  socket.on("disconnect", () => leaveRoom(socket, "disconnected"));
});

server.listen(PORT, () => console.log(`Kallanum Policum running on port ${PORT}`));
