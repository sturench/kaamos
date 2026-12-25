'use strict';
// The Red Nose Case: offline two-phone puzzle app. No network needed after the first load.
const BUILD = '20261225-083252';
const LS = 'rnc.state.v1';
const ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O, no 1/I
const NAME = { joseph: 'Joseph', piper: 'Piper' };
const other = r => (r === 'joseph' ? 'piper' : 'joseph');
const pron = r => (r === 'piper' ? ['she', 'her'] : ['he', 'his']);
const te = new TextEncoder(), td = new TextDecoder();
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

let BOX = null;   // content.enc.json (encrypted)
let C = null;     // decrypted content
let GM = null;    // decrypted GM data, only while the GM menu is open
let CODES = {};   // door id -> { sync, counter }
let S = load();   // this phone's saved state
let ui = {};      // screen-only state

// ---------- persistence ----------
function blank() { return { v: 1, phrase: null, role: null, doors: {}, hints: {}, bonus: {}, extras: {}, accuse: { who: '', why: '', where: '' }, finale: null, log: [] }; }
function load() {
  try { const s = JSON.parse(localStorage.getItem(LS)); if (s && s.v === 1) return Object.assign(blank(), s); } catch (e) { }
  return blank();
}
function save() { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { toast('Could not save on this phone (private browsing?)'); } }
function log(type, msg) { S.log.push({ t: Date.now(), type, msg }); if (S.log.length > 400) S.log.shift(); save(); }

// ---------- crypto (WebCrypto) ----------
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function openBox(box, pass) {
  const base = await crypto.subtle.importKey('raw', te.encode(norm(pass)), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(box.salt), iterations: box.iter, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(td.decode(pt));
}
async function hashOf(saltB64, text) {
  const s = unb64(saltB64), t = te.encode(norm(text)), all = new Uint8Array(s.length + t.length);
  all.set(s); all.set(t, s.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function deriveCodes() {
  const key = await crypto.subtle.importKey('raw', unb64(C.codeSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  CODES = {};
  for (const d of C.doors) {
    CODES[d.id] = {};
    for (const p of ['sync', 'counter']) {
      const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, te.encode(d.id + '|' + p)));
      CODES[d.id][p] = [...mac.slice(0, 4)].map(b => ALPHA[b % 32]).join('');
    }
  }
}
async function unlock(phrase) { C = await openBox(BOX.main, phrase); await deriveCodes(); }

// ---------- game rules ----------
const door = id => C.doors.find(d => d.id === id);
const solved = id => !!(S.doors[id] && S.doors[id].solved);
const visible = d => !d.bonus || S.bonus[d.id] || solved(d.id);
const isSplit = d => d.who === 'both' && !!(d.content.joseph || d.content.piper);
function doorStatus(d) {
  if (solved(d.id)) return 'solved';
  if (!d.prereqs.every(solved)) return 'locked';
  if (d.who !== 'both' && d.who !== S.role) return 'counter';
  if (S.doors[d.id] && S.doors[d.id].answered) return 'needcs';
  return 'open';
}
function markSolved(id, via) {
  S.doors[id] = Object.assign(S.doors[id] || {}, { solved: true, via, at: Date.now() });
  log(via === 'gm' ? 'gm' : 'solve', `Door ${id} solved (${via})`);
}
const finaleReady = () => C.finale.requires.every(solved);
function kindLabel(d) {
  if (d.who !== 'both') return `${NAME[d.who]}'s solo door`;
  return (d.bonus ? 'Bonus · ' : '') + (isSplit(d) ? 'Split: you each hold half' : 'Shared: either of you can solve');
}
// "door 3", "doors 2J and 2P", "doors 1, 2 and 3"
function needs(d) {
  const ids = d.prereqs.filter(p => !solved(p));
  return (ids.length > 1 ? 'doors ' : 'door ') + (ids.length > 1 ? ids.slice(0, -1).join(', ') + ' and ' + ids[ids.length - 1] : ids[0] || '');
}

// ---------- UI helpers ----------
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(ui.tt); ui.tt = setTimeout(() => t.classList.remove('on'), 2800); }
function ask(html, { input = null, ok = 'Yes', cancel = 'Cancel' } = {}) {
  return new Promise(res => {
    const m = $('#modal');
    m.innerHTML = `<form class="sheet" id="askf">${html}${input ? `<input id="askin" ${input}>` : ''}
      <div class="row" style="margin-top:14px"><button type="button" class="ghost" id="askno">${esc(cancel)}</button><button id="askyes">${esc(ok)}</button></div></form>`;
    m.hidden = false;
    const done = v => { m.hidden = true; m.innerHTML = ''; res(v); };
    $('#askno').onclick = () => done(false);
    $('#askf').onsubmit = e => { e.preventDefault(); e.stopPropagation(); done(input ? $('#askin').value : true); };
    if (input) setTimeout(() => { const i = $('#askin'); if (i) i.focus(); }, 50);
  });
}
const go = h => { if (location.hash === h) render(); else location.hash = h; };
const field = (id, extra = '') => `<input id="${id}" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" ${extra}>`;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function header() {
  return `<header class="top"><button class="title" id="title"><span class="nose"></span>${esc(C ? C.title : 'The Red Nose Case')}</button>
    ${C && C.sample ? '<span class="badge sample">SAMPLE</span>' : ''}${C && S.role ? `<span class="badge me">${S.role.toUpperCase()}</span>` : ''}</header>`;
}
function tabs(on) {
  const t = (h, k, label) => `<button data-go="${h}" class="${on === k ? 'on' : ''}">${label}</button>`;
  return `<nav class="tabs">${t('#/', 'doors', 'Doors')}${t('#/evidence', 'evidence', 'Evidence')}${t('#/code', 'code', 'Codes')}</nav>`;
}

// ---------- views ----------
function viewLocked(err) {
  return `<section class="lock">${header()}<div class="bignose"></div>
    <h1>The case is sealed</h1>
    <p class="muted">Wait for the Inspector. When the Inspector says the words, type them here.</p>
    <form id="unlockf">${field('phrase', 'placeholder="The Inspector\'s words" aria-label="Start phrase"')}
      <button id="unlockb">Open the case</button><p class="msg bad" id="lockmsg">${esc(err || '')}</p></form>
    ${standalone() ? '' : `<div class="card tip"><b>Before the trip:</b> add this to your Home Screen and open it from there once, while you still have internet. After that it works with no signal.<br>
      <b>iPhone:</b> Share → Add to Home Screen. <b>Android:</b> ⋮ menu → Add to Home screen (or Install app).<br>
      Always play from the Home Screen icon: on iPhone it keeps its own memory, separate from Safari.</div>`}
    <p class="muted" style="font-size:13px">build ${BUILD}</p></section>`;
}
function viewRole() {
  return `${header()}<div class="card">${C.intro}</div>
    <h2>Whose phone is this?</h2><p class="muted">Choose once. Only the Inspector can change it.</p>
    <div class="stack"><button data-role="joseph">JOSEPH</button><button data-role="piper">PIPER</button></div>`;
}
function doorTile(d) {
  const st = doorStatus(d);
  const sub = {
    solved: 'Solved ✓', locked: `Locked: needs ${needs(d)}`, counter: `${NAME[d.who]}'s door: countersign available`,
    needcs: `Answer right: now get ${NAME[other(S.role)]}'s countersign`, open: kindLabel(d),
  }[st];
  return `<button class="door ${st}" data-door="${d.id}">
    <span class="num">${st === 'solved' ? '✓' : st === 'locked' ? '🔒' : esc(d.id)}</span>
    <span class="t"><b>${esc(d.id)} · ${esc(d.title)}</b><small>${esc(sub)}</small></span></button>`;
}
function viewHome() {
  const main = C.doors.filter(d => !d.bonus), n = main.filter(d => solved(d.id)).length, N = main.length;
  const fin = finaleReady() ? `<button class="door finale" data-go="#/accuse"><span class="num">⚖</span><span class="t"><b>${S.finale ? 'The confession' : 'Make your accusation'}</b><small>${S.finale ? 'Case closed' : 'WHO, WHY and WHERE'}</small></span></button>` : '';
  return `${header()}<div class="kicker">${n} of ${N} doors solved</div>
    <div class="progress"><i style="width:${(100 * n / N).toFixed(0)}%"></i></div>
    ${fin}${C.doors.filter(visible).map(doorTile).join('')}${tabs('doors')}`;
}
function viewDoor(d) {
  const st = doorStatus(d), me = S.role, them = other(me), [, their] = pron(them);
  ui.lastDoor = d.id;
  let h = `${header()}<button class="quiet small" data-go="#/">← All doors</button>
    <div class="kicker" style="margin-top:12px">Door ${esc(d.id)} · ${esc(kindLabel(d))}</div><h2>${esc(d.title)}</h2>`;
  if (st === 'locked') return h + `<p class="muted">Locked. Solve ${needs(d)} first.</p>${tabs()}`;
  if (st === 'counter') {
    const [he, his] = pron(d.who);
    return h + `<p>This is ${NAME[d.who]}'s door. Only ${NAME[d.who]} can solve it, but ${he} needs your countersign to clear it.</p>
      <div class="card gold"><div class="kicker">Countersign for ${NAME[d.who]}: door ${esc(d.id)}</div><div class="bigcode" data-counter>${CODES[d.id].counter}</div>
      <p class="muted">Show it when ${NAME[d.who]} has the answer. Then ${his} phone gives you a sync code: type it in <b>Codes</b>.</p></div>${tabs()}`;
  }
  const c = d.content;
  h += `<div class="puzzle">${c.both || ''}${c[me] ? (isSplit(d) ? `<div class="kicker" style="margin-top:14px">Your half (${NAME[them]} has the other)</div>` : '') + c[me] : ''}</div>`;
  if (st === 'solved') {
    h += `<p class="answer" data-answer>Answer: <b>${esc(d.shown)}</b></p>`;
    h += d.reward ? `<div class="card green"><div class="kicker">Evidence</div>${d.reward}</div>`
      : `<p class="muted" data-noevidence>${d.bonus ? 'No evidence: this bonus door is just for fun.' : 'No evidence yet: the next door has it.'}</p>`;
    h += S.doors[d.id].via === 'partner' ? `<p class="muted">Synced from ${NAME[them]}'s phone.</p>`
      : `<div class="card red"><div class="kicker">Sync code: show ${NAME[them]}</div><div class="bigcode" data-sync>${CODES[d.id].sync}</div>
         <p class="muted">${NAME[them]} types this in <b>Codes</b> to mark door ${esc(d.id)} solved on ${their} phone.</p></div>`;
    if (finaleReady() && C.finale.requires.includes(d.id)) h += `<button data-go="#/accuse">Make your accusation</button>`;
  } else if (st === 'needcs') {
    h += `<div class="card gold"><p><b>Answer correct.</b> Now ask ${NAME[them]} for the countersign: on ${their} phone it's under door ${esc(d.id)}.</p>
      <form id="csf">${field('csin', 'class="code" maxlength="6" placeholder="····" aria-label="Countersign"')}<button>Countersign</button><p class="msg" id="csmsg"></p></form></div>`;
  } else {
    h += `<form id="ansf"><label for="ans">${esc(d.prompt)}</label>${field('ans', 'placeholder="Answer"')}<button>Check answer</button><p class="msg" id="ansmsg"></p></form>
      ${d.who === 'both' ? `<p class="muted" style="font-size:15px">Did ${NAME[them]} solve it first? Type ${their} sync code in <b>Codes</b>.</p>` : ''}`;
  }
  const used = S.hints[d.id] || 0, H = d.hints.length;
  if (H) {
    h += `<div class="card"><div class="kicker">Hints · ${used} of ${H} used</div>${d.hints.slice(0, used).map((x, i) => `<div class="hint"><b>Hint ${i + 1}.</b> ${x}</div>`).join('')}
      ${used < H && st !== 'solved' ? `<button class="ghost" data-hint="${d.id}" style="margin-top:8px">Reveal hint ${used + 1}</button>` : ''}</div>`;
  }
  return h + tabs();
}
function viewCode() {
  return `${header()}<h2>Codes</h2><p>Type any code here:</p>
    <ul><li>a 4-character <b>sync code</b> from the other phone, to mark that door solved here too;</li><li>any other number you've found.</li></ul>
    <form id="codef">${field('codein', 'class="code" maxlength="30" placeholder="····" aria-label="Code"')}<button>Enter code</button><p class="msg" id="codemsg"></p></form>
    <p class="muted" style="font-size:15px">Sync codes never use 0, O, 1 or I.</p>${tabs('code')}`;
}
function viewEvidence() {
  const got = C.doors.filter(d => solved(d.id) && d.reward).map(d => `<div class="card green"><div class="kicker">Door ${esc(d.id)} · ${esc(d.title)}</div>${d.reward}</div>`);
  const ex = C.extras.filter(x => S.extras[x.id]).map(x => `<div class="card red"><div class="kicker">${esc(x.title)}</div>${x.reward}</div>`);
  return `${header()}<h2>Evidence</h2>${got.length + ex.length ? ex.concat(got).join('') : '<p class="muted">Nothing yet. Open a door.</p>'}${tabs('evidence')}`;
}
function viewAccuse() {
  if (!finaleReady() && !S.finale) return viewHome();
  if (S.finale) return `${header()}<div class="kicker">The confession</div><div class="card red confession">${S.finale}</div>
    <button class="ghost" data-go="#/">Back to the doors</button>${tabs()}`;
  const a = S.accuse, sub = a.submitted;
  if (!sub) {
    return `${header()}<h2>Make your accusation</h2>${C.finale.intro}
      <form id="accf"><label for="who">WHO killed Rudolph?</label><textarea id="who" data-acc="who">${esc(a.who)}</textarea>
      <label for="why">WHY?</label><textarea id="why" data-acc="why">${esc(a.why)}</textarea>
      <label for="where">WHERE did he go?</label><textarea id="where" data-acc="where">${esc(a.where)}</textarea>
      <button>We're sure</button><p class="msg bad" id="accmsg"></p></form>${tabs()}`;
  }
  return `${header()}<div class="kicker">Your accusation</div>
    <div class="card red"><p class="accused">WHO: ${esc(sub.who)}</p><p class="accused">WHY: ${esc(sub.why)}</p><p class="accused">WHERE: ${esc(sub.where)}</p></div>
    <h2>Read it aloud to the Inspector.</h2><p class="muted">Then hand this phone to the Inspector, or type the Inspector's words in <b>Codes</b>.</p>
    <form id="finf"><label for="finin">For the Inspector only</label>${field('finin', 'placeholder="The Inspector\'s words"')}<button>Close the case</button><p class="msg bad" id="finmsg"></p></form>
    <button class="quiet" data-edit>Change our accusation</button>${tabs()}`;
}
function viewGM() {
  const cur = ui.lastDoor && door(ui.lastDoor);
  const row = d => {
    const c = CODES[d.id], st = doorStatus(d), note = GM.notes[d.id];
    return `<div class="gmrow" data-gmrow="${d.id}"><b>${esc(d.id)} · ${esc(d.title)}</b> <span class="tag">${d.who}</span> <span class="tag">${d.bonus && !visible(d) ? 'hidden bonus' : st}</span>
      <div class="muted" style="font-size:15px">sync <b data-gmsync="${d.id}">${c.sync}</b>${d.who !== 'both' ? ` · countersign <b data-gmcounter="${d.id}">${c.counter}</b> (on ${NAME[other(d.who)]}'s phone)` : ''} · hints ${S.hints[d.id] || 0}/${d.hints.length}</div>
      ${note ? `<div class="muted" style="font-size:14px">Note: ${esc(note)}</div>` : ''}
      ${ui.showAns === d.id ? `<p class="msg ok" data-gmans>Answer: ${esc(GM.answers[d.id].join(' / '))}</p>` : ''}
      <div class="row"><button class="small ghost" data-gm="answer" data-id="${d.id}">Show answer</button>
      <button class="small ghost" data-gm="hint" data-id="${d.id}">Next hint</button>
      ${d.bonus && !visible(d) ? `<button class="small" data-gm="bonus" data-id="${d.id}">Unlock bonus</button>`
        : `<button class="small" data-gm="solve" data-id="${d.id}" ${solved(d.id) ? 'disabled' : ''}>Mark solved</button>`}</div></div>`;
  };
  return `${header()}<h2>GM menu</h2><p class="muted">Build ${BUILD} · this phone: <b>${S.role ? NAME[S.role] : 'no player yet'}</b>. Both phones must show the same build.</p>
    ${cur ? `<div class="card gold"><div class="kicker">Current door</div>${row(cur)}</div>` : ''}
    <div class="card"><div class="kicker">All doors</div>${C.doors.map(row).join('')}</div>
    ${C.extras.map(x => `<div class="card"><div class="kicker">Secret code ${esc(GM.secrets[x.id] || '')}</div><b>${esc(x.title)}</b>: ${S.extras[x.id] ? 'found ✓' : `<button class="small" data-gm="extra" data-id="${x.id}">Give it to them</button>`}</div>`).join('')}
    <div class="stack"><button class="ghost" data-gm="role">Reset player identity</button>
    <button class="ghost" data-gm="reset">Reset the whole game</button><button data-gm="close">Close GM menu</button></div>
    <div class="card"><div class="kicker">Log</div><div class="log" data-gmlog>${S.log.slice().reverse().slice(0, 100).map(l =>
      `${new Date(l.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ${l.type.toUpperCase()} ${esc(l.msg)}`).join('<br>')}</div></div>`;
}

function render() {
  const app = $('#app'), r = location.hash.replace(/^#\/?/, '').split('/');
  let v = r[0] || 'home';
  if (!C) { v = 'locked'; app.innerHTML = viewLocked(ui.lockErr); }
  else if (v === 'gm' && GM) app.innerHTML = viewGM();
  else if (!S.role) { v = 'role'; app.innerHTML = viewRole(); }
  else if (v === 'door' && door(r[1]) && visible(door(r[1]))) app.innerHTML = viewDoor(door(r[1]));
  else if (v === 'evidence') app.innerHTML = viewEvidence();
  else if (v === 'code') app.innerHTML = viewCode();
  else if (v === 'accuse') app.innerHTML = viewAccuse();
  else { v = 'home'; app.innerHTML = viewHome(); }
  document.body.dataset.view = v;
  fitGrids();
  if (v === 'accuse' && ui.justClosed) { ui.justClosed = false; stagger(); }  // slow line-by-line reveal, first time only
  if (!ui.keepScroll) window.scrollTo(0, 0);
  ui.keepScroll = false;
}

// shrink monospace grids until they fit the screen (down to 10px), so nothing needs sideways scrolling
function fitGrids() {
  document.querySelectorAll('pre.grid').forEach(pre => {
    let fs = 15; pre.style.fontSize = fs + 'px';
    while (pre.scrollWidth > pre.clientWidth && fs > 10) { fs -= 0.5; pre.style.fontSize = fs + 'px'; }
  });
}
window.addEventListener('resize', () => fitGrids());

// ---------- actions ----------
const hashDoor = () => door(decodeURIComponent(location.hash.split('/')[2] || ''));
async function onSubmit(e) {
  e.preventDefault();
  const f = e.target.id;
  if (f === 'unlockf') {
    const p = $('#phrase').value, msg = $('#lockmsg'), b = $('#unlockb');
    if (!norm(p)) return;
    b.disabled = true; msg.className = 'msg'; msg.textContent = 'Checking…';
    try { await unlock(p); S.phrase = norm(p); log('start', 'Case opened'); ui.lockErr = ''; render(); }
    catch (err) { b.disabled = false; msg.className = 'msg bad'; msg.textContent = 'Not those words. Wait for the Inspector to say them.'; }
  } else if (f === 'ansf') {
    const d = hashDoor(), v = $('#ans').value, msg = $('#ansmsg');
    if (!norm(v)) return;
    const h = await hashOf(d.salt, v);
    if (d.ah.includes(h)) {
      log('answer', `Door ${d.id} answered: ${norm(v)}`);
      if (d.who === 'both') { markSolved(d.id, 'answer'); toast('Solved!'); }
      else { S.doors[d.id] = Object.assign(S.doors[d.id] || {}, { answered: true }); save(); }
      render();
    } else {
      log('wrong', `Door ${d.id} tried: ${norm(v)}`);
      msg.className = d.near[h] ? 'msg near' : 'msg bad';
      msg.textContent = d.near[h] || 'Not quite. Check your working.';
    }
  } else if (f === 'csf') {
    const d = hashDoor(), v = norm($('#csin').value);
    if (v === CODES[d.id].counter) { markSolved(d.id, 'answer'); toast('Countersigned. Door cleared!'); render(); }
    else { $('#csmsg').className = 'msg bad'; $('#csmsg').textContent = `That's not it. The countersign is on ${NAME[other(S.role)]}'s phone, under door ${d.id}.`; }
  } else if (f === 'codef') {
    const raw = $('#codein').value, v = norm(raw), msg = $('#codemsg');
    if (!v) return;
    for (const x of C.extras) {
      if (await hashOf(x.salt, raw) === x.h) {
        if (!S.extras[x.id]) { S.extras[x.id] = Date.now(); log('code', `Secret code found: ${x.title}`); }
        toast('New evidence!'); return go('#/evidence');
      }
    }
    const hit = C.doors.find(d => CODES[d.id].sync === v), cs = C.doors.find(d => CODES[d.id].counter === v);
    if (hit) {
      if (!solved(hit.id)) markSolved(hit.id, 'partner'); else toast('Already solved here.');
      go('#/door/' + hit.id);
    } else if (cs) { msg.className = 'msg near'; msg.textContent = `That's a countersign. ${NAME[cs.who]} types it inside door ${cs.id}.`; }
    else {
      msg.className = 'msg'; msg.textContent = '…';
      const conf = v.length > 4 ? await tryFinale(raw) : null;  // the Inspector's finale phrase also works here
      if (conf) {
        if (S.finale || finaleReady() || S.accuse.submitted) return closeCase(raw, conf);
        log('code', 'Finale phrase typed before the accusation');
        msg.className = 'msg near'; msg.textContent = 'The Inspector needs your accusation first.'; return;
      }
      log('code', `Unknown code tried: ${v}`); msg.className = 'msg bad'; msg.textContent = 'Nothing happens. Check the code.';
    }
  } else if (f === 'accf') {
    const a = S.accuse;
    for (const k of ['who', 'why', 'where']) a[k] = $('#' + k).value;  // read the boxes directly, not only the typed events
    if (!a.who.trim() || !a.why.trim() || !a.where.trim()) { save(); $('#accmsg').textContent = 'Fill in all three: WHO, WHY and WHERE.'; return; }
    a.submitted = { who: a.who.trim(), why: a.why.trim(), where: a.where.trim(), at: Date.now() };
    log('accuse', `WHO: ${a.who} | WHY: ${a.why} | WHERE: ${a.where}`); render();
  } else if (f === 'finf') {
    const v = $('#finin').value, msg = $('#finmsg');
    if (!norm(v)) { msg.textContent = "Type the Inspector's words first."; return; }
    msg.textContent = '…';
    if (!(await closeCase(v))) msg.textContent = 'Those aren\'t the words. The case stays open.';
  }
}
// the finale phrase works in the Inspector box and in Codes; returns false if it's the wrong phrase
async function tryFinale(v) { try { return (await openBox(C.finale.box, v)).confession; } catch (e) { return null; } }
async function closeCase(v, confession) {
  confession = confession || await tryFinale(v);
  if (!confession) return false;
  if (!S.finale) { S.finale = confession; log('finale', 'Case closed'); }
  ui.justClosed = true; go('#/accuse'); return true;
}
function stagger() { document.querySelectorAll('.confession p').forEach((p, i) => { p.style.animationDelay = (i * 1.5) + 's'; }); }

async function onClick(e) {
  const t = e.target.closest('button');
  if (!t || t.closest('#modal')) return;
  const ds = t.dataset;
  if (t.id === 'title') return titleTap();
  if (ds.go) return go(ds.go);
  if (ds.door) return go('#/door/' + ds.door);
  if (ds.role) {
    if (await ask(`<h3>This is ${NAME[ds.role].toUpperCase()}'s phone?</h3><p class="muted">You can't change this later. Only the Inspector can.</p>`, { ok: `Yes, I'm ${NAME[ds.role]}` })) {
      S.role = ds.role; log('role', `This phone is ${NAME[ds.role]}`); go('#/');
    }
    return;
  }
  if (ds.hint) {
    const d = door(ds.hint), n = (S.hints[d.id] || 0) + 1;
    if (await ask(`<h3>Reveal hint ${n}?</h3><p class="muted">The Inspector sees every hint you take.</p>`, { ok: 'Show hint' })) {
      S.hints[d.id] = n; log('hint', `Door ${d.id} hint ${n}`); ui.keepScroll = true; render();
    }
    return;
  }
  if (ds.edit !== undefined) { S.accuse.submitted = null; save(); return render(); }
  if (ds.gm) return gmAction(ds.gm, ds.id);
}
function titleTap() {
  const now = Date.now();
  ui.taps = (ui.taps || []).filter(t => now - t < 3000).concat(now);
  if (ui.taps.length < 5) return;
  ui.taps = [];
  if (!C) return toast('Open the case first.');
  openGM();
}
async function openGM() {
  const pin = await ask('<h3>Inspector only</h3><p class="muted">GM PIN</p>', { input: 'type="password" inputmode="numeric" autocomplete="off" aria-label="GM PIN"', ok: 'Open' });
  if (pin === false) return;
  try { GM = await openBox(C.gm, pin); log('gm', 'GM menu opened'); go('#/gm'); }
  catch (err) { log('gm', 'Wrong GM PIN'); toast('Wrong PIN.'); }
}
async function gmAction(a, id) {
  const d = id && door(id);
  if (a === 'answer') { ui.showAns = id; log('gm', `Showed answer for door ${id}`); }
  else if (a === 'hint') { const n = Math.min((S.hints[id] || 0) + 1, d.hints.length); S.hints[id] = n; log('gm', `Revealed hint ${n} for door ${id}`); }
  else if (a === 'solve') markSolved(id, 'gm');
  else if (a === 'bonus') { S.bonus[id] = true; log('gm', `Unlocked bonus door ${id}`); }
  else if (a === 'extra') { S.extras[id] = Date.now(); log('gm', `Gave secret evidence ${id}`); }
  else if (a === 'role') {
    if (!await ask('<h3>Reset player identity?</h3><p class="muted">Progress stays. The phone asks JOSEPH or PIPER again.</p>', { ok: 'Reset identity' })) return;
    log('gm', 'Player identity reset'); S.role = null; save(); GM = null; return go('#/');
  } else if (a === 'reset') {
    if (!await ask('<h3>Reset the WHOLE game on this phone?</h3><p class="muted">It locks again and all progress is wiped. This can\'t be undone.</p>', { ok: 'Wipe everything' })) return;
    try { localStorage.removeItem(LS); } catch (e) { }
    S = blank(); C = null; GM = null; ui = {}; return go('#/');
  } else if (a === 'close') { GM = null; ui.showAns = null; return go('#/'); }
  save(); ui.keepScroll = true; render();
}
function onInput(e) { const k = e.target.dataset.acc; if (k) { S.accuse[k] = e.target.value; save(); } }

// ---------- boot ----------
async function boot() {
  document.addEventListener('click', onClick);
  document.addEventListener('submit', onSubmit);
  document.addEventListener('input', onInput);
  window.addEventListener('hashchange', render);
  if ('serviceWorker' in navigator) {
    // a new build's service worker takes over at once; reload so this phone runs it (progress lives in localStorage)
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !ui.reloading) { ui.reloading = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
  if (!(window.crypto && crypto.subtle)) { $('#app').innerHTML = '<p class="boot">Open this from its https:// link.</p>'; return; }
  try { BOX = await (await fetch('content.enc.json')).json(); }
  catch (e) { $('#app').innerHTML = '<p class="boot">Could not load the case file. Open the app once with internet; after that it works offline.</p>'; return; }
  if (S.phrase) {
    try { await unlock(S.phrase); } catch (e) { ui.lockErr = 'The case file has changed. Ask the Inspector for the words again.'; }
  }
  render();
}
boot();
