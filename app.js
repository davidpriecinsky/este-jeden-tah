import * as L from './logic.js?v=3';
import * as Art from './art.js?v=3';

const API = 'https://ywsgvrypttbmgnhcwxwo.supabase.co/rest/v1/rpc/';
const API_KEY = 'sb_publishable_HY8DnmsYWp0W06hyfO8QYQ_Dwi7xq_4'; // verejný kľúč, dáta chráni kľúč skupiny v odkaze
const POLL_MS = 8000;

const STATUS = {
  yes: { label: 'Áno', sign: '✓' },
  maybe: { label: 'Možno', sign: '?' },
  no: { label: 'Nie', sign: '✕' },
};
const STATUS_TEXT = { yes: 'môže', maybe: 'možno', no: 'nemôže', part: 'len časť', none: 'nevyplnené' };
const DAYS = ['nedeľa', 'pondelok', 'utorok', 'streda', 'štvrtok', 'piatok', 'sobota'];
const DAYS_SHORT = ['ne', 'po', 'ut', 'st', 'št', 'pi', 'so'];
const MONTHS = ['januára', 'februára', 'marca', 'apríla', 'mája', 'júna', 'júla', 'augusta', 'septembra', 'októbra', 'novembra', 'decembra'];
const ERRORS = {
  name_taken: 'Toto meno už niekto používa. Skús iné.',
  too_many_members: 'Do skupiny sa zmestí najviac 12 hráčov.',
  too_many_games: 'Naplánovaných hier je už priveľa. Najprv nejakú zruš.',
  bad_range: 'Tento čas sa nedá uložiť. Rozsah môže mať najviac 31 dní.',
  too_many_sessions: 'Hier je už priveľa. Najprv nejakú vymaž.',
  no_session: 'Túto hru medzitým niekto vymazal.',
  no_member: 'Tento hráč už neexistuje. Vyber si iného.',
  network: 'Nepodarilo sa spojiť so serverom. Skús to znova.',
};

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const shortDay = (d) => `${DAYS_SHORT[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}.`;
const longDay = (d) => `${DAYS[d.getDay()]} ${d.getDate()}. ${MONTHS[d.getMonth()]}`;
/** "Zajtra, streda 23. decembra" */
function nearDay(ms) {
  const d = new Date(ms);
  const prefix = ['Dnes, ', 'Zajtra, '][L.dayOffset(d, Date.now())] ?? '';
  return prefix + longDay(d);
}
const sameDay = (a, b) => L.midnight(+a).getTime() === L.midnight(+b).getTime();

/** "20:00 – 02:00", pri viacdňovom rozsahu aj s dňom konca */
function span(from, to) {
  const end = to - from > 24 * L.HOUR ? `${shortDay(new Date(to))} ${clock(to)}` : clock(to);
  return `${clock(from)} – ${end}`;
}

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.filter((c) => c != null && c !== false));
  return el;
}

const store = {
  get(k) { try { return localStorage.getItem(`ejt.${k}`); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(`ejt.${k}`) : localStorage.setItem(`ejt.${k}`, v); } catch { /* súkromný režim */ } },
};

/* ---------- stav ---------- */

let key = null;
let data = null; // { members, slots, games, sessions }
let raw = '';
let me = null;
let managing = false;
let picking = false;
let tab = 'cal'; // 'cal' | 'games'
let anchor = L.playDay(Date.now());
let dayCount = 7;
let selection = null; // { from, to } zvýraznené v kalendári
let marks = new Map();
let terrains = new Map();
let scrolledOnce = false;

const member = (id) => data.members.find((m) => m.id === id);

/* ---------- server ---------- */

let writes = 0;
let pending = 0;

async function call(fn, args = {}) {
  let res;
  try {
    res = await fetch(API + fn, {
      method: 'POST',
      headers: { apikey: API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: key, ...args }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw new Error('network'); }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message && (ERRORS[body.message] || body.message === 'bad_key') ? body.message : 'network');
  return body;
}

function accept(body) {
  const { created, ...rest } = body;
  const text = JSON.stringify(rest);
  if (text === raw) return;
  raw = text;
  const ms = (x) => ({ ...x, from: Date.parse(x.from), to: Date.parse(x.to) });
  data = { members: rest.members, slots: rest.slots.map(ms), games: rest.games.map(ms), sessions: rest.sessions ?? [], hasSessions: Boolean(rest.sessions) }; // staršia databáza ich nepozná
  marks = L.initials(data.members);
  terrains = Art.terrainOf(data.members);
  if (me && !member(me)) setMe(null);
  render();
}

/** Zápis: vráti odpoveď, alebo vyhodí chybu s kódom z ERRORS. */
async function write(fn, args) {
  writes++; pending++;
  try {
    const body = await call(fn, args);
    accept(body);
    return body;
  } finally { pending--; }
}

async function refresh() {
  if (!key || pending) return;
  const seen = writes;
  try {
    const body = await call('get_state');
    $('offline').hidden = true;
    if (seen === writes) accept(body); // počas čítania niekto z tohto okna zapisoval -> staré dáta zahodíme
  } catch (e) {
    if (e.message === 'bad_key') return badKey();
    if (data) $('offline').hidden = false;
    else message('Ešte jeden ťah', 'Server neodpovedá. Skúšam to znova…');
  }
}

/* ---------- obrazovky ---------- */

function show(id) {
  for (const s of ['message', 'picker', 'app']) $(s).hidden = s !== id;
}

function message(title, text) {
  $('messageTitle').textContent = title;
  $('messageText').textContent = text;
  show('message');
}

function badKey() {
  store.set('key', null);
  key = null;
  message('Chýba celý odkaz', 'Kalendár sa otvorí len cez celý odkaz od kamaráta, aj s časťou za znakom #. Popros ho, nech ti ho pošle znova.');
}

function setMe(id) {
  me = id;
  store.set(`me.${key}`, id);
}

function render() {
  if (!data) return;
  if (!me || picking) { show('picker'); renderPicker(); return; }
  show('app');
  renderTop();
  $('viewCal').hidden = tab !== 'cal';
  $('viewGames').hidden = tab !== 'games';
  if (tab === 'games') { renderSessions(); return; }
  renderCards();
  renderCalendar();
  if (!scrolledOnce) { scrolledOnce = true; scrollToMinute(L.columnMinute(L.at(anchor, 16 * 60), anchor)); }
}

/* ---------- výber hráča ---------- */

function renderPicker() {
  const n = data.members.length;
  $('pickerHint').textContent = managing ? 'Vyber hráča, ktorého chceš premenovať alebo odstrániť.'
    : n ? 'Vyber svoje meno.' : 'Zatiaľ tu nikto nie je. Pridaj sa ako prvý.';
  $('manageBtn').hidden = !n;
  $('manageBtn').textContent = managing ? 'Hotovo' : 'Upraviť hráčov';
  $('pickerBack').hidden = !me || managing;

  // Plást: párne rady sú posunuté o pol šesťuholníka.
  const room = Math.min(innerWidth - 24, 680);
  const w = Math.min(148, Math.floor((room - 12) / 3));
  const gap = 6;
  const tall = Math.round(w * 1.1547);
  const items = [...data.members, ...(managing || n >= 12 ? [] : [null])];
  const perRow = Math.min(Math.max(2, Math.floor((room + gap) / (w + gap))), Math.max(2, Math.ceil(Math.sqrt(items.length + 1))));
  let row = 0; let col = 0; let right = 0;
  const startCol = (r, left) => Math.max(0, Math.floor(((r % 2 ? perRow - 1 : perRow) - left) / 2)); // neúplný rad na stred
  const tiles = items.map((m, i) => {
    const inRow = row % 2 ? perRow - 1 : perRow;
    if (col === 0) col = startCol(row, items.length - i);
    const x = col * (w + gap) + (row % 2 ? (w + gap) / 2 : 0);
    const y = row * (tall * 0.75 + gap * 0.87);
    right = Math.max(right, x + w);
    if (++col >= inRow) { col = 0; row++; }
    const style = { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${tall}px` };
    if (!m) return h('button', { type: 'button', class: 'tile new', style, onclick: () => openPlayer(null) }, h('span', { class: 'plus', 'aria-hidden': 'true' }, '+'), 'Nový hráč');
    style['--tile'] = `var(--t-${terrains.get(m.id)})`;
    return h('button', { type: 'button', class: 'tile', style, onclick: () => (managing ? openPlayer(m) : choose(m.id)) },
      Art.icon(terrains.get(m.id)), m.name, managing ? h('small', {}, 'upraviť') : m.id === me ? h('small', {}, 'teraz') : null);
  });
  const lastRow = col === 0 ? row - 1 : row;
  $('tiles').style.width = `${right}px`;
  $('tiles').style.height = `${lastRow * (tall * 0.75 + gap * 0.87) + tall}px`;
  $('tiles').replaceChildren(...tiles);
}

function choose(id) {
  setMe(id);
  picking = managing = false;
  render();
}

let editedPlayer = null;
let deleteArmed = false;

function openPlayer(m) {
  editedPlayer = m;
  deleteArmed = false;
  $('plTitle').textContent = m ? 'Upraviť hráča' : 'Nový hráč';
  $('plName').value = m?.name ?? '';
  $('plSave').textContent = m ? 'Uložiť' : 'Pridať';
  $('plDelete').textContent = 'Odstrániť';
  $('plDelete').hidden = !m;
  $('plInfo').textContent = '';
  $('plInfo').classList.add('bad');
  $('player').showModal();
  $('plName').select();
}

$('playerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('plName').value.trim();
  if (!name) { $('plInfo').textContent = 'Napíš meno.'; return; }
  $('plSave').disabled = true;
  try {
    if (editedPlayer) await write('rename_member', { p_member: editedPlayer.id, p_name: name });
    else choose((await write('add_member', { p_name: name })).created);
    $('player').close();
  } catch (err) { $('plInfo').textContent = ERRORS[err.message]; } finally { $('plSave').disabled = false; }
});

$('plDelete').addEventListener('click', async () => {
  if (!deleteArmed) {
    deleteArmed = true;
    $('plDelete').textContent = 'Naozaj odstrániť';
    $('plInfo').textContent = `Zmažú sa aj všetky časy a stávky hráča ${editedPlayer.name}.`;
    return;
  }
  try {
    await write('delete_member', { p_member: editedPlayer.id });
    if (!data.members.length) managing = false;
    render();
    $('player').close();
  } catch (err) { $('plInfo').textContent = ERRORS[err.message]; }
});
$('plCancel').addEventListener('click', () => $('player').close());
$('manageBtn').addEventListener('click', () => { managing = !managing; renderPicker(); });
$('pickerBack').addEventListener('click', () => choose(me));
$('who').addEventListener('click', () => { picking = true; render(); });

/* ---------- horný pás ---------- */

function hex(m, status, title) {
  return h('span', { class: `hex ${status}`, title, 'aria-label': title, role: title && 'img' }, marks.get(m.id));
}

function renderTop() {
  const m = member(me);
  $('who').replaceChildren(hex(m, 'me'), h('span', {}, m.name), h('small', {}, 'zmeniť'));
  $('who').setAttribute('aria-label', `Hráč ${m.name}, zmeniť`);
  $('tabs').hidden = !data.hasSessions;
  const active = data.sessions.filter((s) => !s.finished).length;
  $('gamesCount').textContent = active || '';
  for (const [id, name] of [['tabCal', 'cal'], ['tabGames', 'games']]) {
    if (tab === name) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current');
  }
}

const minLength = () => Number($('minLen').value) * L.HOUR;

function hexRow(from, to, who) {
  return h('div', { class: `row${data.members.length > 5 ? ' many' : ''}` }, ...data.members.map((m) => {
    const s = who?.get(m.id) ?? L.statusIn(data.slots, m.id, from, to);
    return hex(m, s, `${m.name}: ${STATUS_TEXT[s]}`);
  }));
}

function renderCards() {
  const now = Date.now();
  const games = data.games.filter((g) => g.to > now).map((g) => {
    const cancel = h('button', { type: 'button', class: 'btn' }, 'Zrušiť');
    cancel.addEventListener('click', async () => {
      if (!cancel.dataset.armed) { cancel.dataset.armed = '1'; cancel.textContent = 'Naozaj zrušiť'; return; }
      cancel.disabled = true;
      try { await write('delete_game', { p_game: g.id }); toast('Hra je zrušená.'); } catch (e) { cancel.disabled = false; toast(ERRORS[e.message]); }
    });
    return h('article', { class: 'card game' },
      h('button', { type: 'button', class: 'go', title: g.note || null, onclick: () => jump(g) },
        h('span', { class: 'day' }, h('b', {}, `Hráme: ${nearDay(g.from)}`)),
        h('div', { class: 'time' }, span(g.from, g.to), g.note && h('small', {}, `  ${g.note}`))),
      h('div', { class: 'foot' }, hexRow(g.from, g.to),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn', style: { 'margin-right': '4px' }, onclick: () => copy(gameText(g), 'Správa je skopírovaná. Vlož ju do chatu.') }, 'Do chatu'), cancel)));
  });

  const best = L.bestWindows(data.slots, now, minLength()).map((w) => h('article', { class: 'card' },
    h('button', { type: 'button', class: 'go', onclick: () => jump(w) },
      h('span', { class: 'day' }, h('span', {}, nearDay(w.from)), h('b', {}, `${w.who.size} z ${data.members.length}`)),
      h('div', { class: 'time' }, span(w.from, w.to), h('small', {}, `  ${L.formatLength(w.to - w.from)}`))),
    h('div', { class: 'foot' }, hexRow(w.from, w.to, w.who),
      h('button', { type: 'button', class: 'btn', onclick: () => openEditor({ mode: 'game', from: w.from, to: w.to }) }, 'Naplánovať'))));

  const empty = !best.length && h('p', { class: 'empty' }, data.members.length < 2
    ? 'Zatiaľ si tu len ty. Pošli odkaz kamarátom, nech pridajú svoje časy.'
    : `Zatiaľ sa nezhodnete aspoň na ${$('minLen').value} h. Keď si dvaja označia rovnaký čas, ukáže sa tu.`);
  $('cards').replaceChildren(...games, ...best, ...(empty ? [empty] : []));
}

const gameText = (g) =>
  `Hráme Civku: ${longDay(new Date(g.from))}, ${span(g.from, g.to)}${g.note ? ` (${g.note})` : ''}\n${location.href}`;

/* ---------- kalendár ---------- */

const viewStart = () => (dayCount === 7 ? L.monday(anchor) : anchor);
const viewDays = () => Array.from({ length: dayCount }, (_, i) => L.addDays(viewStart(), i));
const pct = (min) => `${(min / L.DAY_LEN) * 100}%`;

function fitDays() {
  const min = Math.max(112, 24 + 18 * (data?.members.length ?? 1));
  const width = $('scroller').clientWidth || innerWidth;
  return Math.max(1, Math.min(7, Math.floor((width - 42) / min)));
}

/** Vodorovná poloha dráhy: v každom dni majú miesto len tí, čo v ňom niečo označili. */
const laneStyle = (i, n) => ({
  left: `calc(var(--band) + (100% - var(--band) - 2px) * ${i / n})`,
  width: `calc((100% - var(--band) - 2px) / ${n} - 2px)`,
});

/** Časti rozsahu v jednotlivých stĺpcoch: [index dňa, začiatok v min, koniec v min] */
function pieces(from, to, days) {
  return days.flatMap((day, i) => (to > L.dayStart(day) && from < L.dayEnd(day)
    ? [[i, L.columnMinute(from, day), L.columnMinute(to, day)]] : []));
}

function renderCalendar() {
  if (drag) return; // počas ťahania neprekresľujeme, dorobí sa po pustení
  dayCount = fitDays();
  const days = viewDays();
  const now = Date.now();
  const focused = document.activeElement?.dataset?.slot;
  document.documentElement.style.setProperty('--days', dayCount);

  const a = days[0]; const b = days[days.length - 1];
  $('range').textContent = a.getMonth() === b.getMonth()
    ? `${a.getDate()}. – ${b.getDate()}. ${MONTHS[b.getMonth()]} ${b.getFullYear()}`
    : `${a.getDate()}. ${MONTHS[a.getMonth()]} – ${b.getDate()}. ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;

  // Podfarbenie dňa podľa toho, koľkí ešte môžu naraz: jeden = žltá, viac = čoraz zelenšia.
  const tints = days.map((day) => {
    const count = L.peak(data.slots, Math.max(now, L.dayStart(day)), L.dayEnd(day));
    if (!count) return { cls: '', text: '' };
    if (count === 1) return { cls: ' can-one', text: 'zatiaľ môže jeden hráč' };
    return { cls: ' can-more', text: `naraz ${count < 5 ? 'môžu' : 'môže'} ${count}`, style: { '--green': L.greenness(count, data.members.length).toFixed(2) } };
  });

  $('heads').replaceChildren(h('div'), ...days.map((day, di) => {
    const tag = ['DNES', 'ZAJTRA'][L.dayOffset(day, now)];
    const weekend = day.getDay() % 6 === 0;
    return h('div', { class: `head${tag ? ` ${tag.toLowerCase()}` : ''}${weekend ? ' weekend' : ''}${tints[di].cls}`, style: tints[di].style },
      h('button', { type: 'button', title: ['Označiť celý deň', tints[di].text].filter(Boolean).join(' · '), 'aria-label': [tag, longDay(day), tints[di].text, 'označiť celý deň'].filter(Boolean).join(', '), onclick: () => openEditor({ mode: 'slot', from: L.dayStart(day), to: L.dayEnd(day) }) },
        h('span', { class: 'weekday' }, DAYS[day.getDay()]),
        h('span', { class: 'date' }, `${day.getDate()}. ${day.getMonth() + 1}.`),
        tag && h('span', { class: 'tag' }, tag)));
  }));

  const waiting = !data.slots.some((s) => s.member === me && s.to > now);
  $('hint').hidden = !waiting;
  if (waiting) $('hint').textContent = 'Zatiaľ nemáš označený žiadny čas. Potiahni myšou cez hodiny v kalendári, na mobile na ne ťukni.';

  const hours = h('div', { class: 'hours', 'aria-hidden': 'true' }, ...Array.from({ length: 24 }, (_, i) =>
    h('span', { style: { top: pct(i * 60) } }, `${pad((i + 6) % 24)}:00`)),
  h('div', { class: 'sky-at', style: { top: pct(6.5 * 60) } }, Art.sun()), h('div', { class: 'sky-at', style: { top: pct(18.5 * 60) } }, Art.moon()));

  const cols = days.map((day, di) => {
    const col = h('div', { class: `col${tints[di].cls}`, style: tints[di].style, 'data-day': di });
    col.append(h('div', { class: 'midnight' }, h('span', {}, shortDay(L.addDays(day, 1)))));
    for (const band of L.overlapBands(data.slots, L.dayStart(day), L.dayEnd(day))) {
      const top = L.columnMinute(band.from, day); const end = L.columnMinute(band.to, day);
      const share = data.members.length > 2 ? (band.count - 1) / (data.members.length - 1) : 1;
      col.append(h('div', { class: `band${share > 0.6 ? ' strong' : ''}`, title: `Naraz môžu ${band.count}`,
        style: { top: pct(top), height: pct(end - top), '--mix': `${Math.round(25 + 75 * share)}%` } }, h('b', {}, String(band.count)), end - top >= 90 && h('span', {}, band.count < 5 ? 'môžu' : 'môže')));
    }
    if (now > L.dayStart(day)) col.append(h('div', { class: 'past', style: { height: pct(L.columnMinute(now, day)) } }));
    if (now > L.dayStart(day) && now < L.dayEnd(day)) col.append(h('div', { class: 'now', style: { top: pct(L.columnMinute(now, day)) } }));
    return col;
  });

  days.forEach((day, di) => {
    const here = data.slots.filter((s) => s.to > L.dayStart(day) && s.from < L.dayEnd(day));
    const order = data.members.filter((m) => here.some((s) => s.member === m.id)).sort((x, y) => (y.id === me) - (x.id === me));
    for (const s of here) {
      const mine = s.member === me;
      const who = member(s.member);
      const lane = order.indexOf(who);
      const top = L.columnMinute(s.from, day); const end = L.columnMinute(s.to, day);
      const label = `${who.name}: ${STATUS[s.status].label.toLowerCase()}, ${shortDay(new Date(s.from))} ${span(s.from, s.to)}`;
      const props = {
        class: `slot ${s.status}${mine ? ' mine' : ''}`, title: label,
        style: { ...laneStyle(lane, Math.max(2, order.length)), top: pct(top), height: `calc(${pct(end - top)} - 2px)` },
      };
      const tall = end - top >= 90;
      const inside = [
        end - top >= 30 && h('span', { class: 'label' },
          h('b', {}, h('span', { class: 'full' }, mine ? 'Ty' : who.name), h('span', { class: 'short' }, mine ? 'Ty' : marks.get(who.id))),
          end - top >= 60 && h('i', {}, STATUS[s.status].sign)),
        tall && s.from >= L.dayStart(day) && h('small', {}, `od ${clock(s.from)}`),
        tall && s.to <= L.dayEnd(day) && h('small', { class: 'end' }, `do ${clock(s.to)}`),
      ];
      cols[di].append(mine
        ? h('button', { ...props, type: 'button', 'aria-label': `${label}. Upraviť`, 'data-slot': s.id, onclick: () => openEditor({ mode: 'slot', from: s.from, to: s.to, slot: s }) }, ...inside)
        : h('div', props, ...inside));
    }
  });
  for (const g of data.games) {
    for (const [i, top, end] of pieces(g.from, g.to, days)) {
      cols[i].append(h('div', { class: 'planned', style: { top: pct(top), height: pct(end - top) } }, h('b', {}, `Hráme ${clock(g.from)}`)));
    }
  }
  $('grid').replaceChildren(hours, ...cols);
  drawSelection();
  if (focused) $('grid').querySelector(`[data-slot="${focused}"]`)?.focus({ preventScroll: true });
}

function drawSelection(flash = false) {
  for (const el of $('grid').querySelectorAll('.sel')) el.remove();
  if (!selection || selection.to <= selection.from) return;
  const cols = $('grid').querySelectorAll('.col');
  pieces(selection.from, selection.to, viewDays()).forEach(([i, top, end], n) => {
    cols[i].append(h('div', { class: `sel${flash ? ' flash' : ''}`, style: { top: pct(top), height: pct(end - top) } },
      n === 0 && !flash && h('span', {}, `${clock(selection.from)} – ${clock(selection.to)}`)));
  });
}

function scrollToMinute(min) {
  $('scroller').scrollTop = Math.max(0, (min / L.DAY_LEN) * $('grid').offsetHeight - 24);
}

/** Zabezpečí, aby bol daný okamih v zobrazených dňoch. */
function reveal(ms) {
  const day = L.playDay(ms);
  const start = viewStart();
  if (day < start || day >= L.addDays(start, dayCount)) { anchor = day; renderCalendar(); }
}

function jump({ from, to }) {
  reveal(from);
  scrollToMinute(L.columnMinute(from, L.playDay(from)) - 30);
  selection = { from, to };
  drawSelection(true);
  setTimeout(() => { if (!$('editor').open && !drag) { selection = null; drawSelection(); } }, 1100);
}

function move(n) { anchor = L.addDays(viewStart(), n * dayCount); renderCalendar(); }
$('prev').addEventListener('click', () => move(-1));
$('next').addEventListener('click', () => move(1));
$('today').addEventListener('click', () => { anchor = L.playDay(Date.now()); renderCalendar(); });
$('minLen').addEventListener('change', () => { store.set('minLen', $('minLen').value); renderCards(); });

function openTab(name) { tab = name; render(); }
$('tabCal').addEventListener('click', () => openTab('cal'));
$('tabGames').addEventListener('click', () => openTab('games'));

/* ---------- rozohrané hry ---------- */

const sessionName = (s) => {
  const d = new Date(s.created);
  return s.name || `Hra z ${d.getDate()}. ${d.getMonth() + 1}.`;
};

function sessionCard(s) {
  const created = new Date(s.created);
  const toggle = h('button', { type: 'button', class: 'btn' }, s.finished ? 'Znova rozohrať' : 'Dohrané');
  toggle.addEventListener('click', async () => {
    toggle.disabled = true;
    try {
      await write('finish_session', { p_session: s.id, p_finished: !s.finished });
      if (!s.finished) toast('Hra je medzi dohranými.');
    } catch (e) { toggle.disabled = false; toast(ERRORS[e.message]); }
  });
  return h('article', { class: `session${s.finished ? ' done' : ''}` },
    h('div', { class: 'session-head' }, Art.miniMap(s.id),
      h('div', {}, h('h3', {}, sessionName(s)),
        h('p', {}, 'Modpack ', s.modpack ? h('b', {}, s.modpack) : 'neuvedený'),
        h('p', {}, `Od ${created.getDate()}. ${created.getMonth() + 1}. ${created.getFullYear()}`))),
    s.players.length
      ? h('table', {},
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Hráč'), h('th', { scope: 'col' }, 'Stávka'))),
        h('tbody', {}, ...s.players.map((p) => h('tr', {},
          h('th', { scope: 'row' }, h('span', { class: 'person' }, hex(member(p.member), p.member === me ? 'me' : ''), h('span', {}, member(p.member).name))),
          h('td', { class: p.stake ? null : 'nothing' }, p.stake || 'bez stávky')))))
      : h('p', { class: 'nothing' }, 'V hre zatiaľ nikto nie je.'),
    h('div', { class: 'session-foot' }, toggle, h('button', { type: 'button', class: 'btn', onclick: () => openSession(s) }, 'Upraviť')));
}

function renderSessions() {
  const active = data.sessions.filter((s) => !s.finished);
  const done = data.sessions.filter((s) => s.finished);
  $('sessions').replaceChildren(...(active.length ? active.map(sessionCard) : [h('div', { class: 'empty tall' }, Art.bigTile('sea'),
    h('p', {}, 'Nemáte rozohranú žiadnu hru. Keď nejakú začnete, zapíš sem hráčov, verziu modpacku a kto o čo hrá.'))]));
  $('finished').hidden = !done.length;
  $('finished').querySelector('summary').textContent = `Dohrané hry (${done.length})`;
  $('finishedList').replaceChildren(...done.map(sessionCard));
}

let editedSession = null;
let sessionArmed = false;

function openSession(s) {
  editedSession = s;
  sessionArmed = false;
  const known = [...new Set(data.sessions.map((x) => x.modpack).filter(Boolean))];
  $('seTitle').textContent = s ? 'Upraviť hru' : 'Nová rozohraná hra';
  $('seName').value = s?.name ?? '';
  $('seModpack').value = s ? s.modpack : known[0] ?? ''; // nová hra zvyčajne beží na poslednej verzii
  $('modpacks').replaceChildren(...known.map((v) => h('option', { value: v })));
  $('seInfo').textContent = '';
  $('seDelete').hidden = !s;
  $('seDelete').textContent = 'Vymazať';
  $('sePlayers').replaceChildren(...data.members.map((m) => {
    const p = s?.players.find((x) => x.member === m.id);
    const box = h('input', { type: 'checkbox', 'aria-label': `${m.name} hrá` });
    const stake = h('input', { type: 'text', maxlength: '60', autocomplete: 'off', placeholder: 'stávka', 'aria-label': `Stávka hráča ${m.name}` });
    box.checked = s ? Boolean(p) : m.id === me;
    stake.value = p?.stake ?? '';
    stake.addEventListener('input', () => { if (stake.value.trim()) box.checked = true; });
    return h('li', { 'data-member': m.id }, h('label', {}, box, hex(m, m.id === me ? 'me' : ''), h('span', {}, m.name)), stake);
  }));
  $('session').showModal();
}

$('addSession').addEventListener('click', () => openSession(null));
$('seCancel').addEventListener('click', () => $('session').close());

$('sessionForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const old = new Map((editedSession?.players ?? []).map((p) => [p.member, p.stake]));
  const rows = [...$('sePlayers').children].map((li) => {
    const [box, stake] = li.querySelectorAll('input');
    return { member: li.dataset.member, on: box.checked, stake: stake.value.trim() };
  });
  if (!rows.some((r) => r.on)) { $('seInfo').textContent = 'Vyber aspoň jedného hráča.'; return; }
  const text = (id, before) => { const v = $(id).value.trim(); return editedSession && v === before ? null : v; };
  $('seSave').disabled = true;
  try {
    // Posielame len zmeny, aby si dvaja ľudia naraz neprepísali stávky.
    await write('save_session', {
      p_session: editedSession?.id ?? null,
      p_name: text('seName', editedSession?.name),
      p_modpack: text('seModpack', editedSession?.modpack),
      p_players: rows.filter((r) => r.on && old.get(r.member) !== r.stake).map(({ member: id, stake }) => ({ member: id, stake })),
      p_remove: rows.filter((r) => !r.on && old.has(r.member)).map((r) => r.member),
    });
    $('session').close();
  } catch (err) { $('seInfo').textContent = ERRORS[err.message]; } finally { $('seSave').disabled = false; }
});

$('seDelete').addEventListener('click', async () => {
  if (!sessionArmed) {
    sessionArmed = true;
    $('seDelete').textContent = 'Naozaj vymazať';
    $('seInfo').textContent = 'Hra aj so stávkami sa vymaže natrvalo.';
    return;
  }
  try {
    await write('delete_session', { p_session: editedSession.id });
    $('session').close();
    toast('Hra je vymazaná.');
  } catch (err) { $('seInfo').textContent = ERRORS[err.message]; }
});

/* ---------- označovanie v kalendári ---------- */

let drag = null;
const SNAP = 30;

function pointMinute(col, y) {
  const r = col.getBoundingClientRect();
  return Math.max(0, Math.min(L.DAY_LEN, ((y - r.top) / r.height) * L.DAY_LEN));
}
const colTime = (day, min) => L.at(day, L.DAY_START + min);

// Myš: ťahaním sa vyberie rozsah. Dotyk: ťahanie posúva kalendár, výber je na ťuknutie.
$('grid').addEventListener('pointerdown', (e) => {
  const col = e.target.closest('.col');
  if (!col || e.target.closest('button') || e.pointerType !== 'mouse' || e.button !== 0) return;
  e.preventDefault();
  const start = Math.min(L.DAY_LEN - SNAP, Math.floor(pointMinute(col, e.clientY) / SNAP) * SNAP);
  drag = { col, day: viewDays()[col.dataset.day], start, moved: false, y: e.clientY };
  $('grid').setPointerCapture(e.pointerId);
  selection = { from: colTime(drag.day, start), to: colTime(drag.day, start + SNAP) };
  drawSelection();
});

$('grid').addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (Math.abs(e.clientY - drag.y) > 5) drag.moved = true;
  const box = $('scroller').getBoundingClientRect();
  if (e.clientY > box.bottom - 20) $('scroller').scrollTop += 14;
  if (e.clientY < box.top + 80) $('scroller').scrollTop -= 14;
  const at = pointMinute(drag.col, e.clientY);
  const a = at < drag.start ? Math.floor(at / SNAP) * SNAP : drag.start;
  const b = at < drag.start ? drag.start + SNAP : Math.max(drag.start + SNAP, Math.ceil(at / SNAP) * SNAP);
  selection = { from: colTime(drag.day, a), to: colTime(drag.day, b) };
  drawSelection();
});

$('grid').addEventListener('pointerup', () => {
  if (!drag) return;
  const { moved, day, start } = drag;
  const range = moved ? selection : { from: colTime(day, start), to: colTime(day, start + 120) };
  drag = null;
  openEditor({ mode: 'slot', ...range });
});
$('grid').addEventListener('pointercancel', () => { drag = null; selection = null; renderCalendar(); });

$('grid').addEventListener('click', (e) => {
  const col = e.target.closest('.col');
  if (!col || e.target.closest('button') || e.pointerType === 'mouse' || $('editor').open) return;
  const day = viewDays()[col.dataset.day];
  const start = Math.floor(pointMinute(col, e.clientY) / 60) * 60;
  openEditor({ mode: 'slot', from: colTime(day, start), to: colTime(day, start + 120) });
});

$('add').addEventListener('click', () => {
  const today = L.playDay(Date.now());
  const day = viewStart() > today ? viewStart() : today;
  openEditor({ mode: 'slot', from: L.at(day, 20 * 60), to: L.at(day, 23 * 60) });
});

/* ---------- editor času ---------- */

let edit = null; // { mode: 'slot' | 'game', slot? }
const option = (value, text) => h('option', { value }, text);
$('fromH').append(...Array.from({ length: 24 }, (_, i) => option(i, pad(i))));
$('toH').append(...Array.from({ length: 24 }, (_, i) => option(i, pad(i))));
$('fromM').append(...Array.from({ length: 12 }, (_, i) => option(i * 5, pad(i * 5))));
$('toM').append(...Array.from({ length: 12 }, (_, i) => option(i * 5, pad(i * 5))));

function fillDays(select, first, count, chosen) {
  const list = Array.from({ length: count }, (_, i) => L.addDays(first, i));
  if (!list.some((d) => sameDay(d, chosen))) list.unshift(chosen);
  select.replaceChildren(...list.map((d) => option(d.getTime(), `${DAYS[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}.`)));
  select.value = String(L.midnight(+chosen).getTime());
}

function setTimes(from, to) {
  const f = new Date(from); const t = new Date(to);
  const today = L.midnight(Date.now());
  const first = L.midnight(from) < today ? L.addDays(L.midnight(from), -3) : today;
  fillDays($('fromDay'), first, 200, L.midnight(from));
  fillDays($('toDay'), L.midnight(from), 32, L.midnight(to));
  $('fromH').value = f.getHours(); $('fromM').value = f.getMinutes();
  $('toH').value = t.getHours(); $('toM').value = t.getMinutes();
}

const readTime = (which) =>
  L.at(new Date(Number($(`${which}Day`).value)), Number($(`${which}H`).value) * 60 + Number($(`${which}M`).value));

function openEditor({ mode, from, to, slot }) {
  edit = { mode, slot };
  selection = { from, to };
  const game = mode === 'game';
  $('edTitle').textContent = game ? 'Naplánovať hru' : 'Môžeš vtedy hrať?';
  $('answers').hidden = game;
  $('noteRow').hidden = $('planSave').hidden = !game;
  $('note').value = '';
  $('edDelete').hidden = !slot;
  for (const b of $('answers').children) b.setAttribute('aria-pressed', String(slot?.status === b.dataset.status));
  setTimes(from, to);
  reveal(from);
  updateEditor();
  $('editor').showModal();
  placeEditor();
}

/** Na počítači vedľa výberu, na mobile spodný panel. */
function placeEditor() {
  const box = $('editor');
  box.style.cssText = '';
  if (innerWidth <= 640) {
    scrollToMinute(L.columnMinute(selection.from, L.playDay(selection.from)) - 15);
    return;
  }
  const mark = $('grid').querySelector('.sel')?.getBoundingClientRect();
  if (!mark) return;
  const w = box.offsetWidth; const hgt = box.offsetHeight; const gap = 10;
  const left = mark.right + gap + w < innerWidth ? mark.right + gap : Math.max(gap, mark.left - gap - w);
  const top = Math.max(gap, Math.min(mark.top, innerHeight - hgt - gap));
  box.style.cssText = `margin:0;left:${left}px;top:${top}px`;
}

function updateEditor(error) {
  const { from, to } = selection;
  const bad = to <= from;
  $('edInfo').textContent = error ?? (bad ? 'Koniec musí byť neskôr ako začiatok.' : L.formatLength(to - from));
  $('edInfo').classList.toggle('bad', Boolean(error) || bad);
  for (const b of [...$('answers').children, $('planSave')]) b.disabled = bad;
  const list = bad ? [] : data.members.filter((m) => edit.mode === 'game' || m.id !== me);
  $('others').replaceChildren(...list.map((m) => {
    const s = L.statusIn(data.slots, m.id, from, to);
    return h('li', {}, hex(m, s), h('span', {}, h('b', {}, m.name), h('small', {}, STATUS_TEXT[s])));
  }));
  drawSelection();
}

for (const id of ['fromDay', 'fromH', 'fromM']) {
  $(id).addEventListener('change', () => { // posun začiatku zachová dĺžku
    const length = Math.max(selection.to - selection.from, 0) || 2 * L.HOUR;
    const from = readTime('from');
    selection = { from, to: from + length };
    setTimes(from, from + length);
    reveal(from);
    updateEditor();
  });
}
for (const id of ['toDay', 'toH', 'toM']) {
  $(id).addEventListener('change', () => {
    let to = readTime('to');
    // 20:00 → "do 02:00" v ten istý deň znamená po polnoci
    if (id !== 'toDay' && to <= selection.from && sameDay(new Date(to), new Date(selection.from))) {
      to = L.at(L.addDays(new Date(to), 1), Number($('toH').value) * 60 + Number($('toM').value));
      $('toDay').value = String(L.midnight(to).getTime());
    }
    selection = { from: selection.from, to };
    updateEditor();
  });
}

async function submit(fn, args, done) {
  const buttons = $('editor').querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await write(fn, args);
    $('editor').close();
    if (done) toast(...done);
  } catch (e) {
    if (e.message === 'no_member') { $('editor').close(); toast(ERRORS.no_member); refresh(); } else updateEditor(ERRORS[e.message]);
  } finally { buttons.forEach((b) => { b.disabled = false; }); }
}

const iso = (ms) => new Date(ms).toISOString();
const slotArgs = (from, to, status, replace = null) =>
  ({ p_member: me, p_from: iso(from), p_to: iso(to), p_status: status, p_replace: replace });

$('answers').addEventListener('click', (e) => {
  const status = e.target.closest('button')?.dataset.status;
  if (status) submit('set_slot', slotArgs(selection.from, selection.to, status, edit.slot?.id));
});
$('edDelete').addEventListener('click', () => {
  const s = edit.slot;
  submit('set_slot', slotArgs(s.from, s.to, null, s.id), ['Čas je vymazaný.', 'Vrátiť späť', () =>
    write('set_slot', { ...slotArgs(s.from, s.to, s.status), p_member: s.member }).catch((err) => toast(ERRORS[err.message]))]);
});
$('planSave').addEventListener('click', () => submit('add_game',
  { p_member: me, p_from: iso(selection.from), p_to: iso(selection.to), p_note: $('note').value }, ['Hra je naplánovaná. Vidia ju všetci.']));
$('editor').querySelector('form').addEventListener('submit', (e) => {
  if (e.submitter?.value === 'cancel') return;
  e.preventDefault(); // Enter v poznámke
  if (edit.mode === 'game') $('planSave').click();
});
$('editor').addEventListener('close', () => { selection = null; drawSelection(); });
for (const d of [$('editor'), $('player'), $('session')]) {
  d.addEventListener('mousedown', (e) => { if (e.target === d && !inside(d, e)) d.close(); });
}
function inside(el, e) {
  const r = el.getBoundingClientRect();
  return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
}

/* ---------- drobnosti ---------- */

let toastTimer;
function toast(text, action, run) {
  clearTimeout(toastTimer);
  const hide = () => { $('toast').hidden = true; };
  $('toast').replaceChildren(h('span', {}, text), ...(action ? [h('button', { type: 'button', onclick: () => { hide(); run(); } }, action)] : []));
  $('toast').hidden = false;
  toastTimer = setTimeout(hide, action ? 8000 : 3500);
}

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { prompt('Skopíruj si text:', text); }
}
$('copyLink').addEventListener('click', () => copy(location.href, 'Odkaz je skopírovaný. Kto ho má, vidí aj upravuje kalendár.'));

/* ---------- štart ---------- */

function start() {
  const fromUrl = new URLSearchParams(location.hash.slice(1)).get('k');
  key = fromUrl || store.get('key');
  data = null; raw = ''; picking = managing = false;
  if (!key) return badKey();
  store.set('key', key);
  if (!fromUrl) history.replaceState(null, '', `#k=${key}`);
  me = store.get(`me.${key}`);
  message('Ešte jeden ťah', 'Načítavam kalendár…');
  refresh();
}

$('minLen').value = store.get('minLen') ?? '2';
$('scene').append(Art.scene());
let lastWidth = innerWidth;
addEventListener('resize', () => {
  if (!data || innerWidth === lastWidth) return;
  lastWidth = innerWidth;
  if (!$('picker').hidden) renderPicker(); else if (tab === 'cal') renderCalendar();
});
addEventListener('hashchange', start);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
addEventListener('online', refresh);
setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
setInterval(() => { // posun čiary "teraz" a starých termínov
  if (data && !$('app').hidden && tab === 'cal' && !document.hidden && !$('editor').open && !drag) { renderCards(); renderCalendar(); }
}, 60_000);
start();
