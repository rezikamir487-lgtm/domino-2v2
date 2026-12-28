const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
const PORT = process.env.PORT || 3000;
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_, res) => res.json({ ok: true, rooms: rooms.size }));

const rooms = new Map();
const cleanName = value => String(value || '').trim().slice(0, 18) || 'لاعب';
const makeCode = () => {
  let code;
  do { code = crypto.randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(code));
  return code;
};
const shuffle = arr => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};
const newToken = () => crypto.randomBytes(16).toString('hex');
const maxHand = maxPip => Math.floor(((maxPip + 1) * (maxPip + 2) / 2) / 4);
const hostSeat = room => room.players.findIndex(Boolean);
const SEAT_GRACE_MS = 2 * 60 * 1000;
const ROOM_GRACE_MS = 10 * 60 * 1000;
const makeSet = maxPip => {
  const set = []; let id = 0;
  for (let a = 0; a <= maxPip; a++) for (let b = a; b <= maxPip; b++) set.push({ id: String(id++), a, b });
  return shuffle(set);
};
const publicRoom = room => ({
  code: room.code, hostSeat: hostSeat(room), status: room.status, rules: room.rules, yourSeat: room.players.findIndex(p => p?.id === room.viewerId),
  players: room.players.map((p, seat) => p ? { seat, name: p.name, connected: p.connected } : null),
  game: room.game ? {
    hands: room.game.hands.map((hand, seat) => hand && room.players[seat]?.id === room.viewerId ? hand : undefined),
    handCounts: room.game.hands.map(h => h?.length || 0),
    board: room.game.board, current: room.game.current, ends: room.game.ends,
    scores: room.game.scores, boneyardCount: 0,
    passes: room.game.passes, lastAction: room.game.lastAction, round: room.game.round,
    roundWinner: room.game.roundWinner, winner: room.game.winner,
    revealedHands: ['round-over','finished'].includes(room.status) && [0,1].includes(room.game.roundWinner)
      ? room.game.hands.map((hand, seat) => team(seat) !== room.game.roundWinner ? hand.map(t => ({...t})) : null)
      : [null,null,null,null]
  } : null
});
function emitRoom(room) {
  for (const p of room.players) if (p?.connected) {
    room.viewerId = p.id;
    io.to(p.id).emit('room:update', publicRoom(room));
  }
  delete room.viewerId;
}
function errorTo(socket, message) { socket.emit('app:error', message); }
function getPlayer(socket) {
  const code = socket.data.roomCode; const room = rooms.get(code);
  if (!room) return {}; const seat = room.players.findIndex(p => p?.id === socket.id);
  return { room, seat, player: room.players[seat] };
}
function startGame(room, preserveScore = false) {
  const previousScores = preserveScore && room.game ? [...room.game.scores] : [0, 0];
  const nextRound = preserveScore && room.game ? room.game.round + 1 : 1;
  const maxPip = Number(room.rules.maxPip);
  const pile = makeSet(maxPip);
  const handSize = Math.min(Number(room.rules.handSize), maxHand(maxPip));
  const hands = [[], [], [], []];
  for (let i = 0; i < handSize; i++) for (let s = 0; s < 4; s++) hands[s].push(pile.pop());
  let startSeat = 0, board = [], ends = null, lastAction = 'بدأت الجولة';
  if (preserveScore && [0,1].includes(room.game?.roundWinner)) {
    const winningTeam = room.game.roundWinner;
    const candidates = [winningTeam, winningTeam + 2];
    startSeat = candidates[Math.floor(Math.random() * candidates.length)];
    lastAction = 'الفريق الفائز يبدأ الجولة بحجر من اختياره';
  } else {
    const openerSeat = hands.findIndex(hand => hand.some(t => t.a === 6 && t.b === 6));
    if (openerSeat < 0) throw new Error('حجر 6-6 غير موجود في التوزيع');
    const openerIndex = hands[openerSeat].findIndex(t => t.a === 6 && t.b === 6);
    const opener = hands[openerSeat].splice(openerIndex, 1)[0];
    board.push({ ...opener, left: 6, right: 6 });
    ends = { left: 6, right: 6 };
    startSeat = (openerSeat + 1) % 4;
    lastAction = room.players[openerSeat].name + ' بدأ بحجر 6-6';
  }
  room.game = { hands, boneyard: [], board, ends, current: startSeat,
    scores: previousScores, passes: 0, lastAction, round: nextRound };
  room.status = 'playing'; emitRoom(room);
}
function team(seat) { return seat % 2; }
function hasMove(hand, ends) {
  if (!ends) return hand.length > 0;
  return hand.some(t => t.a === ends.left || t.b === ends.left || t.a === ends.right || t.b === ends.right);
}
function finishRound(room, winningTeam, reason) {
  const g = room.game;
  const points = g.hands.reduce((sum, hand, seat) => sum + (team(seat) === winningTeam ? 0 : hand.reduce((n, t) => n + t.a + t.b, 0)), 0);
  g.scores[winningTeam] += points;
  g.lastAction = `${reason} — الفريق ${winningTeam + 1} يضيف ${points} نقطة`;
  g.roundWinner = winningTeam;
  if (g.scores[winningTeam] >= Number(room.rules.targetScore)) {
    room.status = 'finished'; g.winner = winningTeam;
  } else {
    room.status = 'round-over'; g.roundPoints = points;
  }
}
function advance(room) { room.game.current = (room.game.current + 1) % 4; }
function maybeBlocked(room) {
  const g = room.game;
  if (g.passes >= 4) {
    const totals = [0, 0];
    g.hands.forEach((h, s) => totals[team(s)] += h.reduce((n, t) => n + t.a + t.b, 0));
    const winner = totals[0] === totals[1] ? -1 : (totals[0] < totals[1] ? 0 : 1);
    if (winner === -1) { g.lastAction = 'انتهت الجولة بالتعادل'; room.status = 'round-over'; g.roundWinner = -1; g.roundPoints = 0; }
    else finishRound(room, winner, 'أُغلقت اللعبة');
    return true;
  }
  return false;
}
function sanitizeChat(text) { return String(text || '').replace(/[<>]/g, '').trim().slice(0, 240); }

function restoreSeat(socket, room, seat) {
  const player = room.players[seat];
  clearTimeout(player.timer); clearTimeout(room.timer);
  player.id = socket.id; player.connected = true;
  socket.data.roomCode = room.code; socket.join(room.code);
  socket.emit('room:session', { code: room.code, token: player.token });
  socket.to(room.code).emit('voice:reset', { seat });
  emitRoom(room);
}
function dropPlayer(socket, leaving = false) {
  const { room, seat, player } = getPlayer(socket); if (!player) return;
  player.connected = false;
  if (room.status === 'waiting') {
    const free = () => {
      if (room.players[seat] !== player || player.connected) return;
      room.players[seat] = null;
      if (room.players.every(p => !p)) rooms.delete(room.code); else emitRoom(room);
    };
    if (leaving) { clearTimeout(player.timer); free(); }
    else player.timer = setTimeout(free, SEAT_GRACE_MS);
  }
  if (room.players.every(p => !p || !p.connected)) {
    clearTimeout(room.timer);
    room.timer = setTimeout(() => {
      if (room.players.every(p => !p || !p.connected)) rooms.delete(room.code);
    }, ROOM_GRACE_MS);
  }
  emitRoom(room);
}

io.on('connection', socket => {
  socket.use((packet, next) => { if (packet[1] === null) packet[1] = undefined; next(); });
  socket.on('room:rejoin', ({ code, token, takeover } = {}) => {
    const room = rooms.get(String(code || ''));
    const seat = room && token ? room.players.findIndex(p => p?.token === token) : -1;
    if (!room || seat < 0) return socket.emit('room:session-expired');
    if (room.players[seat].connected && !takeover) return;
    restoreSeat(socket, room, seat);
  });
  socket.on('room:leave', () => {
    const code = socket.data.roomCode; if (!code) return;
    dropPlayer(socket, true); socket.leave(code); delete socket.data.roomCode;
  });
  socket.on('room:create', ({ name, rules } = {}) => {
    const code = makeCode();
    const room = { code, hostId: socket.id, status: 'waiting', rules: {
      maxPip: [6, 9, 12].includes(Number(rules?.maxPip)) ? Number(rules.maxPip) : 6,
      handSize: Math.max(5, Math.min(12, Number(rules?.handSize) || 7)),
      targetScore: Math.max(50, Math.min(300, Number(rules?.targetScore) || 100)),
      allowDraw: false
    }, players: [null, null, null, null], game: null };
    room.rules.handSize = Math.min(room.rules.handSize, maxHand(room.rules.maxPip));
    const token = newToken();
    room.players[0] = { id: socket.id, token, name: cleanName(name), connected: true };
    rooms.set(code, room); socket.data.roomCode = code; socket.join(code);
    socket.emit('room:session', { code, token }); socket.emit('room:created', { code }); emitRoom(room);
  });
  socket.on('room:join', ({ code, name, token } = {}) => {
    code = String(code || '').trim().toUpperCase(); const room = rooms.get(code);
    if (!room) return errorTo(socket, 'رمز الغرفة غير صحيح.');
    const old = token ? room.players.findIndex(p => p?.token === token && !p.connected) : -1;
    if (old >= 0) return restoreSeat(socket, room, old);
    if (room.status !== 'waiting') return errorTo(socket, 'هذه الغرفة بدأت بالفعل.');
    if (room.players.some(p => p?.id === socket.id)) return;
    const seat = room.players.findIndex(p => !p);
    if (seat < 0) return errorTo(socket, 'الغرفة ممتلئة.');
    const newPlayerToken = newToken();
    room.players[seat] = { id: socket.id, token: newPlayerToken, name: cleanName(name), connected: true };
    clearTimeout(room.timer);
    socket.data.roomCode = code; socket.join(code);
    socket.emit('room:session', { code, token: newPlayerToken }); emitRoom(room);
  });
  socket.on('room:rules', rules => {
    const { room, seat } = getPlayer(socket); if (!room || seat < 0 || seat !== hostSeat(room) || room.status !== 'waiting') return;
    room.rules = {
      maxPip: [6, 9, 12].includes(Number(rules?.maxPip)) ? Number(rules.maxPip) : room.rules.maxPip,
      handSize: Math.max(5, Math.min(12, Number(rules?.handSize) || room.rules.handSize)),
      targetScore: Math.max(50, Math.min(300, Number(rules?.targetScore) || room.rules.targetScore)),
      allowDraw: false
    };
    room.rules.handSize = Math.min(room.rules.handSize, maxHand(room.rules.maxPip));
    emitRoom(room);
  });
  socket.on('game:start', () => {
    const { room, seat } = getPlayer(socket);
    if (!room) return errorTo(socket, 'انضم إلى غرفة أولاً.');
    if (seat !== hostSeat(room)) return errorTo(socket, 'فقط منشئ الغرفة يمكنه بدء المباراة.');
    if (room.players.some(p => !p?.connected)) return errorTo(socket, 'نحتاج أربعة لاعبين لبدء المباراة.');
    if (room.status !== 'waiting') return;
    startGame(room);
  });
  socket.on('game:play', ({ tileId, side } = {}) => {
    const { room, seat } = getPlayer(socket); if (!room || room.status !== 'playing') return;
    const g = room.game; if (g.current !== seat) return errorTo(socket, 'ليس دورك الآن.');
    const idx = g.hands[seat].findIndex(t => t.id === String(tileId)); if (idx < 0) return;
    const tile = g.hands[seat][idx]; let placed;
    if (!g.ends) {
      placed = { ...tile, left: tile.a, right: tile.b };
      g.board.push(placed); g.ends = { left: tile.a, right: tile.b };
    } else if (side === 'left') {
      if (tile.a === g.ends.left) placed = { ...tile, left: tile.b, right: tile.a };
      else if (tile.b === g.ends.left) placed = { ...tile, left: tile.a, right: tile.b };
      else return errorTo(socket, 'هذه القطعة لا تناسب الطرف الأيسر.');
      g.board.unshift(placed); g.ends.left = placed.left;
    } else if (side === 'right') {
      if (tile.a === g.ends.right) placed = { ...tile, left: tile.a, right: tile.b };
      else if (tile.b === g.ends.right) placed = { ...tile, left: tile.b, right: tile.a };
      else return errorTo(socket, 'هذه القطعة لا تناسب الطرف الأيمن.');
      g.board.push(placed); g.ends.right = placed.right;
    } else return;
    g.hands[seat].splice(idx, 1); g.passes = 0;
    g.lastAction = `${room.players[seat].name} لعب ${tile.a}|${tile.b}`;
    if (g.hands[seat].length === 0) { finishRound(room, team(seat), `${room.players[seat].name} أنهى قطعه`); emitRoom(room); return; }
    advance(room); emitRoom(room);
  });
  socket.on('game:draw', () => errorTo(socket, 'لا يوجد مخزون للسحب في مباراة أربعة لاعبين.'));
  socket.on('game:pass', () => {
    const { room, seat } = getPlayer(socket); if (!room || room.status !== 'playing') return;
    const g = room.game; if (g.current !== seat) return errorTo(socket, 'ليس دورك الآن.');
    if ((room.rules.allowDraw && g.boneyard.length) || hasMove(g.hands[seat], g.ends)) return errorTo(socket, 'لا يمكنك تمرير الدور الآن.');
    g.passes++; g.lastAction = `${room.players[seat].name} مرّر الدور`; advance(room);
    maybeBlocked(room); emitRoom(room);
  });
  socket.on('voice:signal', ({ targetSeat, payload } = {}) => {
    const { room, seat } = getPlayer(socket);
    if (!room || seat < 0 || !room.players[seat]?.connected) return;
    const target = Number(targetSeat);
    if (!Number.isInteger(target) || target < 0 || target > 3 || target === seat) return;
    const recipient = room.players[target];
    if (!recipient?.connected) return;
    // Accept only SDP descriptions or ICE candidates; relay strictly inside this private room.
    const description = payload?.description;
    const candidate = payload?.candidate;
    if (description && ['offer', 'answer'].includes(description.type) && typeof description.sdp === 'string' && description.sdp.length < 20000) {
      io.to(recipient.id).emit('voice:signal', { fromSeat: seat, payload: { description } });
    } else if (candidate && typeof candidate.candidate === 'string' && candidate.candidate.length < 2048) {
      io.to(recipient.id).emit('voice:signal', { fromSeat: seat, payload: { candidate } });
    } else {
      errorTo(socket, 'بيانات الاتصال الصوتي غير صالحة.');
    }
  });

  socket.on('chat:send', ({ text } = {}) => {
    const { room, seat } = getPlayer(socket); const message = sanitizeChat(text);
    if (!room || !message || seat < 0) return;
    io.to(room.code).emit('chat:message', { name: room.players[seat].name, seat, text: message, at: Date.now() });
  });
  socket.on('game:rematch', () => {
    const { room, seat } = getPlayer(socket);
    if (!room || seat < 0 || room.status !== 'finished') return;
    if (room.players.some(p => !p?.connected)) return errorTo(socket, 'يجب أن يكون اللاعبون الأربعة متصلين لإعادة المباراة.');
    startGame(room, false);
  });
  socket.on('game:next', () => {
    const { room, seat } = getPlayer(socket); if (!room || seat < 0 || room.status !== 'round-over') return;
    const winner = room.game.roundWinner;
    if (winner !== -1 && team(seat) !== winner) return errorTo(socket, 'الجولة التالية متاحة للفريق الفائز فقط.');
    startGame(room, true);
  });
  socket.on('disconnect', () => dropPlayer(socket));
});

server.listen(PORT, () => console.log(`Domino 2v2 running on http://localhost:${PORT}`));
