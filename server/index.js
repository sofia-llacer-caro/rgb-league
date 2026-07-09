import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, '../dist');

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// Serves the Vite build output so the same service hosts both the API/socket and the client in production.
app.use(express.static(distDir));

const httpServer = createServer(app);
const io = new Server(httpServer, {
  maxHttpBufferSize: 20 * 1024 * 1024,
  cors: {
    origin: '*'
  }
});

const rooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function getRoomBySocket(socketId) {
  for (const room of rooms.values()) {
    if (room.players.some((player) => player.id === socketId)) {
      return room;
    }
  }
  return null;
}

function broadcastRoom(room) {
  io.to(room.code).emit('room-state', serializeRoom(room));
}

function serializeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    players: room.players.map((player) => ({ ...player })),
    rounds: room.rounds,
    currentRound: room.currentRound
  };
}

function computeRoundScore(answerRgb, guessRgb) {
  const distance = Math.sqrt(
    (answerRgb.r - guessRgb.r) ** 2 +
      (answerRgb.g - guessRgb.g) ** 2 +
      (answerRgb.b - guessRgb.b) ** 2
  );
  const maxDistance = Math.sqrt(3 * 255 * 255);
  const score = Math.max(0, Math.round(100 - (distance / maxDistance) * 100));
  return { distance, score };
}

io.on('connection', (socket) => {
  socket.on('create-room', ({ hostName }) => {
    const code = makeRoomCode();
    const room = {
      code,
      hostId: socket.id,
      status: 'setup',
      players: [{ id: socket.id, name: hostName || 'Host', role: 'host', totalScore: 0 }],
      rounds: [],
      currentRound: null
    };

    rooms.set(code, room);
    socket.join(code);
    socket.emit('room-created', { code, playerId: socket.id, role: 'host' });
    broadcastRoom(room);
  });

  socket.on('join-room', ({ roomCode, playerName }) => {
    const code = String(roomCode || '').toUpperCase();
    const room = rooms.get(code);

    if (!room) {
      socket.emit('room-error', { message: 'Room not found.' });
      return;
    }

    const existingPlayer = room.players.find((player) => player.id === socket.id);
    if (existingPlayer) {
      socket.join(code);
      socket.emit('joined-room', { code, playerId: socket.id, role: existingPlayer.role });
      broadcastRoom(room);
      return;
    }

    const player = {
      id: socket.id,
      name: playerName || `Player ${room.players.length + 1}`,
      role: 'player',
      totalScore: 0
    };

    room.players.push(player);
    socket.join(code);
    socket.emit('joined-room', { code, playerId: socket.id, role: 'player' });
    broadcastRoom(room);
  });

  socket.on('host-submit-round', ({ photo, point, answerRgb }) => {
    const room = getRoomBySocket(socket.id);
    if (!room || room.hostId !== socket.id) {
      return;
    }

    const roundNumber = room.rounds.length + 1;
    const round = {
      id: `${room.code}-${roundNumber}`,
      number: roundNumber,
      photo,
      point,
      answerRgb,
      revealed: false,
      guesses: [],
      createdAt: new Date().toISOString()
    };

    room.currentRound = round;
    room.rounds.push(round);
    room.status = 'guessing';
    broadcastRoom(room);
  });

  socket.on('submit-guess', ({ rgb }) => {
    const room = getRoomBySocket(socket.id);
    if (!room || !room.currentRound || room.currentRound.revealed) {
      return;
    }

    const player = room.players.find((entry) => entry.id === socket.id);
    if (!player) {
      return;
    }

    const existingGuess = room.currentRound.guesses.find((guess) => guess.playerId === socket.id);
    const guessData = {
      playerId: socket.id,
      playerName: player.name,
      rgb,
      submittedAt: new Date().toISOString()
    };

    if (existingGuess) {
      existingGuess.rgb = rgb;
      existingGuess.submittedAt = guessData.submittedAt;
    } else {
      room.currentRound.guesses.push(guessData);
    }

    broadcastRoom(room);
  });

  socket.on('reveal-round', () => {
    const room = getRoomBySocket(socket.id);
    if (!room || room.hostId !== socket.id || !room.currentRound) {
      return;
    }

    room.currentRound.revealed = true;
    room.status = 'revealed';

    room.currentRound.guesses = room.currentRound.guesses.map((guess) => {
      const result = computeRoundScore(room.currentRound.answerRgb, guess.rgb);
      return {
        ...guess,
        distance: result.distance,
        score: result.score
      };
    });

    room.currentRound.guesses.forEach((guess) => {
      const player = room.players.find((entry) => entry.id === guess.playerId);
      if (player) {
        player.totalScore += guess.score;
      }
    });

    room.players.sort((a, b) => b.totalScore - a.totalScore);
    broadcastRoom(room);
  });

  socket.on('start-next-round', () => {
    const room = getRoomBySocket(socket.id);
    if (!room || room.hostId !== socket.id) {
      return;
    }

    room.status = 'setup';
    room.currentRound = null;
    broadcastRoom(room);
  });

  socket.on('disconnect', () => {
    const room = getRoomBySocket(socket.id);
    if (!room) {
      return;
    }

    room.players = room.players.filter((player) => player.id !== socket.id);
    if (room.players.length === 0) {
      rooms.delete(room.code);
      return;
    }

    if (room.hostId === socket.id) {
      room.hostId = room.players[0]?.id || null;
      if (room.players[0]) {
        room.players[0].role = 'host';
      }
    }

    broadcastRoom(room);
  });
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => {
  console.log(`RGBLeague server listening on port ${PORT}`);
});
