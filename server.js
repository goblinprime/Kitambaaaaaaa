const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const fs = require('fs');
const TLC = require('tiktok-live-connector');
const Conn = TLC.TikTokLiveConnection || TLC.WebcastPushConnection;
const EV = TLC.WebcastEvent || {};

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use((req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); next(); });
app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/tracks', (req, res) => {
  const out = [];
  ['', 'audio'].forEach((d) => {
    try {
      fs.readdirSync(path.join(__dirname, 'public', d)).forEach((f) => {
        if (/\.(mp3|m4a|wav|ogg|aac)$/i.test(f)) out.push({ name: f, url: '/' + (d ? d + '/' : '') + encodeURIComponent(f) });
      });
    } catch (e) {}
  });
  res.json(out);
});
app.get('/health', (req, res) => res.send('ok'));

let tt = null;
let seen = new Set();
let likes = new Map();

function stopTikTok() {
  if (tt) { try { tt.disconnect(); } catch (e) {} tt = null; }
  seen = new Set();
  likes = new Map();
}

function nameOf(d) {
  const u = d.user || d;
  return String(u.nickname || u.uniqueId || 'Mgeni').slice(0, 24);
}
const idOf = (d) => (d.user && (d.user.uniqueId || d.user.userId)) || d.uniqueId || d.userId;

io.on('connection', (sock) => {
  sock.emit('status', 'Backend connected. Enter a TikTok username.');

  sock.on('tiktok:connect', async (user) => {
    user = String(user || '').replace('@', '').trim();
    if (!user) return sock.emit('status', 'Enter a TikTok username first.');
    stopTikTok();
    const opts = process.env.SIGN_API_KEY ? { signApiKey: process.env.SIGN_API_KEY } : {};
    tt = new Conn(user, opts);

    tt.on(EV.MEMBER || 'member', (d) => {
      const id = idOf(d);
      if (seen.has(id)) return;
      seen.add(id);
      io.emit('join', { name: nameOf(d) });
    });
    tt.on(EV.CHAT || 'chat', (d) => io.emit('chat', { name: nameOf(d), text: d.comment }));
    tt.on(EV.LIKE || 'like', (d) => {
      const id = idOf(d);
      const add = d.likeCount || 1;
      const total = (likes.get(id) || 0) + add;
      likes.set(id, total);
      io.emit('like', { name: nameOf(d), count: add, total });
    });
    tt.on(EV.GIFT || 'gift', (d) => {
      const type = d.giftType !== undefined ? d.giftType : d.giftDetails && d.giftDetails.giftType;
      if (type === 1 && !d.repeatEnd) return; // streak still running
      const gift = d.giftName || (d.giftDetails && d.giftDetails.giftName) || 'Gift';
      io.emit('gift', { name: nameOf(d), gift, count: d.repeatCount || 1 });
    });
    tt.on(EV.DISCONNECTED || 'disconnected', () => io.emit('status', 'TikTok disconnected.'));
    tt.on(EV.STREAM_END || 'streamEnd', () => io.emit('status', 'Live stream ended.'));

    try {
      const state = await tt.connect();
      io.emit('status', 'Connected to @' + user + ' (room ' + (state && state.roomId) + ')');
    } catch (err) {
      io.emit('status', 'TikTok error: ' + (err && err.message ? err.message : err) + ' (user must be LIVE; if 403/sign error set SIGN_API_KEY)');
      stopTikTok();
    }
  });

  sock.on('tiktok:disconnect', () => { stopTikTok(); io.emit('status', 'Disconnected.'); });

  // optional: relay manual/test events to every connected screen
  sock.on('test:join', (name) => io.emit('join', { name: String(name).slice(0, 24) }));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('KITAMBAA CHEUPE running on port ' + PORT));
