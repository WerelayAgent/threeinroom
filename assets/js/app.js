// ThreeInRoom, the page script: the theme, the landing page, and the chat
// (one socket to /ws; the server seats us in a room of three).

// Change the number when config.js changes, so no browser keeps the old one.
import config from './config.js?v=2';

const $ = (id) => document.getElementById(id);
const SEAT_NAMES = ['Cream', 'Pink', 'Blue'];

/* ---------------- theme ---------------- */

const root = document.documentElement;

function setTheme(theme) {
  root.setAttribute('data-theme', theme);
  document.querySelector('meta[name=theme-color]').setAttribute('content', theme === 'dark' ? '#16120f' : '#fdf6e6');
  try {
    localStorage.setItem('3s.theme', theme);
  } catch {}
}

for (const btn of document.querySelectorAll('[data-theme-toggle]')) {
  btn.addEventListener('click', () => {
    setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });
}

/* ---------------- landing ---------------- */

const ICONS = {
  x: 'M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z',
  telegram:
    'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z',
  link: 'M10.6 13.4a1 1 0 0 1 0-1.4l3.4-3.4a1 1 0 1 1 1.4 1.4L12 13.4a1 1 0 0 1-1.4 0zM7.8 17.6a3.5 3.5 0 0 1-1.4-5.8l2-2a1 1 0 0 1 1.4 1.4l-2 2a1.5 1.5 0 0 0 2.2 2.2l2-2a1 1 0 0 1 1.4 1.4l-2 2a3.5 3.5 0 0 1-3.6.8zm6.4-3.4a1 1 0 0 1 0-1.4l2-2a1.5 1.5 0 0 0-2.2-2.2l-2 2a1 1 0 0 1-1.4-1.4l2-2a3.5 3.5 0 0 1 5 5l-2 2a1 1 0 0 1-1.4 0z',
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildLanding() {
  const links = (config.links || []).filter((l) => l && /^https:\/\//.test(l.href || ''));
  if (links.length) {
    const box = $('links');
    for (const link of links) {
      const a = el('a', 'link-card');
      a.href = link.href;
      a.target = '_blank';
      a.rel = 'noopener';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('fill', 'currentColor');
      path.setAttribute('d', ICONS[link.icon] || ICONS.link);
      svg.append(path);
      a.append(svg, el('span', 'link-card__label', link.label || ''), el('span', 'link-card__handle', link.handle || ''));
      box.append(a);
    }
    box.hidden = false;
  }
  if (config.coin) {
    $('coinAddress').textContent = config.coin;
    $('coin').hidden = false;
  }
}

function showOnline(n) {
  for (const node of document.querySelectorAll('[data-online]')) {
    node.hidden = !(n > 0);
    node.textContent = n > 0 ? `${n} online` : '';
  }
}

let onlineTimer = 0;

async function pollOnline() {
  try {
    const res = await fetch(`${config.secure ? 'https' : 'http'}://${config.server}/api/online`, { cache: 'no-store' });
    showOnline((await res.json()).online);
  } catch {}
}

/* ---------------- chat ---------------- */

const view = { landing: $('view-landing'), chat: $('view-chat') };
const msgs = $('msgs');
const input = $('input');
const hint = $('hint');

let ws = null;
let wanted = false; // true while the chat view is open
let retry = 0;
let retryTimer = 0;
let me = -1;
let seats = [false, false, false];
let lastFrom = null; // seat of the last bubble, to group a run under one name
let bubbles = 0; // bubbles in the transcript (not system lines)
let unseen = false;
let stuck = true; // the conversation is scrolled to its last line

const here = () => seats.filter(Boolean).length;
const nearBottom = () => msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 90;

function scrollDown() {
  msgs.scrollTop = msgs.scrollHeight;
  stuck = true;
  unseen = false;
  $('newMsgs').hidden = true;
}

function append(node, { mine = false } = {}) {
  const stick = mine || nearBottom();
  msgs.append(node);
  if (stick) scrollDown();
  else if (!unseen) {
    unseen = true;
    $('newMsgs').hidden = false;
  }
}

function sys(text) {
  lastFrom = null;
  append(el('div', 'msg msg--sys', text));
}

function bubble(seat, text) {
  const mine = seat === me;
  if (!mine && lastFrom !== seat) {
    const who = el('span', 'who');
    who.dataset.seat = seat;
    who.append(el('span', 'who__dot'), SEAT_NAMES[seat]);
    append(who);
  }
  const node = el('div', mine ? 'msg msg--me' : 'msg msg--them', text);
  node.dataset.seat = seat;
  node.dir = 'auto';
  lastFrom = seat;
  bubbles += 1;
  append(node, { mine });
}

function clearTranscript() {
  msgs.textContent = '';
  lastFrom = null;
  bubbles = 0;
  scrollDown();
}

function drawSeats() {
  const box = $('seats');
  box.textContent = '';
  seats.forEach((taken, i) => {
    const chip = el('span', taken ? 'seat' : 'seat seat--open');
    chip.dataset.seat = i;
    chip.append(el('span', 'seat__dot'));
    const text = el('span', 'seat__text', taken ? SEAT_NAMES[i] : 'Open seat');
    if (i === me) text.append(el('span', 'seat__you', ' (you)'));
    chip.append(text);
    box.append(chip);
  });
}

// hint: { text, busy, button } or null
function setHint(state) {
  hint.hidden = !state;
  if (!state) return;
  $('hintText').textContent = state.text;
  hint.classList.toggle('hint--busy', !!state.busy);
  hint.classList.toggle('hint--docked', bubbles > 0);
  $('hintBtn').hidden = !state.button;
}

// Everything that depends on how many seats are taken.
function refresh() {
  drawSeats();
  const n = here();
  const live = !!ws && ws.readyState === WebSocket.OPEN && me >= 0;
  const canTalk = live && n >= 2;
  input.disabled = !canTalk;
  $('sendBtn').disabled = !canTalk;
  $('skipBtn').disabled = !canTalk;
  if (!canTalk) resetSkip();
  if (!live) return;
  if (n === 1) {
    setHint({ text: bubbles ? 'Both strangers left. Waiting for new ones' : 'Looking for two strangers', busy: true });
  } else {
    setHint(null);
  }
}

/* typing */

const typingSeats = new Map(); // seat -> timer
let typingSent = false;
let typingIdle = 0;

function drawTyping() {
  const names = [...typingSeats.keys()].sort().map((s) => SEAT_NAMES[s]);
  $('typing').classList.toggle('is-on', names.length > 0);
  if (names.length) $('typingText').textContent = names.length === 1 ? `${names[0]} is typing` : `${names.join(' and ')} are typing`;
}

function setTyping(seat, on) {
  clearTimeout(typingSeats.get(seat));
  typingSeats.delete(seat);
  if (on) typingSeats.set(seat, setTimeout(() => setTyping(seat, false), 6000));
  drawTyping();
}

function clearTyping() {
  for (const timer of typingSeats.values()) clearTimeout(timer);
  typingSeats.clear();
  drawTyping();
}

function sendTyping(on) {
  clearTimeout(typingIdle);
  if (on) typingIdle = setTimeout(() => sendTyping(false), 2500);
  if (on === typingSent) return;
  typingSent = on;
  send({ t: 'typing', on });
}

/* socket */

function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function onMessage(msg) {
  if (msg.t === 'online') {
    showOnline(msg.n);
  } else if (msg.t === 'room') {
    clearTranscript();
    clearTyping();
    typingSent = false;
    me = msg.you;
    seats = msg.seats;
    const name = SEAT_NAMES[me];
    if (msg.why === 'moved') sys(`The others left, so here is a new room. You are ${name}.`);
    else if (msg.why === 'skip') sys(`New room. You are ${name}.`);
    else sys(`You are ${name}.`);
    const others = seats.map((taken, i) => (taken && i !== me ? SEAT_NAMES[i] : null)).filter(Boolean);
    if (others.length === 2) sys(`${others[0]} and ${others[1]} are here. Say hi.`);
    else if (others.length === 1) sys(`${others[0]} is here. Say hi, the third seat fills when someone arrives.`);
    refresh();
    if (others.length) input.focus({ preventScroll: true });
  } else if (msg.t === 'join') {
    const wasAlone = here() === 1;
    seats[msg.seat] = true;
    sys(`${SEAT_NAMES[msg.seat]} took a seat.`);
    refresh();
    if (wasAlone) input.focus({ preventScroll: true });
  } else if (msg.t === 'left') {
    seats[msg.seat] = false;
    setTyping(msg.seat, false);
    sys(`${SEAT_NAMES[msg.seat]} left.`);
    refresh();
  } else if (msg.t === 'msg') {
    setTyping(msg.seat, false);
    bubble(msg.seat, String(msg.text));
  } else if (msg.t === 'typing') {
    setTyping(msg.seat, !!msg.on);
  } else if (msg.t === 'slow') {
    sys('Slow down a little. That last message was not sent.');
  }
}

function connect() {
  clearTimeout(retryTimer);
  if (!wanted || ws) return;
  if (!bubbles) setHint({ text: 'Connecting', busy: true });
  const socket = new WebSocket(`${config.secure ? 'wss' : 'ws'}://${config.server}/ws`);
  ws = socket;

  socket.addEventListener('open', () => {
    retry = 0;
    send({ t: 'join' });
  });

  socket.addEventListener('message', (event) => {
    if (socket !== ws) return;
    try {
      onMessage(JSON.parse(event.data));
    } catch {}
  });

  socket.addEventListener('close', () => {
    if (socket !== ws) return;
    ws = null;
    me = -1;
    seats = [false, false, false];
    clearTyping();
    refresh();
    if (!wanted) return;
    retry += 1;
    if (retry > 5) {
      setHint({ text: 'Could not reach the server.', button: true });
      return;
    }
    setHint({ text: 'Connection lost. Reconnecting', busy: true });
    retryTimer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry));
  });
}

function disconnect() {
  clearTimeout(retryTimer);
  const socket = ws;
  ws = null;
  if (socket) socket.close();
  me = -1;
  seats = [false, false, false];
  retry = 0;
}

/* composer */

let skipTimer = 0;

function resetSkip() {
  clearTimeout(skipTimer);
  $('skipBtn').classList.remove('skip--confirm');
  $('skipText').textContent = 'Skip';
}

function skip() {
  const btn = $('skipBtn');
  if (btn.disabled) return;
  if (!btn.classList.contains('skip--confirm')) {
    btn.classList.add('skip--confirm');
    $('skipText').textContent = 'Sure?';
    skipTimer = setTimeout(resetSkip, 3000);
    return;
  }
  resetSkip();
  send({ t: 'skip' });
}

$('skipBtn').addEventListener('click', skip);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && wanted) {
    event.preventDefault();
    skip();
  }
});

$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = input.value.replace(/\s+$/, '');
  if (!text.trim() || input.disabled) return;
  sendTyping(false);
  send({ t: 'msg', text });
  bubble(me, text);
  input.value = '';
  input.focus({ preventScroll: true });
});

input.addEventListener('input', () => {
  sendTyping(input.value.trim().length > 0);
});

msgs.addEventListener('scroll', () => {
  stuck = nearBottom();
  if (unseen && stuck) scrollDown();
});

$('newMsgs').addEventListener('click', scrollDown);

$('hintBtn').addEventListener('click', () => {
  retry = 0;
  connect();
});

/* The chat fills the part of the screen the keyboard leaves free. */
/* The chat is pinned to the part of the screen that is really visible. On an
   iPhone the keyboard does not resize the page: it covers its lower part and
   slides the page up to show the text box, which left the conversation off
   screen and the composer alone at the top. The visual viewport says where
   the visible part starts and how tall it is; the chat (position: fixed)
   takes exactly that place, and the conversation stays on its last line. */
function fit() {
  const vv = window.visualViewport;
  if (!vv || !wanted) return;
  if (vv.scale > 1.01) return; // pinch-zoomed: leave the layout alone
  const atBottom = stuck;
  view.chat.style.setProperty('--vvh', `${vv.height}px`);
  view.chat.style.setProperty('--vvt', `${vv.offsetTop}px`);
  if (atBottom) scrollDown();
}

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', fit);
  window.visualViewport.addEventListener('scroll', fit);
}

/* ---------------- routing ---------------- */

function route() {
  const chat = location.pathname === '/chat';
  root.classList.remove('route-chat');
  view.landing.hidden = chat;
  view.chat.hidden = !chat;
  wanted = chat;
  root.classList.toggle('in-chat', chat); // the page behind the chat does not scroll
  clearInterval(onlineTimer);
  if (chat) {
    clearTranscript();
    fit();
    refresh();
    connect();
  } else {
    disconnect();
    pollOnline();
    onlineTimer = setInterval(pollOnline, 15000);
  }
}

function go(path) {
  if (location.pathname !== path) history.pushState(null, '', path);
  route();
  window.scrollTo(0, 0);
}

$('startBtn').addEventListener('click', (event) => {
  event.preventDefault();
  go('/chat');
});

$('homeLink').addEventListener('click', (event) => {
  event.preventDefault();
  go('/');
});

window.addEventListener('popstate', route);

buildLanding();
route();
