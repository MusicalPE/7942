/* 7942 구글 로그인 방식 (파이어베이스) — 명당처럼 "이름은 선생님 기기에만"
 * 시트 껍데기와 같은 함수 이름으로 답해 주는 연결부예요. 화면(teacher.html, index.html)은 그대로 쓰고 저장하는 곳만 바뀝니다.
 *
 * 서버에 남는 것: 반 코드, 학생 번호표(무작위 3글자), ○·X·점수, 잠긴 주관식 답, 4자리 코드의 변환값
 * 서버에 없는 것: 학생 이름, 학교 이름, 4자리 코드 원문
 *  - 명단(이름)·4자리 코드·반 열쇠는 이 반을 만든 선생님 기기에만 저장돼요. 비밀번호가 없어요.
 *  - 학생은 QR 주소의 # 뒤에 담긴 명단으로 친구 이름을 봐요. # 뒷부분은 서버로 가지 않아요.
 *  - 학생 답(주관식·강점 조사)은 반의 공개 열쇠로 잠가서 올려요. 반을 만든 기기에서만 열려요.
 */
(function () {
'use strict';
var te = new TextEncoder(), td = new TextDecoder();
var CODE_ITER = 100000, BUCKET = 256, SDK = 'https://www.gstatic.com/firebasejs/12.18.0/';
var LS_MODE = '7942_mode', LS_CID = '7942_fcid', LS_STU = '7942_f2', LS_MOCK = '7942_fmock', LS_CLS = '7942_fcls_';
function lsG(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function lsS(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
var QS = new URLSearchParams(location.search);
if (QS.has('fmock')) lsS(LS_MOCK, '1');
var MOCK = lsG(LS_MOCK) === '1';

/* ───────── 암호화 도구 ───────── */
function rand(n) { return crypto.getRandomValues(new Uint8Array(n)); }
function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); }
function ub64(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
function b64url(u8) { return b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function ub64url(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return ub64(s); }
function randId(n, A) { A = A || 'abcdefghijkmnpqrstuvwxyz23456789'; var r = rand(n), s = ''; for (var i = 0; i < n; i++) s += A[r[i] % A.length]; return s; }
async function sha(s) { return new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s))); }
// 길이를 256바이트 단위로 채워 글 길이를 짐작할 수 없게 하고, 자리(aad)를 함께 묶어 다른 자리에 옮겨 붙이면 풀리지 않게 해요
async function seal(key, obj, aad) {
  var data = te.encode(JSON.stringify(obj)), size = Math.ceil((data.length + 4) / BUCKET) * BUCKET, buf = rand(size);
  new DataView(buf.buffer).setUint32(0, data.length); buf.set(data, 4);
  var iv = rand(12);
  var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: te.encode(aad) }, key, buf));
  return { v: 1, iv: b64(iv), ct: b64(ct) };
}
async function open(key, box, aad) {
  var buf = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(box.iv), additionalData: te.encode(aad) }, key, ub64(box.ct)));
  var len = new DataView(buf.buffer).getUint32(0);
  return JSON.parse(td.decode(buf.slice(4, 4 + len)));
}
async function subKey(secret, label) { return crypto.subtle.importKey('raw', await sha('7942|' + label + '|' + secret), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']); }
var EC = { name: 'ECDH', namedCurve: 'P-256' };
async function sealTo(pub, obj, aad) {
  var eph = await crypto.subtle.generateKey(EC, true, ['deriveKey']);
  var pk = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y, ext: true }, EC, false, []);
  var k = await crypto.subtle.deriveKey({ name: 'ECDH', public: pk }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  var box = await seal(k, obj, aad), j = await crypto.subtle.exportKey('jwk', eph.publicKey);
  box.x = j.x; box.y = j.y; return box;
}
async function openFrom(priv, box, aad) {
  var pk = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: box.x, y: box.y, ext: true }, EC, false, []);
  var k = await crypto.subtle.deriveKey({ name: 'ECDH', public: pk }, priv, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return open(k, box, aad);
}
// 4자리 코드는 원문 대신 변환값만 올려요 (주소 속 소금을 섞어서, 주소 없이는 맞춰 볼 수 없게)
async function codeHash(code, k, cid) {
  var base = await crypto.subtle.importKey('raw', te.encode(String(code)), 'PBKDF2', false, ['deriveBits']);
  var bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: te.encode('7942|' + cid + '|' + k), iterations: CODE_ITER, hash: 'SHA-256' }, base, 256);
  return b64url(new Uint8Array(bits)).slice(0, 32);
}

/* ───────── 저장소: 진짜(파이어베이스) / 시험용(이 브라우저 안) ───────── */
var FB = null;
function fb() {
  if (FB) return FB;
  FB = Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')]).then(function (m) {
    var A = m[0], U = m[1], F = m[2], cfg = (window.AI_CONFIG || {}).firebase;
    if (!cfg || !cfg.projectId) throw new Error('파이어베이스 설정이 없어요.');
    var app = A.getApps().length ? A.getApp() : A.initializeApp(cfg), auth = U.getAuth(app), db = F.getFirestore(app);
    return new Promise(function (res) { var off = U.onAuthStateChanged(auth, function () { off(); res({ U: U, F: F, auth: auth, db: db }); }); });
  }, function () { FB = null; throw new Error('인터넷 연결을 확인해 주세요.'); });
  return FB;
}
function uOf(u) { return u ? { uid: u.uid, email: u.email || '', anon: !!u.isAnonymous } : null; }
var REAL = {
  user: function () { return fb().then(function (x) { return uOf(x.auth.currentUser); }); },
  google: function () { return fb().then(function (x) { var p = new x.U.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); return x.U.signInWithPopup(x.auth, p).then(function (r) { return uOf(r.user); }); }); },
  anon: function () { return fb().then(function (x) { return x.auth.currentUser ? uOf(x.auth.currentUser) : x.U.signInAnonymously(x.auth).then(function (r) { return uOf(r.user); }); }); },
  out: function () { return fb().then(function (x) { return x.U.signOut(x.auth); }); },
  get: function (p) { return fb().then(function (x) { return x.F.getDoc(x.F.doc(x.db, p)); }).then(function (s) { return s.exists() ? s.data() : null; }); },
  set: function (p, d, merge) { return fb().then(function (x) { return x.F.setDoc(x.F.doc(x.db, p), d, merge ? { merge: true } : {}); }); },
  list: function (c, w) { return fb().then(function (x) { var col = x.F.collection(x.db, c); return x.F.getDocs(w ? x.F.query(col, x.F.where(w[0], w[1], w[2])) : col); }).then(function (q) { var o = []; q.forEach(function (d) { o.push({ id: d.id, d: d.data() }); }); return o; }); },
  batch: function (ops) {
    return fb().then(function (x) {
      var chunks = []; for (var i = 0; i < ops.length; i += 400) chunks.push(ops.slice(i, i + 400));
      return chunks.reduce(function (pr, ch) { return pr.then(function () { var b = x.F.writeBatch(x.db); ch.forEach(function (o) { var r = x.F.doc(x.db, o.p); if (o.t === 'del') b.delete(r); else b.set(r, o.d, o.merge ? { merge: true } : {}); }); return b.commit(); }); }, Promise.resolve());
    });
  }
};
// 시험용: 규칙은 흉내만 내요 (새로 쓰기 전용 문서 덮어쓰기 막기, 마감된 회차에 제출 막기)
function mdb() { try { return JSON.parse(lsG('7942_fmock_db') || '{}'); } catch (e) { return {}; } }
function msave(d) { lsS('7942_fmock_db', JSON.stringify(d)); }
function denied() { var e = new Error('권한이 없어요.'); e.code = 'permission-denied'; return e; }
function mmerge(a, b) { var o = {}; Object.keys(a || {}).forEach(function (k) { o[k] = a[k]; }); Object.keys(b).forEach(function (k) { o[k] = b[k]; }); return o; }
var FAKE = {
  user: function () { var u = lsG('7942_fmock_u'); return Promise.resolve(u ? JSON.parse(u) : null); },
  google: function () { var u = { uid: 'mock-teacher', email: 'teacher@example.com', anon: false }; lsS('7942_fmock_u', JSON.stringify(u)); return Promise.resolve(u); },
  anon: function () { return FAKE.user().then(function (u) { if (u) return u; u = { uid: 'anon-' + randId(6), email: '', anon: true }; lsS('7942_fmock_u', JSON.stringify(u)); return u; }); },
  out: function () { lsS('7942_fmock_u', null); return Promise.resolve(); },
  get: function (p) { var d = mdb()[p]; return Promise.resolve(d ? JSON.parse(JSON.stringify(d)) : null); },
  set: function (p, d, merge) { return FAKE.batch([{ t: 'set', p: p, d: d, merge: merge }]); },
  list: function (c, w) { var db = mdb(), o = []; Object.keys(db).forEach(function (p) { if (p.indexOf(c + '/') !== 0 || p.slice(c.length + 1).indexOf('/') >= 0) return; if (w && db[p][w[0]] !== w[2]) return; o.push({ id: p.slice(c.length + 1), d: JSON.parse(JSON.stringify(db[p])) }); }); return Promise.resolve(o); },
  batch: function (ops) {
    var db = mdb();
    for (var i = 0; i < ops.length; i++) {
      var o = ops[i];
      if (o.t === 'create') { if (db[o.p]) return Promise.reject(denied()); var m = o.p.match(/^(classes\/[^/]+\/rounds\/[^/]+)\/resp\//); if (m && (db[m[1]] || {}).status !== '진행중') return Promise.reject(denied()); }
    }
    ops.forEach(function (o) { if (o.t === 'del') delete db[o.p]; else db[o.p] = JSON.parse(JSON.stringify(o.merge ? mmerge(db[o.p], o.d) : o.d)); });
    msave(db); return Promise.resolve();
  }
};
var S = MOCK ? FAKE : REAL;

/* ───────── 자리(문서 위치) ───────── */
var P = {
  cls: function (c) { return 'classes/' + c; }, code: function (c, h) { return 'classes/' + c + '/codes/' + h; }, codes: function (c) { return 'classes/' + c + '/codes'; },
  rounds: function (c) { return 'classes/' + c + '/rounds'; }, round: function (c, r) { return 'classes/' + c + '/rounds/' + r; },
  resp: function (c, r, s) { return 'classes/' + c + '/rounds/' + r + '/resp/' + s; }, done: function (c, r, s) { return 'classes/' + c + '/rounds/' + r + '/done/' + s; },
  card: function (c, id) { return 'classes/' + c + '/cards/' + id; }, cards: function (c) { return 'classes/' + c + '/cards'; }
};

function defaultSettings() {
  return {
    title: '우리반 친구들은?!',
    intro: '우리 반 친구들과 함께 지내면서 느낀 점을 솔직하게 써 보세요. 여러분이 쓴 내용은 선생님만 볼 수 있어요.',
    questions: ['우리 반은 "나"에게 어떤 반인가요?', '나는 우리 반 친구들에게 어떤 아이일까요?', '지금까지 지내면서 좋았던 점은?', '지금까지 지내면서 어려웠던 점은?', '우리 반에게 바라는 점은 무엇인가요?'],
    requireAllRelations: true, relScale: 3, praiseMode: 'gender', praiseMale: 1, praiseFemale: 1, praiseAny: 2, praiseRequired: true,
    praiseQuestion: '이 친구가 친구 관계에서 칭찬받을 점은 무엇인가요? 이 친구와 친해지고 싶은 이유는?',
    conflictMax: 2, conflictQuestion: '이 친구가 친구 관계에서 고쳐야 할 점은 무엇인가요? 이 친구와 사이가 좋지 않은 이유는?', askTeacherMessage: true
  };
}
function mergeSettings(st) { var d = defaultSettings(); Object.keys(st || {}).forEach(function (k) { d[k] = st[k]; }); return d; }
function p2(n) { return ('0' + n).slice(-2); }
function fmtDate(ms) { var d = new Date(ms); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function fmtTime(ms) { var d = new Date(ms); return fmtDate(ms) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); }
function newCode(used) {
  for (var i = 0; i < 500; i++) {
    var c = ('000' + (crypto.getRandomValues(new Uint32Array(1))[0] % 10000)).slice(-4);
    if (used[c] || /^(\d)\1{3}$/.test(c) || '0123456789'.indexOf(c) >= 0 || '9876543210'.indexOf(c) >= 0) continue;
    used[c] = true; return c;
  }
  throw new Error('코드를 만들 수 없어요.');
}
function roundsOf(list) {
  return list.map(function (x) { var st = {}; try { st = JSON.parse(x.d.settings || '{}'); } catch (e) {} return { id: x.id, name: String(x.d.name || ''), created: String(x.d.created || ''), status: String(x.d.status || ''), settings: mergeSettings(st) }; })
    .sort(function (a, b) { return Number(a.id.replace(/\D/g, '')) - Number(b.id.replace(/\D/g, '')); });
}

async function exportMatrix(rid) {
  var round = (await readRounds()).filter(function (r) { return r.id === rid; })[0], roster = (await readRoster()).filter(function (s) { return s.status !== '전출'; }), resp = {};
  (await readResponses(rid)).forEach(function (r) { resp[r.sid] = r; });
  function nv(v) { v = String(v || ''); return v === '5' || v === '4' ? 'o' : v === '3' ? 't' : v === '2' || v === '1' ? 'x' : v; }
  var grid = [[''].concat(roster.map(function (s) { return s.name; })).concat(['긍정성(준 ○)', '부정성(준 X)'])];
  roster.forEach(function (a) {
    var r = resp[a.id], row = [a.name], po = 0, ne = 0;
    roster.forEach(function (b) { var raw = r && r.rel[b.id], v = nv(raw); if (v === 'o') po++; if (v === 'x') ne++; row.push(a.id === b.id ? '' : /^[1-5]$/.test(String(raw || '')) ? raw : v === 'o' ? 'o' : v === 'x' ? 'x' : ''); });
    row.push(r ? po : '', r ? ne : ''); grid.push(row);
  });
  var oR = ['○ 받은 수'], xR = ['X 받은 수'], iR = ['관심도'], lR = ['호감도'];
  roster.forEach(function (b) { var o = 0, x = 0; roster.forEach(function (a) { var r = resp[a.id]; if (r && a.id !== b.id) { var v = nv(r.rel[b.id]); if (v === 'o') o++; if (v === 'x') x++; } }); oR.push(o); xR.push(x); iR.push(o + x); lR.push(o - x); });
  grid.push(oR, xR, iR, lR, [], ['가로줄 = 그 학생이 준 표시, 세로줄 = 받은 표시']);
  var csv = '﻿' + grid.map(function (r) { return r.map(function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n');
  var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = ('분석표_' + (round ? round.name : rid)).replace(/[\\/:*?"<>|]/g, '_') + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  return '';
}

/* ───────── 이 기기에만 두는 반 자료 ─────────
   { v:2, cid, label, k(주소 소금), qv(주소 판), priv(반 열쇠), roster:[{id,no,name,gender,status}], codes:{id:{c,h}}, cards:{} } */
var st = { cid: lsG(LS_CID), L: null, priv: null };
function localOf(cid) { try { var d = JSON.parse(lsG(LS_CLS + cid) || 'null'); return d && d.cid === cid ? d : null; } catch (e) { return null; } }
function saveLocal() { lsS(LS_CLS + st.cid, JSON.stringify(st.L)); }
function noLocal() { var e = new Error('이 기기에는 이 반의 명단이 없어요.'); e.code = 'no-local'; return e; }
async function needTeacher() { var u = await S.user(); if (!u || u.anon) throw new Error('구글 로그인이 풀렸어요. [다른 반 열기]를 눌러 다시 로그인해 주세요.'); return u; }
async function ensureT() {
  await needTeacher();
  if (st.L && st.priv) return;
  if (!st.cid) throw new Error('열 반을 먼저 골라 주세요.');
  var L = localOf(st.cid); if (!L) throw noLocal();
  st.L = L; st.priv = await crypto.subtle.importKey('jwk', L.priv, EC, false, ['deriveKey']);
}
async function teacherLogin() {
  await ensureT();
  S.set(P.cls(st.cid), { lastUsed: Date.now() }, true).catch(function () {});
  return 'cloud';
}
function readRoster() {
  return st.L.roster.map(function (s) { return { id: s.id, no: Number(s.no) || 0, name: s.name, gender: s.gender, code: (st.L.codes[s.id] || {}).c || '', status: s.status || '재학' }; }).sort(function (a, b) { return a.no - b.no; });
}
function bumpOp() { st.L.qv = (st.L.qv || 1) + 1; return { t: 'set', p: P.cls(st.cid), d: { qv: st.L.qv, lastUsed: Date.now() }, merge: true }; }
async function saveRoster(rows) {
  var c = st.cid, old = {}, used = {}, ids = {}, codes = {}, out = [], ops = [];
  readRoster().forEach(function (s) { old[s.id] = s; used[s.code] = true; ids[s.id] = 1; });
  rows = (rows || []).filter(function (r) { return String(r.name || '').trim(); });
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i], o = r.id && old[r.id], id = o ? o.id : '', cd = o && st.L.codes[id];
    if (!id) { do { id = randId(3); } while (ids[id]); ids[id] = 1; }
    if (!cd) { var nc = newCode(used); cd = { c: nc, h: await codeHash(nc, st.L.k, c) }; ops.push({ t: 'set', p: P.code(c, cd.h), d: { sid: id } }); }
    codes[id] = cd; out.push({ id: id, no: Number(r.no) || 0, name: String(r.name).trim(), gender: String(r.gender || '').trim(), status: String(r.status || '재학') });
  }
  Object.keys(st.L.codes).forEach(function (id) { if (!codes[id]) ops.push({ t: 'del', p: P.code(c, st.L.codes[id].h) }); });
  var prev = JSON.stringify(st.L.roster.map(function (s) { return [s.id, s.no, s.name, s.gender, s.status]; }));
  var next = JSON.stringify(out.map(function (s) { return [s.id, s.no, s.name, s.gender, s.status]; }));
  if (prev !== next) ops.push(bumpOp());
  await S.batch(ops);
  st.L.roster = out; st.L.codes = codes; saveLocal();
  return readRoster();
}
async function regenCodes(ids) {
  var c = st.cid, used = {}, ops = [], codes = {};
  readRoster().forEach(function (s) { used[s.code] = true; codes[s.id] = st.L.codes[s.id]; });
  for (var i = 0; i < st.L.roster.length; i++) {
    var s = st.L.roster[i]; if (ids && ids.indexOf(s.id) < 0) continue;
    if (codes[s.id]) ops.push({ t: 'del', p: P.code(c, codes[s.id].h) });
    var nc = newCode(used); codes[s.id] = { c: nc, h: await codeHash(nc, st.L.k, c) }; ops.push({ t: 'set', p: P.code(c, codes[s.id].h), d: { sid: s.id } });
  }
  await S.batch(ops); st.L.codes = codes; saveLocal();
  return readRoster();
}

/* ───────── 회차·응답 ───────── */
async function readRounds() { return roundsOf(await S.list(P.rounds(st.cid))); }
async function createRound(name) {
  var rounds = await readRounds(), prev = rounds[rounds.length - 1], maxN = 0, ops = [];
  rounds.forEach(function (r) { var n = Number(r.id.replace(/\D/g, '')); if (n > maxN) maxN = n; if (r.status === '진행중') ops.push({ t: 'set', p: P.round(st.cid, r.id), d: { status: '마감' }, merge: true }); });
  ops.push({ t: 'set', p: P.round(st.cid, 'R' + (maxN + 1)), d: { name: String(name || (maxN + 1) + '회차'), created: fmtDate(Date.now()), status: '진행중', settings: JSON.stringify(prev ? prev.settings : defaultSettings()) } });
  await S.batch(ops); return readRounds();
}
async function updateRound(rid, patch) {
  var rounds = await readRounds(), ops = [];
  rounds.forEach(function (r) {
    if (r.id === rid) { var d = {}; if (patch.name != null) d.name = String(patch.name); if (patch.status) d.status = patch.status; if (patch.settings) d.settings = JSON.stringify(mergeSettings(patch.settings)); ops.push({ t: 'set', p: P.round(st.cid, rid), d: d, merge: true }); }
    else if (patch.status === '진행중' && r.status === '진행중') ops.push({ t: 'set', p: P.round(st.cid, r.id), d: { status: '마감' }, merge: true });
  });
  await S.batch(ops); return readRounds();
}
async function readResponses(rid) {
  var c = st.cid, ro = {}; readRoster().forEach(function (s) { ro[s.id] = s; });
  function nm(id) { return (ro[id] || {}).name || ''; }
  var list = await S.list(P.round(c, rid) + '/resp');
  return Promise.all(list.map(async function (x) {
    var d = x.d, o = {}; try { o = await openFrom(st.priv, d.box, 'resp|' + c + '|' + rid + '|' + x.id); } catch (e) {}
    function picks(arr, rs) { return (arr || []).map(function (p, i) { return { id: p.id, name: nm(p.id), slot: String(p.slot || ''), reason: String((rs || [])[i] || '') }; }); }
    return { rid: rid, sid: x.id, no: (ro[x.id] || {}).no || '', name: nm(x.id), time: fmtTime(d.t), answers: o.answers || [], rel: d.rel || {}, praise: picks(d.praise, o.pr), conflict: picks(d.conflict, o.cr), message: String(o.message || '') };
  }));
}
async function cardId(c, t) { return b64url(await sha('7942-card-id|' + c + '|' + t)).slice(0, 24); }
async function deleteRound(rid) {
  var c = st.cid, ops = [], map = st.L.cards || {}, base = P.round(c, rid);
  (await S.list(base + '/resp')).forEach(function (x) { ops.push({ t: 'del', p: base + '/resp/' + x.id }); });
  (await S.list(base + '/done')).forEach(function (x) { ops.push({ t: 'del', p: base + '/done/' + x.id }); });
  var ks = Object.keys(map).filter(function (k) { return k.indexOf(rid + '|') === 0; });
  for (var i = 0; i < ks.length; i++) ops.push({ t: 'del', p: P.card(c, await cardId(c, map[ks[i]].t)) });
  ops.push({ t: 'del', p: base });
  await S.batch(ops);
  ks.forEach(function (k) { delete map[k]; }); st.L.cards = map; saveLocal();
  return readRounds();
}
async function resetResponse(rid, sid) { await S.batch([{ t: 'del', p: P.resp(st.cid, rid, sid) }, { t: 'del', p: P.done(st.cid, rid, sid) }]); return readResponses(rid); }

/* ───────── 강점 카드 짧은 주소 ─────────
   주소 끝의 10글자에서 문서 자리와 열쇠를 따로 만들어요. 서버에는 잠긴 카드만 있어서 주소를 받은 사람만 풀 수 있어요. */
async function shareCards(rid, items) {
  var c = st.cid, map = st.L.cards || (st.L.cards = {}), out = {}, ops = [], resp = {}, ro = {};
  var round = (await readRounds()).filter(function (r) { return r.id === rid; })[0];
  (await readResponses(rid)).forEach(function (r) { resp[r.sid] = r; });
  readRoster().forEach(function (s) { ro[s.id] = s; });
  items = (items || []).slice(0, 60);
  for (var i = 0; i < items.length; i++) {
    var it = items[i], sid = String(it.sid || ''); if (!sid) continue;
    var k = rid + '|' + sid, ent = map[k] || (map[k] = { t: randId(10, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'), m: '' });
    if (it.msg != null) ent.m = String(it.msg).slice(0, 200);
    out[sid] = ent.t;
    if (!resp[sid] || !ro[sid] || !round) continue;
    var key = await subKey(c + '|' + ent.t, 'card');
    ops.push({ t: 'set', p: P.card(c, await cardId(c, ent.t)), d: { rid: rid, t: Date.now(), b: JSON.stringify(await seal(key, { n: ro[sid].name, r: round.name, a: resp[sid].answers[0] || '', m: ent.m }, 'card|' + c)) } });
  }
  await S.batch(ops); saveLocal();
  return out;
}
async function cardOpen(c, t) {
  var id = await cardId(c, t), d;
  if (MOCK) d = await S.get(P.card(c, id));
  else {
    var cfg = (window.AI_CONFIG || {}).firebase || {};
    var r = await fetch('https://firestore.googleapis.com/v1/projects/' + cfg.projectId + '/databases/(default)/documents/' + P.card(c, id) + '?key=' + cfg.apiKey);
    if (r.ok) { var j = await r.json(); d = { b: ((j.fields || {}).b || {}).stringValue }; }
  }
  if (!d || !d.b) throw new Error('카드를 찾지 못했어요. 선생님께 받은 주소를 다시 확인해 주세요.');
  return open(await subKey(c + '|' + t, 'card'), JSON.parse(d.b), 'card|' + c);
}

/* ───────── 학생용 주소: ?f=반코드#판.소금.명단 ─────────
   명단 = 번호표·번호·이름·성별 (전출 학생 빼고). # 뒤는 서버로 가지 않아요. */
function packList(L) {
  var rows = L.roster.filter(function (s) { return s.status !== '전출'; }).sort(function (a, b) { return a.no - b.no; })
    .map(function (s) { return [s.id, s.no, s.name.replace(/[\u001e\u001f]/g, ''), s.gender === '남' ? 'm' : s.gender === '여' ? 'f' : ''].join('\u001f'); });
  return L.qv + '.' + L.k + '.' + b64url(te.encode(rows.join('\u001e')));
}
function unpackList(frag) {
  var m = String(frag || '').match(/^(\d+)\.([A-Za-z0-9_-]{16,})\.([A-Za-z0-9_-]*)$/); if (!m) return null;
  var list = []; try { var t = td.decode(ub64url(m[3])); if (t) t.split('\u001e').forEach(function (r) { var a = r.split('\u001f'); list.push({ id: a[0], no: Number(a[1]) || 0, name: a[2] || '', gender: a[3] === 'm' ? '남' : a[3] === 'f' ? '여' : '' }); }); } catch (e) { return null; }
  return { qv: Number(m[1]), k: m[2], list: list };
}

/* ───────── 학생 ───────── */
function stu() { try { var s = JSON.parse(lsG(LS_STU) || 'null'); if (!s || !s.c) return null; var u = unpackList(s.f); return u ? { c: s.c, qv: u.qv, k: u.k, list: u.list } : null; } catch (e) { return null; } }
var OLD_URL = '학생용 주소가 바뀌었어요. 선생님께 새 주소(QR)를 받아 주세요.';
async function studentLogin(code) {
  var s = stu(); if (!s) throw new Error('연결된 반이 없어요.');
  var bad = '코드가 맞지 않아요. 선생님께 받은 4자리 숫자를 다시 확인해 주세요.';
  code = String(code || '').replace(/\D/g, ''); if (code.length !== 4) throw new Error(bad);
  await S.anon();
  var cls = await S.get(P.cls(s.c)); if (!cls) throw new Error('반을 찾지 못했어요. 선생님께 여쭤 보세요.');
  if (Number(cls.qv) !== s.qv) throw new Error(OLD_URL);
  var h = await codeHash(code, s.k, s.c), hit = await S.get(P.code(s.c, h));
  var me = hit && s.list.filter(function (x) { return x.id === hit.sid; })[0];
  if (!me) throw new Error(bad);
  var round = roundsOf(await S.list(P.rounds(s.c), ['status', '==', '진행중']))[0];
  if (!round) throw new Error('지금은 설문 기간이 아니에요. 선생님께 여쭤 보세요.');
  return {
    token: ['c', me.id, round.id, h].join('|'), rid: round.id, name: me.name, roundName: round.name, submitted: !!(await S.get(P.done(s.c, round.id, me.id))),
    friends: s.list.filter(function (x) { return x.id !== me.id; }).map(function (x) { return { id: x.id, name: x.name, gender: x.gender }; }), settings: round.settings
  };
}
async function studentSubmit(token, data) {
  var s = stu(), t = String(token || '').split('|');
  if (!s || t[0] !== 'c' || t.length !== 4) throw new Error('들어온 지 오래되어 다시 코드를 넣어야 해요. (적은 내용은 이 기기에 남아 있어요)');
  var sid = t[1], rid = t[2], h = t[3], c = s.c;
  await S.anon();
  var cls = await S.get(P.cls(c)); if (!cls || !cls.pub) throw new Error('반을 찾지 못했어요. 선생님께 여쭤 보세요.');
  var valid = {}; s.list.forEach(function (x) { if (x.id !== sid) valid[x.id] = 1; });
  var rel = {}; Object.keys(data.rel || {}).forEach(function (k) { var v = data.rel[k]; if (valid[k] && /^(o|t|x|[1-5])$/.test(String(v))) rel[k] = String(v); });
  function picks(arr) { var seen = {}; return (arr || []).filter(function (p) { return p && valid[p.id] && !seen[p.id] && (seen[p.id] = true); }).slice(0, 10); }
  var pr = picks(data.praise), cr = picks(data.conflict);
  function ids(a) { return a.map(function (p) { return { id: p.id, slot: String(p.slot || '') }; }); }
  function why(a) { return a.map(function (p) { return String(p.reason || '').slice(0, 500); }); }
  var box = await sealTo(cls.pub, { answers: (data.answers || []).slice(0, 20).map(function (a) { return String(a || '').slice(0, 1000); }), pr: why(pr), cr: why(cr), message: String(data.message || '').slice(0, 1000) }, 'resp|' + c + '|' + rid + '|' + sid);
  try {
    await S.batch([{ t: 'create', p: P.resp(c, rid, sid), d: { h: h, t: Date.now(), rel: rel, praise: ids(pr), conflict: ids(cr), box: box } }, { t: 'create', p: P.done(c, rid, sid), d: { t: Date.now() } }]);
  } catch (e) {
    if (await S.get(P.done(c, rid, sid)).catch(function () { return null; })) throw new Error('이미 제출했어요.');
    var r = await S.get(P.round(c, rid)).catch(function () { return null; });
    if (!r || r.status !== '진행중') throw new Error('설문이 마감되었어요.');
    throw new Error('보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.');
  }
  return true;
}

/* ───────── 반 만들기·고르기·옮기기·지우기 ───────── */
async function listClasses() {
  var u = await needTeacher();
  return (await S.list('classes', ['owner', '==', u.uid])).map(function (x) { return { cid: x.id, label: String(x.d.label || ''), created: fmtDate(x.d.created || 0), at: x.d.created || 0, here: !!localOf(x.id), old: !x.d.qv }; }).sort(function (a, b) { return b.at - a.at; });
}
function select(cid) { st.L = st.priv = null; st.cid = cid || ''; lsS(LS_CID, cid || null); lsS(LS_MODE, cid ? 'cloud' : null); }
async function createClass(label) {
  var u = await needTeacher();
  var cid; do { cid = randId(8); } while (await S.get(P.cls(cid)));
  var pair = await crypto.subtle.generateKey(EC, true, ['deriveKey']), pub = await crypto.subtle.exportKey('jwk', pair.publicKey), prv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  var L = { v: 2, cid: cid, label: String(label || '').slice(0, 40), k: b64url(rand(16)), qv: 1, priv: prv, roster: [], codes: {}, cards: {} };
  await S.set(P.cls(cid), { owner: u.uid, label: L.label, created: Date.now(), lastUsed: Date.now(), pub: { x: pub.x, y: pub.y }, qv: 1, v: 2 });
  select(cid); st.L = L; saveLocal(); await ensureT();
  return { cid: cid };
}
// 새 주소 만들기: 소금을 바꿔 예전 학생용 주소(QR)를 못 쓰게 해요. 4자리 코드와 답은 그대로예요.
async function rotate() {
  await ensureT();
  var c = st.cid, k = b64url(rand(16)), ops = [], codes = {};
  for (var i = 0; i < st.L.roster.length; i++) { var s = st.L.roster[i], o = st.L.codes[s.id]; if (!o) continue; ops.push({ t: 'del', p: P.code(c, o.h) }); codes[s.id] = { c: o.c, h: await codeHash(o.c, k, c) }; ops.push({ t: 'set', p: P.code(c, codes[s.id].h), d: { sid: s.id } }); }
  ops.push(bumpOp());
  await S.batch(ops); st.L.k = k; st.L.codes = codes; saveLocal();
}
async function wipeServer(c) {
  var ops = [], rounds = await S.list(P.rounds(c));
  for (var i = 0; i < rounds.length; i++) {
    var b = P.round(c, rounds[i].id);
    (await S.list(b + '/resp')).forEach(function (x) { ops.push({ t: 'del', p: b + '/resp/' + x.id }); });
    (await S.list(b + '/done')).forEach(function (x) { ops.push({ t: 'del', p: b + '/done/' + x.id }); });
    ops.push({ t: 'del', p: b });
  }
  (await S.list(P.codes(c))).forEach(function (x) { ops.push({ t: 'del', p: P.code(c, x.id) }); });
  (await S.list(P.cards(c))).forEach(function (x) { ops.push({ t: 'del', p: P.card(c, x.id) }); });
  // 1차(비밀번호 방식) 시험 반에 남은 문서
  ['priv/keys', 'priv/cards', 'pub/roster'].forEach(function (p) { ops.push({ t: 'del', p: P.cls(c) + '/' + p }); });
  await S.batch(ops); await S.batch([{ t: 'del', p: P.cls(c) }]);
  lsS(LS_CLS + c, null);
}
async function deleteClass(cid) {
  await needTeacher();
  var c = cid || st.cid; await wipeServer(c);
  if (c === st.cid) select('');
}
// 다른 기기로 옮기기: 이 반 파일을 내려받아 다른 기기에서 열어요 (이름·코드·반 열쇠가 들어 있어 소중히 보관)
function exportFile() {
  var name = ('7942_' + (st.L.label || st.cid) + '_반파일.json').replace(/[\\/:*?"<>|]/g, '_');
  var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(st.L)], { type: 'application/json' })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  return name;
}
async function importFile(text, cid) {
  var u = await needTeacher(), L;
  try { L = JSON.parse(text); } catch (e) { throw new Error('7942 반 파일이 아니에요.'); }
  if (!L || L.v !== 2 || !L.cid || !L.priv || !Array.isArray(L.roster)) throw new Error('7942 반 파일이 아니에요.');
  if (cid && L.cid !== cid) throw new Error('다른 반의 파일이에요. (파일 속 반 코드 ' + L.cid + ')');
  var cls = await S.get(P.cls(L.cid)).catch(function () { return null; });
  if (!cls || cls.owner !== u.uid) throw new Error('이 구글 계정으로 만든 반이 아니에요. 반을 만든 계정으로 로그인해 주세요.');
  if (Number(cls.qv) !== Number(L.qv)) L.qv = Number(cls.qv) || L.qv;
  lsS(LS_CLS + L.cid, JSON.stringify(L)); select(L.cid); await ensureT();
  return { cid: L.cid, label: L.label };
}

/* ───────── 화면이 부르는 곳 ───────── */
var TEACH = {
  teacherInit: async function () { return { roster: readRoster(), rounds: await readRounds(), url: '', shell: 99, sheetUrl: '', defaultPw: false, label: st.L.label || '' }; },
  saveRoster: saveRoster, regenCodes: regenCodes, createRound: createRound, updateRound: updateRound, deleteRound: deleteRound,
  getRoundData: async function (rid) { return { rid: rid, responses: await readResponses(rid) }; },
  resetResponse: resetResponse, exportMatrix: exportMatrix, shareCards: shareCards
};
function call(fn, args) {
  args = args || [];
  if (fn === 'studentLogin') return studentLogin(args[0]);
  if (fn === 'studentSubmit') return studentSubmit(args[0], args[1]);
  if (fn === 'teacherLogin') return teacherLogin();
  if (!TEACH[fn]) return Promise.reject(new Error('구글 로그인 방식에서는 쓰지 않는 기능이에요: ' + fn));
  return ensureT().then(function () { return TEACH[fn].apply(null, args.slice(1)); });
}
function base() { return location.origin + location.pathname.replace(/[^/]*$/, ''); }
window.CLOUD = {
  call: call, mock: MOCK,
  teacherOn: function () { return lsG(LS_MODE) === 'cloud' && !!st.cid; },
  cid: function () { return st.cid; }, label: function () { return (st.L || localOf(st.cid) || {}).label || ''; },
  hasLocal: function (cid) { return !!localOf(cid || st.cid); },
  user: function () { return S.user(); }, signIn: function () { return S.google(); },
  signOut: function () { st.L = st.priv = null; return S.out(); },
  lock: function () { st.L = st.priv = null; },
  listClasses: listClasses, createClass: createClass, select: select, rotate: rotate, deleteClass: deleteClass,
  exportFile: exportFile, importFile: importFile,
  studentUrl: function () { return base() + '?f=' + st.cid + '#' + packList(st.L); },
  cardUrl: function (t) { return base() + 'card.html?f=' + st.cid + '-' + t; },
  cardOpen: cardOpen,
  stu: stu, stuSet: function (c, frag) { lsS(LS_STU, c && frag ? JSON.stringify({ c: c, f: frag }) : null); }, stuOk: function (frag) { return !!unpackList(frag); }
};
})();
