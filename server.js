const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const rooms = {};
const MAX_PLAYERS = 6;
const STARTING_CHIPS = 1000;

// Deck Logic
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
                pot: 0,
                currentBet: 0, // The highest bet in the current round
                turnIndex: 0,
                stage: 'waiting', // waiting, preflop, flop, turn, river, showdown
                players: [] 
            };
        }
        const room = rooms[roomId];

        // Check if player already exists (reconnection logic simplified)
        let existingPlayer = room.players.find(p => p.id === socket.id);
        
        if (!existingPlayer && room.players.length < MAX_PLAYERS) {
            existingPlayer = {
                id: socket.id,
                name: `Player ${room.players.length + 1}`,
                chips: STARTING_CHIPS,
                hand: [],
                betInRound: 0, // How much they bet this street
                folded: false
            };
            room.players.push(existingPlayer);
        }
        
        socket.join(roomId);
        socket.emit('playerInfo', existingPlayer);
        io.to(roomId).emit('gameState', room);
    });

    socket.on('startGame', (roomId) => {
        const room = rooms[roomId];
        if (!room || room.players.length < 2) return;

        startNewRound(room);
        io.to(roomId).emit('gameState', room);
    });

    socket.on('placeBet', ({ roomId, amount, action }) => {
        const room = rooms[roomId];
        if (!room) return;

        const player = room.players[room.turnIndex];
        if (socket.id !== player.id) return; // Not your turn

        if (action === 'fold') {
            player.folded = true;
            io.to(roomId).emit('status', `${player.name} Folded.`);
        } else if (action === 'call') {
            const toCall = room.currentBet - player.betInRound;
            const betAmt = Math.min(player.chips, toCall);
            player.chips -= betAmt;
            player.betInRound += betAmt;
            room.pot += betAmt;
            io.to(roomId).emit('status', `${player.name} Called ${betAmt}.`);
        } else if (action === 'raise') {
            const totalBet = amount; // amount is total bet for the round
            const diff = totalBet - player.betInRound;
            if (player.chips >= diff) {
                player.chips -= diff;
                player.betInRound += diff;
                room.pot += diff;
                room.currentBet = totalBet;
                io.to(roomId).emit('status', `${player.name} Raised to ${totalBet}.`);
            }
        }

        // Move Turn
        nextTurn(room);
        io.to(roomId).emit('gameState', room);
    });

    socket.on('awardPot', ({ roomId, winnerId }) => {
        const room = rooms[roomId];
        const winner = room.players.find(p => p.id === winnerId);
        if (winner) {
            winner.chips += room.pot;
            room.pot = 0;
            io.to(roomId).emit('status', `${winner.name} wins the pot!`);
            // Reset for new game but keep chips
            setTimeout(() => {
                startNewRound(room);
                io.to(roomId).emit('gameState', room);
            }, 3000);
        }
    });
});

function startNewRound(room) {
    room.deck = createDeck();
    room.community = [];
    room.pot = 0;
    room.currentBet = 0;
    room.stage = 'preflop';
    room.turnIndex = 0; // Simple rotation: Player 1 always starts (simplify logic)
    
    room.players.forEach(p => {
        p.hand = [room.deck.pop(), room.deck.pop()];
        p.betInRound = 0;
        p.folded = false;
    });
}

function nextTurn(room) {
    // 1. Check if everyone folded except one
    const activePlayers = room.players.filter(p => !p.folded);
    if (activePlayers.length === 1) {
        // Auto win
        activePlayers[0].chips += room.pot;
        room.pot = 0;
        room.stage = 'waiting'; // Or auto restart
        return;
    }

    // 2. Check if round is complete (Everyone matched bets or is all-in)
    // Simplified: If everyone has acted at least once AND bets are equal
    // For this basic version, we just check if the current player matches the bet.
    
    // Find next non-folded player
    let loops = 0;
    do {
        room.turnIndex = (room.turnIndex + 1) % room.players.length;
        loops++;
    } while (room.players[room.turnIndex].folded && loops < room.players.length);

    // If we looped all the way around, check if we advance street
    const allMatched = activePlayers.every(p => p.betInRound === room.currentBet || p.chips === 0);
    
    // Logic hack: If we are back to the person who started the betting (or last raiser), and everyone called:
    if (allMatched && loops > 0) { 
       // Advance Street
       nextStreet(room);
    }
}

function nextStreet(room) {
    // Reset round bets
    room.players.forEach(p => p.betInRound = 0);
    room.currentBet = 0;
    room.turnIndex = 0; // Reset to P1 for next street
    // Skip folded players for start of next street
    while(room.players[room.turnIndex].folded) {
        room.turnIndex = (room.turnIndex + 1) % room.players.length;
    }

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
    }
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));