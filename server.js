const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const rooms = {};
const MAX_PLAYERS = 6; // Limit per room

// --- Deck Logic ---
const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

function createDeck() {
    let deck = [];
    for (let suit of SUITS) {
        for (let rank of RANKS) {
            let color = (suit === '♥' || suit === '♦') ? 'red' : 'black';
            deck.push({ rank, suit, color });
        }
    }
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
}

io.on('connection', (socket) => {
    socket.on('joinRoom', (roomId) => {
        if (!rooms[roomId]) {
            rooms[roomId] = {
                id: roomId,
                deck: [],
                community: [],
                stage: 'waiting',
                players: [] // Array of player objects
            };
        }
        const room = rooms[roomId];

        // Check if room is full
        if (room.players.length >= MAX_PLAYERS) {
            socket.emit('full', 'Room is full!');
            return;
        }

        // Add Player
        const playerObj = {
            id: socket.id,
            name: `Player ${room.players.length + 1}`,
            hand: []
        };
        room.players.push(playerObj);
        socket.join(roomId);

        // Tell user who they are
        socket.emit('playerInfo', playerObj);
        
        // Notify everyone
        io.to(roomId).emit('status', `${playerObj.name} joined. Total: ${room.players.length}/${MAX_PLAYERS}`);
        
        // Auto-start if we have at least 2 people (optional, usually you want a "Start Button")
        if(room.stage !== 'waiting') {
            // If game is in progress, send current state
            io.to(roomId).emit('gameState', room); 
        }
    });

    socket.on('startGame', (roomId) => {
        const room = rooms[roomId];
        if (!room || room.players.length < 2) return;

        room.deck = createDeck();
        room.community = [];
        room.stage = 'preflop';

        // Deal 2 cards to every player in the list
        room.players.forEach(player => {
            player.hand = [room.deck.pop(), room.deck.pop()];
        });

        io.to(roomId).emit('gameState', room);
        io.to(roomId).emit('status', 'Game Started!');
    });

    socket.on('action', (roomId) => {
        const room = rooms[roomId];
        if(!room) return;

        // Advance Stages
        if (room.stage === 'preflop') {
            room.deck.pop(); // Burn
            room.community.push(room.deck.pop(), room.deck.pop(), room.deck.pop());
            room.stage = 'flop';
        } else if (room.stage === 'flop') {
            room.deck.pop();
            room.community.push(room.deck.pop());
            room.stage = 'turn';
        } else if (room.stage === 'turn') {
            room.deck.pop();
            room.community.push(room.deck.pop());
            room.stage = 'river';
        } else if (room.stage === 'river') {
            room.stage = 'showdown';
        } else if (room.stage === 'showdown') {
            // Reset for new round
            io.to(roomId).emit('resetGame'); // Tell clients to show "Start Game" button
            room.stage = 'waiting';
            room.players.forEach(p => p.hand = []); // Clear hands
            return;
        }

        io.to(roomId).emit('gameState', room);
    });

    socket.on('disconnect', () => {
        // In a real game, you need complex logic to remove players safely
        // For this demo, we just log it.
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server on ${PORT}`));