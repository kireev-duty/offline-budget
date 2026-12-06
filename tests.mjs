// node tests.mjs — проверяет ядро из <script id="core"> в index.html
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const src = html.match(/<script id="core">([\s\S]*?)<\/script>/)[1];
const ctx = {};
vm.createContext(ctx);
vm.runInContext(src, ctx);
const C = ctx.Core;

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m ?? "mismatch");

test('periodOf: calendar month', () => {
  const p = C.periodOf('2026-02-14', 1);
  eq([p.start, p.end], ['2026-02-01', '2026-02-28']);
  eq([C.periodOf('2028-02-29', 1).end], ['2028-02-29']);
});

test('periodOf: salary day, short months', () => {
  eq([C.periodOf('2026-12-04', 5).start, C.periodOf('2026-12-04', 5).end], ['2026-11-05', '2026-12-04']);
  eq([C.periodOf('2026-12-05', 5).start, C.periodOf('2026-12-05', 5).end], ['2026-12-05', '2027-01-04']);
  // 31-е: в феврале месяц начинается 28-го
  eq([C.periodOf('2026-02-28', 31).start, C.periodOf('2026-02-28', 31).end], ['2026-02-28', '2026-03-30']);
  eq([C.periodOf('2026-01-30', 31).start, C.periodOf('2026-01-30', 31).end], ['2025-12-31', '2026-01-30']);
});

test('periodOf: every day of 2025-2028 for every start day — contiguous, covering', () => {
  for (let sd = 1; sd <= 31; sd++) {
    let d = '2025-01-01', prev = C.periodOf(d, sd);
    assert.ok(prev.start <= d && d <= prev.end);
    while (d < '2028-12-31') {
      d = C.addDays(d, 1);
      const p = C.periodOf(d, sd);
      assert.ok(p.start <= d && d <= p.end, `sd=${sd} d=${d}`);
      if (p.start !== prev.start) {
        assert.equal(p.start, C.addDays(prev.end, 1), `gap sd=${sd} d=${d}`);
        assert.equal(p.start, d);
        eq(C.shiftPeriod(prev, 1), p);
        eq(C.shiftPeriod(p, -1), prev);
      }
      prev = p;
    }
  }
});

test('parseAmount', () => {
  assert.equal(C.parseAmount('350'), 35000);
  assert.equal(C.parseAmount('1 250,50'), 125050);
  assert.equal(C.parseAmount('12 500'), 1250000);
  assert.equal(C.parseAmount('0,1'), 10);
  assert.equal(C.parseAmount('350+120'), 47000);
  assert.equal(C.parseAmount('1000-250,5'), 74950);
  assert.equal(C.parseAmount('0.1+0.2'), 30);
  for (const bad of ['', 'abc', '0', '-5', '1,234', '1..2', '10-20', '1,2,3', '+5'])
    assert.equal(C.parseAmount(bad), null, bad);
});

test('formatMoney', () => {
  assert.equal(C.formatMoney(1250000, '₽'), '12 500 ₽');
  assert.equal(C.formatMoney(125050, '$'), '1 250,50 $');
  assert.equal(C.formatMoney(-500, '₽'), '−5 ₽');
  assert.equal(C.formatMoney(500, '₽', true), '+5 ₽');
  assert.equal(C.formatMoney(0, '₽', true), '0 ₽');
  assert.equal(C.formatMoney(105, '€'), '1,05 €');
});

test('niceScale covers max', () => {
  for (const m of [1, 7, 99, 100, 101, 1234, 99999, 4e7]) {
    const s = C.niceScale(m, 4);
    assert.ok(s.top >= m && s.top / s.step <= 6, `${m} → ${JSON.stringify(s)}`);
  }
});

const tx = (o) => ({ id: Math.random().toString(36).slice(2), updatedAt: 1, type: 'expense', mandatory: false, categoryId: 'c-cafe', ...o });

test('summarize: income, mandatory, optional, deleted, out of period', () => {
  const p = C.periodOf('2026-12-10', 1);
  const list = [
    tx({ type: 'income', amount: 9000000, date: '2026-12-01', categoryId: 'c-salary' }),
    tx({ amount: 3500000, date: '2026-12-02', mandatory: true, categoryId: 'c-home' }),
    tx({ amount: 45000, date: '2026-12-31' }),
    tx({ amount: 99999, date: '2026-12-05', deleted: true }),
    tx({ amount: 77777, date: '2027-01-01' }),
    tx({ amount: 55000, date: '2026-12-15', categoryId: 'c-cafe' })
  ];
  const s = C.summarize(list, p);
  eq([s.income, s.expense, s.mandatory, s.optional, s.balance, s.count], [9000000, 3600000, 3500000, 100000, 5400000, 4]);
  eq(s.byCategory, { 'c-salary': 9000000, 'c-home': 3500000, 'c-cafe': 100000 });
});

test('limitsStatus', () => {
  const st = C.initialState();
  st.categories.find(c => c.id === 'c-cafe').limit = 500000;
  st.categories.find(c => c.id === 'c-fun').limit = 100000;
  const s = { byCategory: { 'c-cafe': 620000, 'c-fun': 20000 } };
  const l = C.limitsStatus(st.categories, s);
  eq(l.map(x => [x.id, x.over, x.left]), [['c-cafe', true, -120000], ['c-fun', false, 80000]]);
});

test('limitsStatus: 80% warning and pace in the current period only', () => {
  const st = C.initialState();
  st.categories.find(c => c.id === 'c-cafe').limit = 100000;
  st.categories.find(c => c.id === 'c-fun').limit = 100000;
  st.categories.find(c => c.id === 'c-food').limit = 100000;
  const p = C.periodOf('2026-12-10', 1); // 31 days, 10 passed
  const s = { byCategory: { 'c-cafe': 85000, 'c-fun': 50000, 'c-food': 20000 } };
  const l = Object.fromEntries(C.limitsStatus(st.categories, s, '2026-12-10', p).map(x => [x.id, x]));
  eq([l['c-cafe'].warn, l['c-fun'].warn, l['c-food'].warn], [true, false, false]);
  eq([l['c-cafe'].fast, l['c-fun'].fast, l['c-food'].fast], [true, true, false]);
  const past = C.limitsStatus(st.categories, s, '2027-01-05', p).find(x => x.id === 'c-fun');
  eq([past.fast, past.pace], [false, null]);
  const over = C.limitsStatus(st.categories, { byCategory: { 'c-cafe': 120000 } }, '2026-12-10', p).find(x => x.id === 'c-cafe');
  eq([over.over, over.warn, over.fast], [true, false, false]);
});

test('monthlySeries cumulative', () => {
  const list = [
    tx({ type: 'income', amount: 1000, date: '2026-11-03' }),
    tx({ amount: 400, date: '2026-11-04', mandatory: true }),
    tx({ amount: 700, date: '2026-12-01' })
  ];
  const s = C.monthlySeries(list, 3, '2026-12-05', 1);
  eq(s.map(x => [x.period.start, x.balance, x.cumulative, x.mandatory, x.optional]),
    [['2026-10-01', 0, 0, 0, 0], ['2026-11-01', 600, 600, 400, 0], ['2026-12-01', -700, -100, 0, 700]]);
});

test('recurring: monthly on 31st, weekly, yearly', () => {
  const m = { id: 'r1', period: 'month', startDate: '2026-01-31' };
  eq(C.occurrences(m, '2026-01-01', '2026-05-31'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
  eq(C.occurrences(m, '2025-01-01', '2026-01-30'), []);
  const w = { id: 'r2', period: 'week', startDate: '2026-12-07' }; // понедельник
  eq(C.occurrences(w, '2026-12-01', '2026-12-31'), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  const y = { id: 'r3', period: 'year', startDate: '2024-02-29' };
  eq(C.occurrences(y, '2024-01-01', '2027-12-31'), ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28']);
  assert.equal(C.nextOccurrence(m, '2026-06-01'), '2026-06-30');
  assert.equal(C.recurringText(w), 'по понедельникам');
  assert.equal(C.recurringText(m), 'каждый месяц 31-го');
});

test('dueRecurring: overdue, upcoming, paid, skipped, paused, deleted', () => {
  const rec = [
    { id: 'a', name: 'Аренда', period: 'month', startDate: '2026-11-03', amount: 1, updatedAt: 1 },
    { id: 'b', name: 'Связь', period: 'month', startDate: '2026-11-10', amount: 1, updatedAt: 1 },
    { id: 'c', name: 'Кредит', period: 'month', startDate: '2026-11-08', amount: 1, updatedAt: 1, skips: ['2026-12-08'] },
    { id: 'd', name: 'Пауза', period: 'month', startDate: '2026-11-06', amount: 1, updatedAt: 1, paused: true },
    { id: 'e', name: 'Удалён', period: 'month', startDate: '2026-11-06', amount: 1, updatedAt: 1, deleted: true }
  ];
  const txs = [tx({ amount: 1, date: '2026-11-03', recurringId: 'a', recurringDate: '2026-11-03' })];
  const due = C.dueRecurring(rec, txs, '2026-12-05', 7);
  eq(due.map(d => [d.r.id, d.date, d.overdue, d.days]), [
    ['a', '2026-12-03', true, -2],
    ['b', '2026-12-10', false, 5]
  ]);
});

test('merge: union, newer wins, tombstones, symmetric', () => {
  const A = C.initialState(), B = C.initialState();
  A.tx = [tx({ id: 'x', amount: 100, date: '2026-12-01', updatedAt: 10 }), tx({ id: 'y', amount: 200, date: '2026-12-01', updatedAt: 10 })];
  B.tx = [tx({ id: 'x', amount: 150, date: '2026-12-01', updatedAt: 20 }), tx({ id: 'y', amount: 200, date: '2026-12-01', updatedAt: 30, deleted: true }), tx({ id: 'z', amount: 300, date: '2026-12-02', updatedAt: 5 })];
  B.settings = { ...B.settings, currency: '$', updatedAt: 99 };
  const ab = C.merge(A, B), ba = C.merge(B, A);
  eq(ab.report, { added: 1, updated: 1, removed: 1, same: C.DEFAULTS.categories.length });
  const norm = s => JSON.stringify(['tx', 'categories', 'recurring'].map(k => [...s[k]].sort((a, b) => a.id < b.id ? -1 : 1)).concat([s.settings]));
  assert.equal(norm(ab.state), norm(ba.state));
  assert.equal(ab.state.tx.find(t => t.id === 'x').amount, 150);
  assert.equal(ab.state.tx.find(t => t.id === 'y').deleted, true);
  assert.equal(ab.state.settings.currency, '$');
  // повторный импорт ничего не меняет
  const again = C.merge(ab.state, B);
  eq([again.report.added, again.report.updated, again.report.removed], [0, 0, 0]);
  // равное время, разное содержимое — оба устройства приходят к одному
  const P = { ...C.initialState(), tx: [tx({ id: 't', amount: 1, date: '2026-12-01', updatedAt: 7 })] };
  const Q = { ...C.initialState(), tx: [tx({ id: 't', amount: 2, date: '2026-12-01', updatedAt: 7 })] };
  assert.equal(norm(C.merge(P, Q).state), norm(C.merge(Q, P).state));
});

test('default categories do not duplicate across devices', () => {
  const r = C.merge(C.initialState(), C.initialState());
  assert.equal(r.state.categories.length, C.DEFAULTS.categories.length);
  eq(r.report.added, 0);
});

test('export → parseImport round trip and validation', () => {
  const st = C.initialState();
  st.tx = [tx({ id: 'q', amount: 500, date: '2026-12-01' })];
  const data = C.parseImport(JSON.stringify(C.exportData(st, 1)));
  eq(data.tx, st.tx);
  assert.throws(() => C.parseImport('not json'), /не читается/);
  assert.throws(() => C.parseImport('{"app":"other","data":{}}'), /не файл Кармана/);
  assert.throws(() => C.parseImport(JSON.stringify({ app: 'offline-budget', schema: 99, data: {} })), /новой версии/);
  assert.throws(() => C.parseImport(JSON.stringify({ app: 'offline-budget', schema: 1, data: { tx: [{ id: 1 }] } })), /повреждён/);
  assert.throws(() => C.parseImport(JSON.stringify({ app: 'offline-budget', schema: 1, data: { tx: [{ id: 'a', updatedAt: 1, date: '2026-13-01', amount: 5 }] } })), /повреждён/);
});

test('parseImport: rejects wrong types in tx, recurring and categories', () => {
  const file = (data) => JSON.stringify({ app: 'offline-budget', schema: 1, data });
  const okTx = { id: 'a', updatedAt: 1, type: 'expense', date: '2026-12-01', amount: 500, categoryId: 'c-cafe' };
  const okRec = { id: 'r', updatedAt: 1, name: 'Аренда', type: 'expense', amount: 3500000, period: 'month', startDate: '2026-12-15', categoryId: 'c-home' };
  const okCat = { id: 'c', updatedAt: 1, name: 'Кофе', kind: 'expense', emoji: '☕' };
  eq(C.parseImport(file({ tx: [okTx], recurring: [okRec], categories: [okCat] })).tx.length, 1);
  for (const bad of [{ amount: '500' }, { amount: 5.5 }, { amount: 0 }, { type: 'gift' }])
    assert.throws(() => C.parseImport(file({ tx: [{ ...okTx, ...bad }] })), /повреждён/, JSON.stringify(bad));
  for (const bad of [{ startDate: undefined }, { startDate: '2026-02-30' }, { amount: '1' }, { period: 'day' }, { type: 'x' }])
    assert.throws(() => C.parseImport(file({ recurring: [{ ...okRec, ...bad }] })), /повреждён/, JSON.stringify(bad));
  for (const bad of [{ name: 5 }, { kind: 'other' }])
    assert.throws(() => C.parseImport(file({ categories: [{ ...okCat, ...bad }] })), /повреждён/, JSON.stringify(bad));
  // удалённые записи не проверяем: от них остаётся только отметка
  eq(C.parseImport(file({ tx: [{ id: 'd', updatedAt: 2, deleted: true }], recurring: [{ id: 'e', updatedAt: 2, deleted: true }] })).tx.length, 1);
});

test('toCSV: BOM, separator, escaping, formula guard', () => {
  const st = C.initialState();
  st.tx = [
    tx({ id: '1', amount: 35000, date: '2026-12-02', note: 'обед; "на работе"' }),
    tx({ id: '2', type: 'income', amount: 100, date: '2026-12-01', categoryId: 'c-salary', note: '=SUM(A1)' }),
    tx({ id: '3', amount: 1, date: '2026-12-03', deleted: true })
  ];
  const csv = C.toCSV(st);
  assert.ok(csv.startsWith('﻿Дата;Тип;Категория;Сумма;Обязательный;Заметка'));
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], '2026-12-01;Доход;Зарплата;1,00;;"=SUM(A1)"');
  assert.equal(lines[2], '2026-12-02;Расход;Кафе и доставка;"-350,00";нет;"обед; ""на работе"""');
});

test('labels', () => {
  assert.equal(C.periodLabel(C.periodOf('2026-12-05', 1), '2026-12-05'), 'Декабрь');
  assert.equal(C.periodLabel(C.periodOf('2025-12-05', 1), '2026-12-05'), 'Декабрь 2025');
  assert.equal(C.periodLabel(C.periodOf('2026-12-05', 5), '2026-12-05'), '5 дек – 4 янв 2027');
  assert.equal(C.humanDate('2026-12-05', '2026-12-05'), 'Сегодня');
  assert.equal(C.humanDate('2026-12-04', '2026-12-05'), 'Вчера');
  assert.equal(C.humanDate('2026-11-28', '2026-12-05'), '28 ноября');
  assert.equal(C.humanDate('2025-11-28', '2026-12-05'), '28 ноября 2025');
});

test('dailyLeft: per day until end of period, rounded down to whole money', () => {
  eq(C.dailyLeft(1500000, '2026-12-17', '2026-12-31'), { days: 15, perDay: 100000 });
  eq(C.dailyLeft(1000000, '2026-12-29', '2026-12-31'), { days: 3, perDay: 333300 });
  eq(C.dailyLeft(5000, '2026-12-31', '2026-12-31'), { days: 1, perDay: 5000 });
  assert.equal(C.dailyLeft(0, '2026-12-17', '2026-12-31'), null);
  assert.equal(C.dailyLeft(-500, '2026-12-17', '2026-12-31'), null);
  assert.equal(C.dailyLeft(1000, '2027-01-01', '2026-12-31'), null);
  // зарплата 10-го: период 10 дек – 9 янв
  const p = C.periodOf('2026-12-20', 10);
  eq(C.dailyLeft(2100000, '2026-12-20', p.end), { days: 21, perDay: 100000 });
});

test('nextPayday: salary and advance, short months, payday itself', () => {
  eq(C.nextPayday('2026-12-05', [10, 25]), { date: '2026-12-10', i: 0 });
  eq(C.nextPayday('2026-12-10', [10, 25]), { date: '2026-12-25', i: 1 }); // в день зарплаты деньги уже пришли
  eq(C.nextPayday('2026-12-26', [10, 25]), { date: '2027-01-10', i: 0 });
  eq(C.nextPayday('2026-12-26', [10]), { date: '2027-01-10', i: 0 });
  eq(C.nextPayday('2026-12-26', [10, 0]), { date: '2027-01-10', i: 0 });  // 0 — аванса нет
  // 31-е в феврале — последний день
  eq(C.nextPayday('2026-02-20', [31, 15]), { date: '2026-02-28', i: 0 });
  eq(C.nextPayday('2026-02-28', [31, 15]), { date: '2026-03-15', i: 1 });
  eq(C.nextPayday('2026-12-31', [1]), { date: '2027-01-01', i: 0 });
  // аванс и зарплата в один день — одна выплата
  eq(C.nextPayday('2026-12-05', [10, 10]), { date: '2026-12-10', i: 0 });
});

const rent = { id: 'r1', name: 'Аренда', amount: 3500000, type: 'expense', period: 'month', startDate: '2026-01-15', skips: [], updatedAt: 1 };
const salaryR = { id: 'r2', name: 'ЗП', amount: 9000000, type: 'income', period: 'month', startDate: '2026-01-12', skips: [], updatedAt: 1 };
const subR = { id: 'r3', name: 'Музыка', amount: 29900, type: 'expense', period: 'month', startDate: '2026-01-02', skips: [], updatedAt: 1 };

test('upcomingRecurring: unpaid expenses until a date, overdue included, income and paid excluded', () => {
  const u = C.upcomingRecurring([rent, salaryR, subR], [], '2026-12-05', '2026-12-24');
  eq(u.items.map(x => [x.r.id, x.date]), [['r3', '2026-12-02'], ['r1', '2026-12-15']]);
  assert.equal(u.total, 3529900);
  const paid = [{ id: 't', type: 'expense', amount: 3500000, date: '2026-12-05', recurringId: 'r1', recurringDate: '2026-12-15', updatedAt: 1 }];
  assert.equal(C.upcomingRecurring([rent], paid, '2026-12-05', '2026-12-24').total, 0);
  assert.equal(C.upcomingRecurring([Object.assign({}, rent, { skips: ['2026-12-15'] })], [], '2026-12-05', '2026-12-24').total, 0);
  assert.equal(C.upcomingRecurring([Object.assign({}, rent, { paused: true })], [], '2026-12-05', '2026-12-24').total, 0);
  assert.equal(C.upcomingRecurring([rent], [], '2026-12-05', '2026-12-14').total, 0); // аренда после выплаты
  assert.equal(C.upcomingRecurring([rent], [], '2026-12-15', '2026-12-15').total, 3500000);
});

test('frequentPicks: repeated category+amount over last 60 days, most frequent first', () => {
  const tx = (id, date, cat, amount, extra) => Object.assign({ id, type: 'expense', date, categoryId: cat, amount, updatedAt: 1, createdAt: Date.parse(date) }, extra);
  const list = [
    tx('a', '2026-12-01', 'c-cafe', 25000), tx('b', '2026-12-03', 'c-cafe', 25000), tx('c', '2026-12-04', 'c-cafe', 25000),
    tx('d', '2026-12-02', 'c-food', 120000), tx('e', '2026-12-04', 'c-food', 120000),
    tx('f', '2026-12-04', 'c-fun', 50000),                                     // один раз — не частое
    tx('g', '2026-09-01', 'c-transport', 6000), tx('h', '2026-09-02', 'c-transport', 6000), // старше 60 дней
    tx('i', '2026-12-01', 'c-home', 3500000, { recurringId: 'r1' }), tx('j', '2026-11-01', 'c-home', 3500000, { recurringId: 'r1' }),
    tx('k', '2026-12-01', 'c-cafe', 25000, { deleted: true }), tx('l', '2026-12-02', 'c-salary', 100, { type: 'income' }), tx('m', '2026-12-03', 'c-salary', 100, { type: 'income' })
  ];
  eq(C.frequentPicks(list, '2026-12-05', 'expense').map(p => [p.categoryId, p.amount, p.count]), [['c-cafe', 25000, 3], ['c-food', 120000, 2]]);
  eq(C.frequentPicks(list, '2026-12-05', 'income').map(p => p.categoryId), ['c-salary']);
  const many = [];
  for (let k = 0; k < 6; k++) for (let j = 0; j <= k; j++) many.push(tx('x' + k + j, '2026-12-0' + (j % 5 + 1), 'c' + k, 1000 + k));
  eq(C.frequentPicks(many, '2026-12-05', 'expense').map(p => p.categoryId), ['c5', 'c4', 'c3', 'c2']);
});

test('noteHints: recent distinct notes and the category a note always had', () => {
  const t = (id, date, cat, note, extra) => Object.assign({ id, type: 'expense', date, categoryId: cat, amount: 100, note, updatedAt: 1 }, extra);
  const list = [t('a', '2026-12-01', 'c-cafe', 'Обед'), t('b', '2026-12-03', 'c-cafe', 'обед '), t('c', '2026-12-02', 'c-fun', 'Кино'),
    t('d', '2026-12-02', 'c-food', 'Пятёрочка'), t('e', '2026-12-04', 'c-other', 'пятёрочка'), t('f', '2026-12-04', 'c-fun', 'Тайное', { deleted: true })];
  const h = C.noteHints(list, 'expense');
  eq(h.notes, ['пятёрочка', 'обед', 'Кино']); // свежие сверху, без повторов, как написал в последний раз
  assert.equal(h.categoryOf('ОБЕД'), 'c-cafe');
  assert.equal(h.categoryOf('кино'), 'c-fun');
  assert.equal(h.categoryOf('Пятёрочка'), null); // разные категории — не угадываем
  assert.equal(h.categoryOf('тайное'), null);
  assert.equal(h.categoryOf(''), null);
});

test('periodSummary: spent, change vs previous, optional share, top growth', () => {
  const t = (id, date, cat, amount, mandatory, type) => ({ id, type: type || 'expense', date, categoryId: cat, amount, mandatory: !!mandatory, updatedAt: 1 });
  const list = [
    t('1', '2026-10-03', 'c-food', 1000000, 1), t('2', '2026-10-05', 'c-cafe', 200000), t('3', '2026-10-06', 'c-fun', 300000),
    t('4', '2026-11-03', 'c-food', 900000, 1), t('5', '2026-11-05', 'c-cafe', 510000), t('6', '2026-11-06', 'c-fun', 100000),
    t('7', '2026-11-07', 'c-gifts', 40000), t('8', '2026-11-01', 'c-salary', 9000000, 0, 'income')
  ];
  const nov = C.periodOf('2026-11-15', 1);
  const s = C.periodSummary(list, nov, C.shiftPeriod(nov, -1));
  assert.equal(s.expense, 1550000);
  assert.equal(s.income, 9000000);
  assert.equal(s.saved, 7450000);
  assert.equal(s.optionalPct, 42);                    // 650 000 из 1 550 000
  assert.equal(s.changePct, 3);                       // 1 550 000 против 1 500 000
  eq(s.growth.map(g => [g.categoryId, g.delta]), [['c-cafe', 310000], ['c-gifts', 40000]]);
  const empty = C.periodSummary(list, C.shiftPeriod(nov, -1), C.shiftPeriod(nov, -2));
  assert.equal(empty.changePct, null);                // сравнивать не с чем
});

test('isNewer: release tag vs installed version', () => {
  assert.equal(C.isNewer('v1.2.0', '1.1.0'), true);
  assert.equal(C.isNewer('1.1.10', '1.1.9'), true);   // числа, не строки
  assert.equal(C.isNewer('v2.0.0', '1.99.99'), true);
  assert.equal(C.isNewer('v1.1.0', '1.1.0'), false);
  assert.equal(C.isNewer('1.0.9', '1.1.0'), false);
  assert.equal(C.isNewer('1.2', '1.1.5'), true);       // недостающая часть = 0
  assert.equal(C.isNewer('', '1.1.0'), false);
  assert.equal(C.isNewer(undefined, '1.1.0'), false);
  assert.equal(C.isNewer('latest', '1.1.0'), false);
});

test('demoState: three fresh months, valid data, cafe limit near 85%', () => {
  for (const today of ['2026-12-01', '2026-12-06', '2027-02-28', '2028-03-31']) {
    const s = C.demoState(today), ids = new Set(s.categories.map(c => c.id));
    const from = C.addDays(today, -95);
    assert.ok(s.tx.length > 40, today);
    for (const t of s.tx) {
      assert.ok(t.date <= today && t.date >= from, t.date + ' ' + today);
      assert.ok(Number.isInteger(t.amount) && t.amount > 0);
      assert.ok(ids.has(t.categoryId));
    }
    const p = C.periodOf(today, 1), st = C.limitsStatus(s.categories, C.summarize(s.tx, p), today, p);
    const cafe = st.find(x => x.id === 'c-cafe');
    assert.ok(cafe && cafe.warn, today + ' ' + JSON.stringify(cafe));
    // есть что оплатить в ближайшие дни
    assert.ok(C.dueRecurring(s.recurring, s.tx, today, 7).length >= 1, today);
    const back = C.parseImport(JSON.stringify(C.exportData(s)));
    eq([back.tx.length, back.recurring.length], [s.tx.length, s.recurring.length]);
  }
});

test('version is the same in index.html, package.json and the APK', () => {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
  const ui = html.match(/VERSION = '([^']+)'/)[1];
  assert.equal(ui, pkg, 'VERSION in index.html must match package.json');
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  // versionCode = major*10000 + minor*100 + patch: minor и patch должны влезать в 0..99
  pkg.split('.').slice(1).forEach(x => assert.ok(+x < 100, 'minor/patch must be < 100'));
});

console.log(`\n${n} tests passed`);
