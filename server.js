
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 8080;

app.use(express.static(path.join(__dirname, 'dist')));

// Serve index.html for all routes (SPA)
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

// Game State
const rooms = new Map();
const CARDS_DB = [
  { name: 'Владычица Тьмы', power: 20, description: 'Забирает 15 очков у всех', type: 'character' },
  { name: 'Падший Ангел', power: 18, description: 'Все сбрасывают 3 карты', type: 'character' },
  { name: 'Инкуб', power: 12, description: 'Крадет 2 карты соперника', type: 'character' },
  { name: 'Суккуб', power: 11, description: 'Цель пропускает 2 хода', type: 'character' },
  { name: 'Кровавая Мэри', power: 15, description: 'Риск: +15 или -15', type: 'special' },
  { name: 'Экстаз', power: 20, description: '+20 очков', type: 'special' },
  { name: 'Предательство', power: 0, description: 'Забирает 10 очков у лидера', type: 'action' },
  { name: 'Джокер', power: 30, description: 'Победа или поражение', type: 'special' },
  { name: 'Проклятие', power: -5, description: 'Цель теряет 5 очков', type: 'curse' },
  { name: 'Благословение', power: 10, description: '+10 очков и защита', type: 'blessing' },
  { name: 'Конец Света', power: 0, description: 'Все теряют половину', type: 'event' },
  { name: 'Оргия', power: 5, description: 'Все берут 3 карты', type: 'event' }
];

function createDeck() {
  return CARDS_DB.map((c, i) => ({ 
    ...c, 
    id: uuidv4(),
    image: `https://images.unsplash.com/photo-${1500000000000 + i}?w=400&h=600&fit=crop`
  })).sort(() => Math.random() - 0.5);
}

io.on('connection', (socket) => {
  console.log('🎮 Player connected:', socket.id);

  socket.on('createRoom', ({ playerName, avatar, gameMode }) => {
    const roomId = Math.random().toString(36).substring(2, 8).toUpperCase();
    const player = {
      id: socket.id,
      name: playerName || 'Player',
      avatar: avatar || 'https://img01.rl0.ru/afisha/1500x-/daily.afisha.ru/uploads/images/3/1a/31ae6f02aadd4006bbc661f2dc941c81.jpg',
      points: 0,
      hand: [],
      isHost: true,
      isBot: false
    };
    
    rooms.set(roomId, {
      id: roomId,
      players: [player],
      status: 'lobby',
      deck: [],
      table: [],
      turn: 0,
      round: 1,
      gameMode: gameMode || 'classic',
      logs: []
    });

    socket.join(roomId);
    socket.emit('roomCreated', { roomId, room: rooms.get(roomId), player, playerId: socket.id });
    console.log(`🏠 Room created: ${roomId} by ${playerName}`);
  });

  socket.on('joinRoom', ({ roomId, playerName, avatar }) => {
    const room = rooms.get(roomId);
    if (!room) {
      return socket.emit('error', { message: 'Room not found' });
    }
    if (room.status !== 'lobby') {
      return socket.emit('error', { message: 'Game already started' });
    }
    
    const player = {
      id: socket.id,
      name: playerName || 'Player',
      avatar: avatar || 'https://img01.rl0.ru/afisha/1500x-/daily.afisha.ru/uploads/images/3/1a/31ae6f02aadd4006bbc661f2dc941c81.jpg',
      points: 0,
      hand: [],
      isHost: false,
      isBot: false
    };

    room.players.push(player);
    socket.join(roomId);
    io.to(roomId).emit('playerJoined', { player, room });
    socket.emit('joinedRoom', { room, player, playerId: socket.id });
    console.log(`👤 ${playerName} joined room ${roomId}`);
  });

  socket.on('addBot', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    
    const botNames = ['Владычица', 'Демон', 'Суккуб', 'Инкуб', 'Кровавая Мэри', 'Жнец'];
    const bot = {
      id: uuidv4(),
      name: botNames[Math.floor(Math.random() * botNames.length)],
      avatar: 'https://images.unsplash.com/photo-1509248961158-e54f6934749c?w=200&fit=crop',
      points: 0,
      hand: [],
      isHost: false,
      isBot: true
    };
    
    room.players.push(bot);
    io.to(roomId).emit('playerJoined', { player: bot, room });
    console.log(`🤖 Bot ${bot.name} added to room ${roomId}`);
  });

  socket.on('startGame', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    if (socket.id !== room.players[0].id) {
      return socket.emit('error', { message: 'Only host can start' });
    }

    room.status = 'playing';
    room.deck = createDeck();
    room.table = [];
    room.turn = 0;

    // Deal 5 cards to each player
    room.players.forEach(player => {
      player.hand = room.deck.splice(0, 5);
      player.points = 0;
    });

    io.to(roomId).emit('gameStarted', { 
      room, 
      players: room.players,
      deckCount: room.deck.length
    });
    
    room.logs.push({ text: 'Game started!', type: 'info' });
    console.log(`🎲 Game started in room ${roomId}`);
  });

  socket.on('playCard', ({ roomId, playerId, cardId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    
    const player = room.players.find(p => p.id === playerId);
    if (!player) return;
    
    const card = player.hand.find(c => c.id === cardId);
    if (!card) return;

    // Remove card from hand
    player.hand = player.hand.filter(c => c.id !== cardId);
    player.points = Math.max(0, player.points + card.power);
    
    // Add to table
    room.table.push({ ...card, playedBy: playerId });

    // Special card effects
    if (card.name === 'Джокер') {
      if (Math.random() > 0.5) {
        player.points = 100;
        room.logs.push({ text: `${player.name} got INSTANT WIN!`, type: 'win' });
      } else {
        player.points = 0;
        room.logs.push({ text: `${player.name} got INSTANT LOSS!`, type: 'action' });
      }
    }

    room.logs.push({ text: `${player.name} played ${card.name} (${card.power})`, type: 'action' });

    // Check win condition
    if (player.points >= 30) {
      room.status = 'finished';
      io.to(roomId).emit('gameWon', { winner: player, room });
      return;
    }

    // Next turn
    room.turn = (room.turn + 1) % room.players.length;
    
    io.to(roomId).emit('cardPlayed', { 
      card, 
      playedBy: playerId, 
      playerName: player.name,
      tableCards: room.table,
      players: room.players,
      turn: room.turn
    });

    // Bot turn
    const currentPlayer = room.players[room.turn];
    if (currentPlayer.isBot) {
      setTimeout(() => botPlay(room, currentPlayer), 1500);
    }
  });

  socket.on('drawCard', ({ roomId, playerId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    
    const player = room.players.find(p => p.id === playerId);
    if (!player) return;

    if (room.deck.length === 0) {
      // Reshuffle table cards
      if (room.table.length > 0) {
        room.deck = room.table.sort(() => Math.random() - 0.5);
        room.table = [];
        room.logs.push({ text: 'Deck reshuffled from table', type: 'info' });
      } else {
        return;
      }
    }

    const card = room.deck.pop();
    player.hand.push(card);
    
    io.to(roomId).emit('cardDrawn', { 
      card, 
      playerId, 
      hand: player.hand,
      deckCount: room.deck.length
    });

    // Next turn
    room.turn = (room.turn + 1) % room.players.length;
    io.to(roomId).emit('nextTurn', { turn: room.turn, currentPlayer: room.players[room.turn] });

    // Bot turn
    const currentPlayer = room.players[room.turn];
    if (currentPlayer.isBot) {
      setTimeout(() => botPlay(room, currentPlayer), 1500);
    }
  });

  socket.on('chatMessage', ({ roomId, playerId, message }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    
    const player = room.players.find(p => p.id === playerId);
    if (!player) return;

    room.logs.push({ text: `${player.name}: ${message}`, type: 'chat' });
    io.to(roomId).emit('chatMessage', { 
      playerId, 
      playerName: player.name, 
      message,
      timestamp: Date.now()
    });
  });

  socket.on('sendReaction', ({ roomId, playerId, emoji }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    
    const player = room.players.find(p => p.id === playerId);
    if (!player) return;

    io.to(roomId).emit('playerReaction', { 
      playerId, 
      playerName: player.name, 
      emoji 
    });
  });

  socket.on('getRooms', () => {
    const publicRooms = Array.from(rooms.values())
      .filter(r => r.status === 'lobby')
      .map(r => ({
        id: r.id,
        playerCount: r.players.length,
        gameMode: r.gameMode
      }));
    socket.emit('roomsList', publicRooms);
  });

  socket.on('disconnect', () => {
    console.log('❌ Player disconnected:', socket.id);
    
    rooms.forEach((room, roomId) => {
      const playerIndex = room.players.findIndex(p => p.id === socket.id);
      if (playerIndex !== -1) {
        if (playerIndex === 0) {
          // Host left, remove room
          rooms.delete(roomId);
          io.to(roomId).emit('roomClosed', { roomId });
        } else {
          room.players.splice(playerIndex, 1);
          io.to(roomId).emit('playerLeft', { playerId: socket.id, room });
        }
      }
    });
  });
});

function botPlay(room, bot) {
  if (!bot.hand || bot.hand.length === 0) {
    socket.emit('drawCard', { roomId: room.id, playerId: bot.id });
    return;
  }

  // Bot AI: play highest power card
  const bestCard = [...bot.hand].sort((a, b) => b.power - a.power)[0];
  
  // Find socket for bot (if exists in room)
  const roomSockets = io.sockets.adapter.rooms.get(room.id);
  if (roomSockets) {
    roomSockets.forEach(socketId => {
      const socket = io.sockets.sockets.get(socketId);
      if (socket) {
        socket.emit('botPlaying', { botId: bot.id, botName: bot.name });
      }
    });
  }

  // Simulate card play
  bot.hand = bot.hand.filter(c => c.id !== bestCard.id);
  bot.points = Math.max(0, bot.points + bestCard.power);
  room.table.push({ ...bestCard, playedBy: bot.id });
  room.logs.push({ text: `${bot.name} played ${bestCard.name}`, type: 'action' });

  if (bot.points >= 30) {
    room.status = 'finished';
    io.to(room.id).emit('gameWon', { winner: bot, room });
    return;
  }

  room.turn = (room.turn + 1) % room.players.length;
  
  io.to(room.id).emit('cardPlayed', { 
    card: bestCard, 
    playedBy: bot.id, 
    playerName: bot.name,
    tableCards: room.table,
    players: room.players,
    turn: room.turn
  });
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 BUNKER Server running on port ${PORT}`);
  console.log(`🌐 http://localhost:${PORT}`);
});
