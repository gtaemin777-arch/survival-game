// GitHub Pages용 정적 파일을 dist/에 생성. 사용: WS_URL=wss://서버주소/ws node scripts/build.js
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const raw = (process.env.WS_URL || '').trim();
let url;
try { url = new URL(raw); } catch { fail('WS_URL이 없거나 주소 형식이 아닙니다'); }
const local = ['localhost', '127.0.0.1'].includes(url.hostname);
if (url.protocol !== 'wss:' && !(local && url.protocol === 'ws:')) fail('WS_URL은 wss:// 로 시작해야 합니다');
if (url.pathname === '/') url.pathname = '/ws';

function fail(msg) { console.error(msg); process.exit(1); }

fs.rmSync('dist', { recursive: true, force: true });
fs.cpSync('public', 'dist', { recursive: true });
fs.cpSync('shared', 'dist/shared', { recursive: true });
fs.writeFileSync('dist/config.js', `window.WS_URL = ${JSON.stringify(url.href)};\n`);
console.log('dist/ 생성 완료, 서버:', url.href);
