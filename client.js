import { MAP, CENTER, STAGES, JOBS, NODES, ITEMS, RECIPES, RES, MONSTERS, BEACON, SLOTS } from './shared/data.js';

const $ = id => document.getElementById(id);
const show = id => { for (const s of ['menu', 'lobby', 'game']) $(s).classList.toggle('hide', s !== id); };
const el = (tag, text, props) => Object.assign(document.createElement(tag), { textContent: text }, props);

// ---------- 네트워크 ----------
let ws, me = 0, lob = null, stage = 0, need = {}, nodes = [], snap = null, inv = null, rtt = 0;
const view = new Map(); // 화면에 그리는 위치 (보간/예측)
const send = m => ws?.readyState === 1 && ws.send(JSON.stringify(m));
const session = () => JSON.parse(sessionStorage.getItem('s') || 'null'); // 탭마다 별도 저장

function connect() {
  // 배포본은 config.js의 주소, 로컬 실행은 같은 서버를 사용
  ws = new WebSocket(window.WS_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  $('err').textContent = '서버 연결 중... (잠든 서버는 1분쯤 걸려요)';
  ws.onopen = () => { $('err').textContent = ''; const s = session(); if (s) send({ t: 'resume', ...s }); };
  ws.onclose = () => { $('err').textContent = '연결 끊김. 재접속 중...'; setTimeout(connect, 1500); };
  ws.onmessage = e => on(JSON.parse(e.data));
}
function flash(text, box = 'toast') {
  $(box).textContent = text;
  clearTimeout(flash[box]);
  flash[box] = setTimeout(() => $(box).textContent = '', 2500);
}
function on(m) {
  if (m.t === 'welcome') { me = m.id; sessionStorage.setItem('s', JSON.stringify({ code: m.code, token: m.token })); }
  else if (m.t === 'gone') { sessionStorage.removeItem('s'); snap = null; show('menu'); }
  else if (m.t === 'err') flash(m.msg, 'err');
  else if (m.t === 'pong') rtt = Math.round(performance.now() - m.at);
  else if (m.t === 'lobby') { lob = m; if (m.state === 'lobby') drawLobby(); }
  else if (m.t === 'start') {
    stage = m.stage; need = m.need; over = false; view.clear();
    nodes = m.nodes.map(([x, y, type, hp]) => ({ x, y, type, hp }));
    $('over').classList.add('hide'); $('craft').classList.add('hide'); show('game'); resize();
  } else if (m.t === 'snap') { snap = m; hud(); }
  else if (m.t === 'inv') { inv = m; drawInv(); }
  else if (m.t === 'ev') { if (m.kind === 'toast') flash(m.text); else if (m.kind === 'node') nodes[m.i].hp = m.hp; }
  else if (m.t === 'over') { over = true; $('overText').textContent = (m.win ? '승리! ' : '패배. ') + m.reason; $('over').classList.remove('hide'); }
}
let over = false;
setInterval(() => send({ t: 'ping', at: performance.now() }), 2000);

// ---------- 메뉴 / 로비 ----------
$('create').onclick = () => send({ t: 'create', name: $('name').value });
$('join').onclick = () => send({ t: 'join', name: $('name').value, code: $('code').value.trim() });
STAGES.forEach((s, i) => $('stage').append(el('option', `${i + 1}. ${s.name}`, { value: i })));
$('stage').onchange = e => send({ t: 'stage', stage: +e.target.value });
$('dup').onchange = e => send({ t: 'dup', allow: e.target.checked });
$('ready').onclick = () => send({ t: 'ready', ready: !lob.players.find(p => p.id === me).ready });
$('start').onclick = () => send({ t: 'start' });
$('leave').onclick = $('quit').onclick = () => send({ t: 'leave' });
$('again').onclick = () => send({ t: 'again' });

function drawLobby() {
  snap = null; show('lobby');
  const host = lob.host === me, mine = lob.players.find(p => p.id === me);
  $('roomCode').textContent = lob.code;
  $('stage').value = lob.stage; $('stage').disabled = !host;
  $('env').textContent = STAGES[lob.stage].envText;
  $('dup').checked = lob.dup; $('dup').disabled = !host;
  $('players').replaceChildren(...[0, 1, 2, 3].map(i => {
    const p = lob.players[i];
    return el('li', p ? `${i + 1}. ${p.name}${p.id === me ? ' (나)' : ''} · ${JOBS[p.job].name} · ${p.off ? '끊김' : p.id === lob.host ? '방장' : p.ready ? '준비' : '대기'}` : `${i + 1}. 빈 자리`);
  }));
  $('jobs').replaceChildren(...Object.entries(JOBS).map(([id, j]) => {
    const b = el('button', j.name, { onclick: () => send({ t: 'job', job: id }), className: mine?.job === id ? 'on' : '' });
    b.disabled = !lob.dup && lob.players.some(p => p.id !== me && p.job === id);
    b.append(el('small', j.desc));
    return b;
  }));
  $('ready').classList.toggle('hide', host); $('ready').textContent = mine?.ready ? '준비 취소' : '준비';
  $('start').classList.toggle('hide', !host);
}

// ---------- HUD ----------
function drawInv() {
  $('resbar').textContent = Object.entries(RES).map(([k, n]) => `${n} ${inv.res[k]}`).join('\n');
  $('hotbar').replaceChildren(...Array.from({ length: SLOTS }, (_, i) => {
    const s = inv.slots[i];
    return el('button', s ? `${ITEMS[s.id].name} ${s.count ?? s.dur}` : i ? String(i + 1) : '1 맨손',
      { className: i === inv.sel ? 'on' : '', onclick: () => send({ t: 'slot', i }) });
  }));
  if (!$('craft').classList.contains('hide')) drawCraft();
}
function drawCraft() {
  const off = lob?.players.find(p => p.id === me)?.job === 'builder';
  $('craft').replaceChildren(el('button', '닫기', { onclick: toggleCraft }), ...Object.entries(RECIPES).map(([id, cost]) => {
    const list = Object.entries(cost).map(([k, v]) => [k, off ? Math.ceil(v * 0.75) : v]);
    const b = el('button', `${ITEMS[id].name} (${list.map(([k, v]) => RES[k] + ' ' + v).join(', ')})`, { onclick: () => send({ t: 'craft', id }) });
    b.disabled = list.some(([k, v]) => inv.res[k] < v);
    return b;
  }));
}
function toggleCraft() { $('craft').classList.toggle('hide'); if (!$('craft').classList.contains('hide')) drawCraft(); }
function hud() {
  const phase = { day: '낮', night: '밤', final: snap.escaping ? '헬기 도착까지' : '납품 마감까지' }[snap.phase];
  const t = `${Math.floor(snap.left / 60)}:${String(snap.left % 60).padStart(2, '0')}`;
  $('clock').textContent = `Day ${snap.day}/5 · ${phase} ${t} · ${rtt}ms`;
  $('beaconBar').style.width = snap.beacon / BEACON.hp * 100 + '%';
  $('beaconText').textContent = `신호기 ${snap.beacon}/${BEACON.hp}`;
  $('depot').textContent = '납품 ' + Object.keys(need).map(k => `${RES[k]} ${snap.depot[k]}/${need[k]}`).join(' · ');
  const dbg = lob?.debug && lob.host === me;
  $('debug').classList.toggle('hide', !dbg); $('debug').textContent = `배속 ${snap.speed}x`;
}
$('debug').onclick = () => send({ t: 'debug', speed: { 1: 5, 5: 20, 20: 1 }[snap.speed] });

// ---------- 입력 ----------
const keys = new Set();
let joy = { x: 0, y: 0 }, mouse = null, holding = false, lastInput = '', face = Math.PI / 2;
const KEYMAP = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
function moveVec() {
  let { x, y } = joy;
  for (const k of keys) if (KEYMAP[k]) { x += KEYMAP[k][0]; y += KEYMAP[k][1]; }
  const l = Math.max(1, Math.hypot(x, y));
  return { x: x / l, y: y / l };
}
addEventListener('keydown', e => {
  if (!snap || e.target.tagName === 'INPUT') return;
  if (KEYMAP[e.code] || e.code === 'Space') e.preventDefault();
  keys.add(e.code);
  if (e.repeat) return;
  if (/^Digit[1-6]$/.test(e.code)) send({ t: 'slot', i: +e.code.at(-1) - 1 });
  if (e.code === 'KeyE') send({ t: 'interact', on: true });
  if (e.code === 'KeyF') send({ t: 'eat' });
  if (e.code === 'KeyC') toggleCraft();
});
addEventListener('keyup', e => { keys.delete(e.code); if (e.code === 'KeyE') send({ t: 'interact', on: false }); });
addEventListener('blur', () => { keys.clear(); holding = false; joy = { x: 0, y: 0 }; send({ t: 'interact', on: false }); });
const cv = $('cv'), ctx = cv.getContext('2d');
cv.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') { holding = true; mouse = e; } });
cv.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') mouse = e; });
addEventListener('pointerup', e => { if (e.pointerType === 'mouse') holding = false; });

const hold = (btn, down, up) => {
  btn.addEventListener('pointerdown', e => { e.preventDefault(); btn.setPointerCapture(e.pointerId); down(); });
  for (const n of ['pointerup', 'pointercancel']) btn.addEventListener(n, up);
  btn.addEventListener('contextmenu', e => e.preventDefault());
};
let touchAct = false;
hold($('bAct'), () => touchAct = true, () => touchAct = false);
hold($('bUse'), () => send({ t: 'interact', on: true }), () => send({ t: 'interact', on: false }));
$('bEat').onclick = () => send({ t: 'eat' });
$('bCraft').onclick = toggleCraft;
const pad = $('joy');
function stick(e) {
  const r = pad.getBoundingClientRect();
  let x = (e.clientX - r.left - r.width / 2) / 45, y = (e.clientY - r.top - r.height / 2) / 45;
  const l = Math.max(1, Math.hypot(x, y)); joy = { x: x / l, y: y / l };
  $('knob').style.transform = `translate(${joy.x * 36}px, ${joy.y * 36}px)`;
}
const release = () => { joy = { x: 0, y: 0 }; $('knob').style.transform = ''; };
pad.addEventListener('pointerdown', e => { pad.setPointerCapture(e.pointerId); stick(e); });
pad.addEventListener('pointermove', e => { if (pad.hasPointerCapture(e.pointerId)) stick(e); });
pad.addEventListener('pointerup', release); pad.addEventListener('pointercancel', release);

setInterval(() => {
  if (!snap) return;
  const v = moveVec(), key = `${v.x.toFixed(2)},${v.y.toFixed(2)}`;
  if (v.x || v.y) face = Math.atan2(v.y, v.x);
  if (key !== lastInput) { send({ t: 'input', x: v.x, y: v.y }); lastInput = key; }
}, 50);
setInterval(() => {
  const mine = snap && view.get(me);
  if (!mine || (!holding && !touchAct && !keys.has('Space'))) return;
  let ang = face;
  if (holding && mouse) ang = Math.atan2(mouse.clientY - innerHeight / 2 - (mine.y - cam.y) * zoom, mouse.clientX - innerWidth / 2 - (mine.x - cam.x) * zoom);
  else { // 모바일/스페이스: 가까운 대상 자동 조준
    const targets = [...snap.mons.map(m => ({ x: m[1], y: m[2], w: 0 })), ...nodes.filter(n => n.hp > 0).map(n => ({ x: n.x, y: n.y, w: 30 }))];
    const wall = inv?.slots[inv.sel]?.id === 'wall';
    let best = 90;
    if (!wall) for (const o of targets) {
      const d = Math.hypot(o.x - mine.x, o.y - mine.y);
      if (d < 60 && d + o.w < best) { best = d + o.w; ang = Math.atan2(o.y - mine.y, o.x - mine.x); }
    }
  }
  send({ t: 'act', ang });
}, 420);

// ---------- 렌더링 ----------
let zoom = 1.5, last = performance.now();
const cam = { x: CENTER, y: CENTER };
const dark = document.createElement('canvas'), dctx = dark.getContext('2d');
function resize() {
  cv.width = dark.width = innerWidth; cv.height = dark.height = innerHeight;
  zoom = Math.max(1, Math.min(2, Math.min(innerWidth, innerHeight) / 360));
}
addEventListener('resize', resize);
const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); };
const text = (s, x, y, c = '#fff') => { ctx.fillStyle = '#0008'; ctx.fillText(s, x + 1, y + 1); ctx.fillStyle = c; ctx.fillText(s, x, y); };
const hpbar = (x, y, ratio) => { px(x - 12, y, 24, 4, '#300'); px(x - 12, y, 24 * ratio, 4, '#6d4'); };

function node(n) {
  const c = NODES[n.type].color, { x, y } = n;
  if (n.type === 0) { px(x - 4, y, 8, 14, '#7a4a25'); px(x - 14, y - 18, 28, 20, c); px(x - 9, y - 24, 18, 8, '#3c8a3a'); }
  else if (n.type === 3) { px(x - 11, y - 6, 22, 14, c); px(x - 6, y - 3, 4, 4, '#d33'); px(x + 4, y + 1, 4, 4, '#d33'); }
  else { px(x - 13, y - 6, 26, 16, '#777780'); px(x - 8, y - 12, 16, 8, '#999aa3'); if (n.type === 2) { px(x - 7, y - 4, 5, 5, c); px(x + 3, y + 1, 5, 5, c); px(x, y - 10, 4, 4, c); } }
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!snap) return;
  const st = STAGES[stage], k = 1 - Math.exp(-dt * 12);
  for (const p of snap.players) {
    let v = view.get(p.id);
    if (!v || Math.hypot(v.x - p.x, v.y - p.y) > 120) view.set(p.id, v = { x: p.x, y: p.y });
    if (p.id === me && !p.downed && !over) {
      // 내 캐릭터는 입력 즉시 예측 이동 후 서버 위치로 천천히 보정
      const m = moveVec(), sp = 140 * JOBS[lob.players.find(o => o.id === me).job].speed * st.speed;
      v.x = Math.max(16, Math.min(MAP - 16, v.x + m.x * sp * dt));
      v.y = Math.max(16, Math.min(MAP - 16, v.y + m.y * sp * dt));
      const fix = 1 - Math.exp(-dt * (m.x || m.y ? 2 : 10));
      v.x += (p.x - v.x) * fix; v.y += (p.y - v.y) * fix;
    } else { v.x += (p.x - v.x) * k; v.y += (p.y - v.y) * k; }
  }
  const mine = view.get(me) || { x: CENTER, y: CENTER };
  cam.x = mine.x; cam.y = mine.y;
  const W = cv.width, H = cv.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0); px(0, 0, W, H, '#1b2a33');
  ctx.setTransform(zoom, 0, 0, zoom, W / 2 - cam.x * zoom, H / 2 - cam.y * zoom);
  ctx.imageSmoothingEnabled = false; ctx.textAlign = 'center'; ctx.font = '10px system-ui';
  px(0, 0, MAP, MAP, st.ground);
  const hw = W / 2 / zoom + 40, hh = H / 2 / zoom + 40;
  const seen = o => Math.abs(o.x - cam.x) < hw && Math.abs(o.y - cam.y) < hh;
  for (let x = Math.max(0, Math.floor((cam.x - hw) / 32) * 32); x < Math.min(MAP, cam.x + hw); x += 32)
    for (let y = Math.max(0, Math.floor((cam.y - hh) / 32) * 32); y < Math.min(MAP, cam.y + hh); y += 32)
      if ((x * 7 + y * 13) % 5 === 0) px(x + (x + y) % 23, y + (x * 3 + y) % 19, 4, 3, '#0000001c');
  for (const n of nodes) if (n.hp > 0 && seen(n)) node(n);
  // 신호기
  px(CENTER - 26, CENTER + 8, 52, 18, '#6b6f78'); px(CENTER - 6, CENTER - 34, 12, 44, '#b8bcc4');
  px(CENTER - 16, CENTER - 24, 32, 5, '#8a5a2b'); px(CENTER - 5, CENTER - 44, 10, 10, snap.escaping ? '#6f6' : now % 1000 < 500 ? '#f55' : '#933');
  text('헬기 신호기 (E)', CENTER, CENTER - 52);
  for (const [x, y, r] of snap.walls) { px(x - 16, y - 12, 32, 24, '#8a5a2b'); px(x - 14, y - 16, 6, 32, '#a8713a'); px(x + 8, y - 16, 6, 32, '#a8713a'); if (r < 1) hpbar(x, y - 22, r); }
  const liveIds = new Set();
  for (const [id, x, y, type, r] of snap.mons) {
    const key = 'm' + id; liveIds.add(key);
    let v = view.get(key);
    if (!v) view.set(key, v = { x, y });
    v.x += (x - v.x) * k; v.y += (y - v.y) * k;
    const s = MONSTERS[type].size;
    px(v.x - s, v.y - s, s * 2, s * 2, MONSTERS[type].color); px(v.x - s / 2, v.y - 4, 3, 3, '#111'); px(v.x + s / 2 - 3, v.y - 4, 3, 3, '#111');
    hpbar(v.x, v.y - s - 7, r);
    if (type === 2) text(st.mons[type], v.x, v.y + s + 10);
  }
  for (const key of view.keys()) if (typeof key === 'string' && !liveIds.has(key)) view.delete(key);
  const colors = { gatherer: '#3f7fbf', builder: '#d9902f', warrior: '#b5433a', medic: '#eee' };
  for (const p of snap.players) {
    const v = view.get(p.id), info = lob.players.find(o => o.id === p.id);
    if (!v) continue;
    ctx.globalAlpha = p.off ? 0.35 : 1;
    if (p.downed) { px(v.x - 14, v.y, 28, 10, colors[info?.job] || '#999'); text(`쓰러짐 ${p.downed}초${p.revive ? ' 구조 중' : ''}`, v.x, v.y - 8, '#f88'); }
    else {
      px(v.x - 8, v.y - 4, 16, 16, colors[info?.job] || '#999'); px(v.x - 7, v.y - 17, 14, 13, '#f1c59a'); px(v.x - 7, v.y - 19, 14, 5, '#5a3418');
      px(v.x - 4, v.y - 11, 3, 3, '#222'); px(v.x + 2, v.y - 11, 3, 3, '#222');
      if (p.swing) px(v.x + Math.cos(p.ang) * 22 - 4, v.y + Math.sin(p.ang) * 22 - 4, 8, 8, '#fff');
      hpbar(v.x, v.y - 25, p.hp / p.max);
    }
    text(info?.name || '', v.x, v.y - 29, p.id === me ? '#ff6' : '#fff');
    ctx.globalAlpha = 1;
  }
  if (snap.phase !== 'day') { // 밤: 어둠을 깔고 플레이어/신호기 주변만 밝힘
    dctx.globalCompositeOperation = 'source-over';
    dctx.clearRect(0, 0, W, H); dctx.fillStyle = 'rgba(8,10,35,0.86)'; dctx.fillRect(0, 0, W, H);
    dctx.globalCompositeOperation = 'destination-out';
    const light = (x, y, r) => {
      const sx = W / 2 + (x - cam.x) * zoom, sy = H / 2 + (y - cam.y) * zoom, g = dctx.createRadialGradient(sx, sy, r * zoom * 0.35, sx, sy, r * zoom);
      g.addColorStop(0, '#000'); g.addColorStop(1, '#0000'); dctx.fillStyle = g; dctx.fillRect(sx - r * zoom, sy - r * zoom, r * zoom * 2, r * zoom * 2);
    };
    light(CENTER, CENTER, 200);
    for (const p of snap.players) { const v = view.get(p.id); if (v) light(v.x, v.y, 150 * st.vision * (lob.players.find(o => o.id === p.id)?.job === 'medic' ? 1.4 : 1)); }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(dark, 0, 0);
  }
  // 신호기 방향 화살표
  if (Math.hypot(mine.x - CENTER, mine.y - CENTER) > 250) {
    const a = Math.atan2(CENTER - mine.y, CENTER - mine.x), r = Math.min(W, H) * 0.3;
    ctx.setTransform(1, 0, 0, 1, W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r); ctx.rotate(a);
    ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -9); ctx.lineTo(-8, 9); ctx.fill();
  }
}
requestAnimationFrame(frame);
connect();
