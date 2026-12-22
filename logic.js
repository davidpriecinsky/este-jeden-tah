// Čistá logika kalendára (bez DOM), aby sa dala testovať: `node --test`.
// "Herný deň" trvá od 06:00 do 06:00, takže nočné hranie cez polnoc je jeden súvislý blok.

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY_START = 6 * 60; // minúty od polnoci
export const DAY_LEN = 24 * 60;

/** Čas v ms: lokálny deň + minúty od jeho polnoci (minúty môžu pretiecť do ďalšieho dňa). */
export const at = (day, minutes) =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes).getTime();

export const addDays = (day, n) =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);

export const midnight = (ms) => addDays(new Date(ms), 0);

export const dayStart = (day) => at(day, DAY_START);
export const dayEnd = (day) => at(addDays(day, 1), DAY_START);

/** Herný deň, do ktorého patrí daný okamih. */
export function playDay(ms) {
  const d = new Date(ms);
  return addDays(d, d.getHours() * 60 + d.getMinutes() < DAY_START ? -1 : 0);
}

export function monday(day) {
  return addDays(day, -((day.getDay() + 6) % 7));
}

/** O koľko kalendárnych dní je deň od dneška: 0 = dnes, 1 = zajtra. */
export const dayOffset = (day, now) =>
  Math.round((addDays(day, 0) - midnight(now)) / (24 * HOUR)); // zaokrúhlenie kvôli zmene času

/** Poloha okamihu v stĺpci herného dňa, 0–1440 minút. */
export function columnMinute(ms, day) {
  if (ms <= dayStart(day)) return 0;
  if (ms >= dayEnd(day)) return DAY_LEN;
  const d = new Date(ms);
  const m = d.getHours() * 60 + d.getMinutes() - DAY_START;
  return m < 0 ? m + DAY_LEN : m;
}

const available = (status) => status === 'yes' || status === 'maybe';

/**
 * Rozdelí rozsah na úseky, v ktorých sa nemení, kto môže.
 * who = Map(memberId -> 'yes' | 'maybe')
 */
export function segments(slots, from, to) {
  const inRange = slots.filter((s) => available(s.status) && s.to > from && s.from < to);
  const cuts = new Set([from, to]);
  for (const s of inRange) {
    if (s.from > from) cuts.add(s.from);
    if (s.to < to) cuts.add(s.to);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const who = new Map();
    for (const s of inRange) {
      if (s.from <= points[i] && s.to >= points[i + 1]) who.set(s.member, s.status);
    }
    out.push({ from: points[i], to: points[i + 1], who });
  }
  return out;
}

/** Úseky s aspoň dvoma ľuďmi, spojené podľa počtu – pre modrý pásik v kalendári. */
export function overlapBands(slots, from, to) {
  const out = [];
  for (const seg of segments(slots, from, to)) {
    const last = out[out.length - 1];
    if (seg.who.size < 2) continue;
    if (last && last.to === seg.from && last.count === seg.who.size) last.to = seg.to;
    else out.push({ from: seg.from, to: seg.to, count: seg.who.size });
  }
  return out;
}

/** Najviac ľudí, ktorí môžu v danom rozsahu naraz (áno aj možno). */
export const peak = (slots, from, to) =>
  (to > from ? Math.max(0, ...segments(slots, from, to).map((s) => s.who.size)) : 0);

/** Sýtosť zelenej 0–1: dvaja = 0, celá skupina = 1. */
export const greenness = (count, members) =>
  (members <= 2 ? 1 : Math.min(1, (count - 2) / (members - 2)));

/**
 * Najlepšie spoločné termíny. "Áno" váži 1, "možno" 0,5 – istí štyria sú viac než piati neistí.
 * Z jedného herného dňa sa vráti len ten najlepší.
 */
export function bestWindows(slots, now, minLength, { limit = 6, perDay = 1 } = {}) {
  const step = 30 * MINUTE;
  const from = Math.ceil(now / step) * step;
  const to = Math.max(from, ...slots.map((s) => s.to));
  const segs = segments(slots, from, to);
  const found = new Map();

  for (const base of segs) {
    if (base.who.size < 2) continue;
    const ids = [...base.who.keys()];
    const fits = (seg) => ids.every((id) => seg.who.has(id));
    let a = segs.indexOf(base);
    let b = a;
    while (a > 0 && fits(segs[a - 1])) a--;
    while (b + 1 < segs.length && fits(segs[b + 1])) b++;
    const run = segs.slice(a, b + 1);
    const win = { from: run[0].from, to: run[run.length - 1].to, who: new Map() };
    if (win.to - win.from < minLength) continue;
    for (const id of ids) {
      win.who.set(id, run.every((s) => s.who.get(id) === 'yes') ? 'yes' : 'maybe');
    }
    const key = `${win.from}-${win.to}`;
    if (!found.has(key) || found.get(key).who.size < win.who.size) found.set(key, win);
  }

  const score = (w) => [...w.who.values()].reduce((sum, s) => sum + (s === 'yes' ? 1 : 0.5), 0);
  const ranked = [...found.values()].sort(
    (x, y) => score(y) - score(x) || y.who.size - x.who.size || x.from - y.from,
  );
  const used = new Map();
  return ranked.filter((w) => {
    const day = playDay(w.from).getTime();
    used.set(day, (used.get(day) ?? 0) + 1);
    return used.get(day) <= perDay;
  }).slice(0, limit);
}

/** Ako je na tom jeden hráč v danom rozsahu: yes | maybe | no | part | none */
export function statusIn(slots, member, from, to) {
  const mine = slots.filter((s) => s.member === member && s.to > from && s.from < to);
  if (!mine.length) return 'none';
  const covered = (test) =>
    mine.filter(test).reduce((sum, s) => sum + Math.min(s.to, to) - Math.max(s.from, from), 0);
  const total = to - from;
  if (covered((s) => s.status === 'yes') === total) return 'yes';
  const open = covered((s) => available(s.status));
  if (open === total) return 'maybe';
  return open > 0 ? 'part' : 'no';
}

/** Krátke značky do šesťuholníkov: jedno písmeno, pri zhode dve (Marek „Ma“, Martin „Mr“). */
export function initials(members) {
  const first = (m) => [...m.name][0].toLocaleUpperCase('sk');
  const used = new Set();
  return new Map(members.map((m) => {
    const f = first(m);
    if (members.filter((x) => first(x) === f).length === 1) return [m.id, f];
    const rest = [...m.name].slice(1).filter((c) => c.trim()).map((c) => f + c.toLocaleLowerCase('sk'));
    const mark = rest.find((x) => !used.has(x)) ?? rest[0] ?? f;
    used.add(mark);
    return [m.id, mark];
  }));
}

export function formatLength(ms) {
  const min = Math.round(ms / MINUTE);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
}
