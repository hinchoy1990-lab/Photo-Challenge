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
  currentChallenge: 0, // 0 = not started, 1-3 = active
  challenges: [
    { id: 1, name: 'Challenge 1: Luffy Pose', description: 'Recreate the pose from the reference image' },
    { id: 2, name: 'Challenge 2: Quirky Fun Combo', description: 'e.g. Dragon Ball Ginyu Force or JoJo pose' },
    { id: 3, name: 'Challenge 3: Trending New Anime Pose', description: 'Popular recent anime group pose' }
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

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// API: Get current game state (includes references)
app.get('/api/state', (req, res) => {
  res.json({
    currentChallenge: gameState.currentChallenge,
    challenges: gameState.challenges,
    references: gameState.references,
    rankings: calculateRankings()
  });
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
  // Keep references so admin doesn't have to re-upload them
  io.emit('challengeUpdate', { currentChallenge: 0 });
  io.emit('rankingsUpdate', []);
  io.emit('newSubmission', null);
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
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Anime Pose Challenge server running on port ${PORT}`);
});
