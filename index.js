// 룸 서버: 정적 파일 + WebSocket. 실행: node server/index.js (디버그 배속: DEBUG=1)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { upgrade } from './ws.js';
import * as G from './game.js';
import { STAGES, JOBS, SLOTS } from '../shared/data.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILES = {
  '/': ['public/index.html', 'text/html'], '/client.js': ['public/client.js', 'text/javascript'],
  '/style.css': ['public/style.css', 'text/css'], '/config.js': ['public/config.js', 'text/javascript'], '/shared/data.js': ['shared/data.js', 'text/javascript']
};
const DEBUG = process.env.DEBUG === '1';
// 접속을 허용할 페이지 주소(쉼표 구분). 예: https://내아이디.github.io  비어 있으면 모두 허용
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
export const rooms = new Map();

export const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); return res.end('ok'); }
  const f = FILES[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8', 'Cache-Control': 'no-store' });
  fs.createReadStream(ROOT + f[0]).pipe(res);
});

function lobby(room) {
  G.cast(room, { t: 'lobby', state: room.state, code: room.code, stage: room.stage, dup: room.dup, host: room.host, debug: DEBUG,
    players: room.players.map(p => ({ id: p.id, name: p.name, job: p.job, ready: p.ready, off: !p.conn })) });
}
const cleanName = v => String(v ?? '').replace(/[\x00-\x1f]/g, '').trim().slice(0, 10) || '생존자';
const freeJob = room => Object.keys(JOBS).find(j => room.dup || !room.players.some(p => p.job === j));

function addPlayer(room, conn, name) {
  const p = { id: ++room.seq, token: crypto.randomUUID(), name: cleanName(name), job: freeJob(room), ready: false, conn, gone: 0 };
  room.players.push(p);
  G.send(p, { t: 'welcome', id: p.id, token: p.token, code: room.code });
  lobby(room);
  return p;
}

function removePlayer(room, p) {
  room.players.splice(room.players.indexOf(p), 1);
  if (!room.players.length) return rooms.delete(room.code);
  if (room.host === p.id) room.host = (room.players.find(o => o.conn) || room.players[0]).id;
  lobby(room);
}

server.on('upgrade', (req, socket) => {
  const origin = req.headers.origin;
  // 같은 주소에서 연 페이지(로컬 실행)는 항상 허용
  const same = origin && URL.canParse(origin) && new URL(origin).host === req.headers.host;
  if (req.url !== '/ws' || (ORIGINS.length && !same && !ORIGINS.includes(origin))) return socket.destroy();
  upgrade(req, socket, conn => {
    let room = null, p = null, budget = 60, last = Date.now();
    const err = msg => conn.send(JSON.stringify({ t: 'err', msg }));
    conn.onmessage = text => {
      // 초당 60개 메시지 제한
      const now = Date.now();
      budget = Math.min(60, budget + (now - last) * 0.06); last = now;
      if (--budget < 0) return;
      let m;
      try { m = JSON.parse(text); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'ping') return conn.send(JSON.stringify({ t: 'pong', at: m.at }));

      if (!p) {
        if (m.t === 'create') {
          if (rooms.size >= 100) return err('서버가 가득 찼습니다');
          let code;
          do code = String(crypto.randomInt(1000, 10000)); while (rooms.has(code));
          room = { code, players: [], stage: 0, dup: false, state: 'lobby', seq: 0, host: 1, empty: 0 };
          rooms.set(code, room);
          p = addPlayer(room, conn, m.name);
        } else if (m.t === 'join') {
          const r = rooms.get(String(m.code));
          if (!r) return err('방이 없습니다');
          if (r.state !== 'lobby') return err('이미 시작한 방입니다');
          if (r.players.length >= 4) return err('방이 가득 찼습니다');
          room = r; p = addPlayer(room, conn, m.name);
        } else if (m.t === 'resume') {
          const r = rooms.get(String(m.code));
          const old = r?.players.find(o => o.token === m.token);
          if (!old) return conn.send(JSON.stringify({ t: 'gone' }));
          old.conn?.close();
          room = r; p = old; p.conn = conn; p.gone = 0; p.mx = p.my = 0; p.help = false;
          G.send(p, { t: 'welcome', id: p.id, token: p.token, code: room.code });
          lobby(room);
          if (room.state !== 'lobby') { G.sendStart(room, p); G.sendInv(p); G.send(p, G.snapshot(room)); }
          if (room.state === 'ended') G.send(p, room.result);
        }
        return;
      }

      const host = p.id === room.host;
      if (room.state === 'lobby') {
        if (m.t === 'job' && Object.hasOwn(JOBS, m.job)) {
          if (!room.dup && room.players.some(o => o !== p && o.job === m.job)) return err('이미 선택된 직업입니다');
          p.job = m.job; p.ready = false;
        } else if (m.t === 'ready') p.ready = !!m.ready;
        else if (m.t === 'stage' && host && STAGES[m.stage]) room.stage = m.stage;
        else if (m.t === 'dup' && host) {
          room.dup = !!m.allow;
          if (!room.dup) room.players.forEach((o, i) => {
            if (room.players.slice(0, i).some(x => x.job === o.job)) o.job = Object.keys(JOBS).find(j => !room.players.some(x => x.job === j));
          });
        } else if (m.t === 'start' && host) {
          if (room.players.some(o => !o.conn || (o.id !== room.host && !o.ready))) return err('모든 인원이 준비해야 합니다');
          return G.startGame(room);
        } else if (m.t === 'leave') { removePlayer(room, p); p = room = null; return conn.send(JSON.stringify({ t: 'gone' })); }
        else return;
        return lobby(room);
      }

      if (m.t === 'leave') { removePlayer(room, p); p = room = null; return conn.send(JSON.stringify({ t: 'gone' })); }
      if (room.state === 'ended') {
        if (m.t === 'again' && host) {
          room.state = 'lobby';
          room.players = room.players.filter(o => o.conn);
          room.players.forEach(o => o.ready = false);
          lobby(room);
        }
        return;
      }
      if (m.t === 'input' && Number.isFinite(m.x) && Number.isFinite(m.y)) {
        const len = Math.max(1, Math.hypot(m.x, m.y)); // 속도 조작 방지
        p.mx = m.x / len; p.my = m.y / len;
      } else if (m.t === 'act') G.act(room, p, m.ang);
      else if (m.t === 'interact') { p.help = !!m.on; if (m.on) G.interact(room, p); }
      else if (m.t === 'slot' && Number.isInteger(m.i) && m.i >= 0 && m.i < SLOTS) { p.sel = m.i; G.sendInv(p); }
      else if (m.t === 'craft') G.craft(room, p, m.id);
      else if (m.t === 'eat') G.eat(room, p);
      else if (m.t === 'debug' && DEBUG && host && [1, 5, 20].includes(m.speed)) room.g.speed = m.speed;
    };
    conn.onclose = () => {
      if (!p || p.conn !== conn) return;
      p.conn = null; p.gone = 0; p.mx = p.my = 0; p.help = false;
      if (room.host === p.id) room.host = room.players.find(o => o.conn)?.id ?? p.id;
      lobby(room);
    };
    conns.add(conn);
  });
});

const conns = new Set();
let count = 0;
const loop = setInterval(() => {
  count++;
  for (const room of rooms.values()) {
    const online = room.players.some(p => p.conn);
    room.empty = online ? 0 : room.empty + 0.05;
    if (room.empty > 120) { rooms.delete(room.code); continue; }
    if (room.state === 'lobby') {
      for (const p of [...room.players]) if (!p.conn && (p.gone += 0.05) > 30) removePlayer(room, p);
    } else if (room.state === 'playing' && online) { // 전원 이탈 시 일시정지
      G.tick(room, 0.05);
      if (count % 2 === 0) G.cast(room, G.snapshot(room));
    }
  }
}, 50);
// 응답 없는 연결 정리 (모바일 절전 등)
const beat = setInterval(() => {
  for (const c of conns) { if (!c.alive) { c.close(); conns.delete(c); } else { c.alive = false; c.ping(); } }
}, 10000);
server.on('close', () => { clearInterval(loop); clearInterval(beat); });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => {
    console.log(`PC: http://localhost:${port}`);
    for (const list of Object.values(os.networkInterfaces()))
      for (const i of list) if (i.family === 'IPv4' && !i.internal) console.log(`같은 와이파이의 휴대폰: http://${i.address}:${port}`);
    if (!ORIGINS.length) console.log('ALLOWED_ORIGINS 미설정: 모든 페이지의 접속 허용');
    if (DEBUG) console.log('디버그 배속 켜짐');
  });
}
