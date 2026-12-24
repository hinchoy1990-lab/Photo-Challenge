const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Multer setup for photo uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname));
  }
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } }); // 10MB

// In-memory game state
let gameState = {
  currentChallenge: 1, // Start with challenge 1 active immediately
  challenges: [
    { id: 1, name: '挑戰 1：占士邦', description: '全身姿勢，一手持槍，另一手伸開' },
    { id: 2, name: '挑戰 2：神探俏嬌娃', description: '三人組合，踢腿與防禦動作，展現團隊氣勢' },
    { id: 3, name: '挑戰 3：戰隊英雄', description: '五人戰隊姿勢，各有特色的動作與站位' }
  ],
  // Reference image URLs set by admin only
  references: {
    1: '/challenge1-reference.png',  // Pre-loaded James Bond image
    2: '/challenge2-reference.png',  // Pre-loaded Charlie's Angels image
    3: '/challenge3-reference.png'   // Pre-loaded Power Rangers image
  }
};

let submissions = []; // { id, tableNumber, challenge, score, photoUrl, timestamp, valid: true }
let kickedTables = new Set();
let winnerAnnouncement = null; // set when admin presses 公佈得獎

// TV display page
app.get('/display', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'display.html'));
});

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// API: Get current game state (includes references)
app.get('/api/state', (req, res) => {
  res.json({
    currentChallenge: gameState.currentChallenge,
    challenges: gameState.challenges,
    references: gameState.references,
    rankings: calculateRankings(),
    winner: winnerAnnouncement
  });
});

// API: Current winner announcement for the TV page
app.get('/api/winner', (req, res) => {
  res.json({ winner: winnerAnnouncement });
});

// API: Submit photo
app.post('/api/submit', upload.single('photo'), (req, res) => {
  const { tableNumber, challenge, score } = req.body;
  const table = parseInt(tableNumber);
  const chall = parseInt(challenge);
  const sc = parseFloat(score) || 0;

  if (kickedTables.has(table)) {
    return res.status(403).json({ error: 'Table has been kicked' });
  }
  if (chall !== gameState.currentChallenge) {
    return res.status(400).json({ error: 'This challenge is not currently active' });
  }
  if (!req.file) {
    return res.status(400).json({ error: 'No photo uploaded' });
  }

  const existing = submissions.find(s => s.tableNumber === table && s.challenge === chall && s.valid);
  if (existing) {
    return res.status(400).json({ error: 'Already submitted for this challenge' });
  }

  const submission = {
    id: Date.now().toString(),
    tableNumber: table,
    challenge: chall,
    score: sc,
    photoUrl: '/uploads/' + req.file.filename,
    timestamp: new Date().toISOString(),
    valid: true
  };

  submissions.push(submission);
  io.emit('newSubmission', submission);
  io.emit('rankingsUpdate', calculateRankings());

  res.json({ success: true, submission });
});

// API: Admin - full reset (clear all data)
app.post('/api/admin/reset', (req, res) => {
  submissions = [];
  kickedTables = new Set();
  gameState.currentChallenge = 0;
  winnerAnnouncement = null;
  // Keep references so admin doesn't have to re-upload them
  io.emit('challengeUpdate', { currentChallenge: 0 });
  io.emit('rankingsUpdate', []);
  io.emit('newSubmission', null);
  io.emit('winnerAnnounced', null);
  res.json({ success: true, currentChallenge: 0 });
});

// API: Admin - advance challenge
app.post('/api/admin/advance', (req, res) => {
  if (gameState.currentChallenge < 3) {
    gameState.currentChallenge++;
  } else {
    gameState.currentChallenge = 0;
  }
  io.emit('challengeUpdate', { currentChallenge: gameState.currentChallenge });
  res.json({ currentChallenge: gameState.currentChallenge });
});

// API: Admin - kick table
app.post('/api/admin/kick', (req, res) => {
  const { tableNumber } = req.body;
  const table = parseInt(tableNumber);
  kickedTables.add(table);
  submissions.forEach(s => {
    if (s.tableNumber === table) s.valid = false;
  });
  io.emit('tableKicked', { tableNumber: table });
  io.emit('rankingsUpdate', calculateRankings());
  res.json({ success: true });
});

// API: Admin - set reference image for a challenge
app.post('/api/admin/set-reference', upload.single('reference'), (req, res) => {
  const challenge = parseInt(req.body.challenge);
  if (![1, 2, 3].includes(challenge)) {
    return res.status(400).json({ error: 'Invalid challenge' });
  }
  if (!req.file) {
    return res.status(400).json({ error: 'No image uploaded' });
  }
  gameState.references[challenge] = '/uploads/' + req.file.filename;
  io.emit('referenceUpdate', { challenge, url: gameState.references[challenge] });
  res.json({ success: true, references: gameState.references });
});

// API: Admin - get all submissions
app.get('/api/admin/submissions', (req, res) => {
  res.json(submissions.filter(s => s.valid).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)));
});

// API: Admin - announce the highest-total table on the TV page
app.post('/api/admin/announce-winner', (req, res) => {
  const rankings = calculateRankings();
  if (!rankings.length) {
    return res.status(400).json({ error: 'No scores yet' });
  }

  // Same ranking as the live leaderboard: highest total first.
  // If totals tie, the table whose last submission was earlier is ranked first.
  const winner = rankings[0];
  const photos = {};
  for (const challenge of [1, 2, 3]) {
    const submission = submissions.find(
      s => s.valid && s.tableNumber === winner.tableNumber && s.challenge === challenge
    );
    photos[challenge] = submission ? submission.photoUrl : null;
  }

  winnerAnnouncement = {
    tableNumber: winner.tableNumber,
    total: winner.total,
    challenges: winner.challenges,
    photos,
    announcedAt: new Date().toISOString()
  };

  io.emit('winnerAnnounced', winnerAnnouncement);
  res.json({ success: true, winner: winnerAnnouncement });
});

function calculateRankings() {
  const tableScores = {};
  submissions.filter(s => s.valid).forEach(s => {
    if (!tableScores[s.tableNumber]) {
      tableScores[s.tableNumber] = { tableNumber: s.tableNumber, total: 0, challenges: {}, lastTime: s.timestamp };
    }
    tableScores[s.tableNumber].total += s.score;
    tableScores[s.tableNumber].challenges[s.challenge] = s.score;
    if (new Date(s.timestamp) > new Date(tableScores[s.tableNumber].lastTime)) {
      tableScores[s.tableNumber].lastTime = s.timestamp;
    }
  });

  return Object.values(tableScores)
    .sort((a, b) => b.total - a.total || new Date(a.lastTime) - new Date(b.lastTime))
    .map((t, i) => ({ ...t, rank: i + 1 }));
}

// Socket.io connection
io.on('connection', (socket) => {
  console.log('Client connected');
  socket.emit('challengeUpdate', { currentChallenge: gameState.currentChallenge });
  socket.emit('rankingsUpdate', calculateRankings());
  socket.emit('winnerAnnounced', winnerAnnouncement);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Anime Pose Challenge server running on port ${PORT}`);
});
