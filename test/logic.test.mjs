import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';

const fri = new Date(2026, 11, 25);
const t = (h, m = 0) => L.at(fri, h * 60 + m); // h môže byť > 24
const slot = (member, from, to, status = 'yes') => ({ member, from: t(from), to: t(to), status });
const now = t(8);

test('noc po polnoci patrí k predošlému hernému dňu', () => {
  assert.equal(L.playDay(t(26)).getDate(), 25);
  assert.equal(L.playDay(t(30)).getDate(), 26);
  assert.equal(L.columnMinute(t(26), fri), 20 * 60);
  assert.equal(L.columnMinute(t(6), fri), 0);
  assert.equal(L.columnMinute(t(30), fri), 1440);
});

test('týždeň začína pondelkom aj pre nedeľu', () => {
  assert.equal(L.monday(new Date(2026, 11, 27)).getDate(), 21);
  assert.equal(L.monday(new Date(2026, 11, 21)).getDate(), 21);
});

test('prekryv cez polnoc a počty ľudí', () => {
  const s = [slot('a', 20, 26), slot('b', 21, 25), slot('c', 22, 24, 'maybe'), slot('d', 20, 26, 'no')];
  const bands = L.overlapBands(s, L.dayStart(fri), L.dayEnd(fri));
  assert.deepEqual(bands.map((b) => [b.from, b.to, b.count]),
    [[t(21), t(22), 2], [t(22), t(24), 3], [t(24), t(25), 2]]);
});

test('dotýkajúce sa časy nie sú prekryv', () => {
  assert.deepEqual(L.bestWindows([slot('a', 18, 20), slot('b', 20, 22)], now, L.HOUR), []);
});

test('najlepší termín: viac istých ľudí vyhráva, krátke vypadnú', () => {
  const s = [slot('a', 18, 26), slot('b', 19, 26), slot('c', 20, 24), slot('d', 21, 22)];
  const w = L.bestWindows(s, now, 2 * L.HOUR, { perDay: 2 });
  assert.deepEqual([w[0].from, w[0].to, w[0].who.size], [t(20), t(24), 3]);
  assert.deepEqual([w[1].from, w[1].to, w[1].who.size], [t(19), t(26), 2]);
  assert.equal(w.length, 2);
  assert.equal(L.bestWindows(s, now, 2 * L.HOUR).length, 1); // predvolene jeden na deň
});

test('dvaja istí pred tromi neistými, stav sa nezlepší čiastočným áno', () => {
  const next = 24;
  const s = [slot('a', 18, 21, 'maybe'), slot('b', 18, 21, 'maybe'), slot('c', 18, 21, 'maybe'),
    slot('a', 18 + next, 21 + next), slot('b', 18 + next, 20 + next), slot('b', 20 + next, 21 + next, 'maybe')];
  const w = L.bestWindows(s, now, 3 * L.HOUR);
  assert.equal(w[0].who.size, 3); // 1,5 = 1,5 -> rozhoduje počet
  assert.equal(w[1].who.get('b'), 'maybe');
});

test('minulosť sa odreže a zaokrúhli nahor', () => {
  const w = L.bestWindows([slot('a', 10, 20), slot('b', 10, 20)], t(12, 7), L.HOUR);
  assert.equal(w[0].from, t(12, 30));
  assert.deepEqual(L.bestWindows([slot('a', 10, 12), slot('b', 10, 12)], t(13), L.HOUR), []);
  assert.deepEqual(L.bestWindows([], t(13), L.HOUR), []);
});

test('stav hráča v rozsahu', () => {
  const s = [slot('a', 18, 20), slot('a', 20, 22, 'maybe'), slot('b', 18, 22, 'no'), slot('c', 18, 19)];
  assert.equal(L.statusIn(s, 'a', t(18), t(20)), 'yes');
  assert.equal(L.statusIn(s, 'a', t(18), t(22)), 'maybe');
  assert.equal(L.statusIn(s, 'b', t(19), t(20)), 'no');
  assert.equal(L.statusIn(s, 'c', t(18), t(22)), 'part');
  assert.equal(L.statusIn(s, 'd', t(18), t(22)), 'none');
});

test('iniciály sa pri zhode rozlíšia', () => {
  const i = L.initials([{ id: 1, name: 'Marek' }, { id: 2, name: 'Miro' }, { id: 3, name: 'Ľubo' }, { id: 4, name: 'Martin' }]);
  assert.deepEqual([...i.values()], ['Ma', 'Mi', 'Ľ', 'Mr']);
});

test('prechod na letný čas nerozbije stĺpec', () => {
  const sat = new Date(2027, 2, 27);
  assert.equal(L.columnMinute(L.at(sat, 27 * 60 + 60), sat), 22 * 60);
});

test('dnes a zajtra podľa kalendára, aj po polnoci, cez rok a zmenu času', () => {
  assert.equal(L.dayOffset(fri, t(23, 59)), 0);
  assert.equal(L.dayOffset(L.addDays(fri, 1), t(0, 5)), 1);
  assert.equal(L.dayOffset(L.addDays(fri, 1), t(24, 30)), 0);
  assert.equal(L.dayOffset(new Date(2027, 0, 1), new Date(2026, 11, 31, 22).getTime()), 1);
  assert.equal(L.dayOffset(new Date(2027, 2, 29), new Date(2027, 2, 28, 1).getTime()), 1);
  assert.equal(L.dayOffset(new Date(2026, 9, 26), new Date(2026, 9, 25, 1).getTime()), 1);
});

test('podfarbenie dňa: koľkí môžu naraz a aká sýta je zelená', () => {
  const s = [slot('a', 18, 22), slot('b', 20, 23, 'maybe'), slot('c', 21, 24, 'no'), slot('d', 10, 12)];
  assert.equal(L.peak(s, L.dayStart(fri), L.dayEnd(fri)), 2);
  assert.equal(L.peak(s, t(22), L.dayEnd(fri)), 1); // zvyšok dňa
  assert.equal(L.peak(s, t(23), L.dayEnd(fri)), 0); // "nie" sa neráta
  assert.equal(L.peak(s, t(23), t(22)), 0); // deň už skončil
  assert.equal(L.peak([slot('a', 18, 20), slot('b', 20, 22)], L.dayStart(fri), L.dayEnd(fri)), 1); // nestretnú sa
  assert.deepEqual([2, 3, 4, 5].map((n) => L.greenness(n, 5)), [0, 1 / 3, 2 / 3, 1]);
  assert.equal(L.greenness(2, 2), 1);
});
