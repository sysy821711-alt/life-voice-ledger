const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'excel-import.js'), 'utf8');

function load() {
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${source}\nthis.ExcelImport = ExcelImport;`, context);
  return context.ExcelImport;
}

// 模擬 App 匯出的單月分頁（跟 buildPeriodRows 的排列一樣）
const monthRows = [
  ['收支總計'], ['類別', '合計'], ['💰 收入', 30000], ['💸 支出', 230], ['總計', 29770], [],
  ['收入統計'], ['類別', '合計'], ['💰 薪資', 30000], ['收入總計', 30000], [],
  ['支出統計'], ['類別', '合計'], ['🍜 餐飲', 230], ['支出總計', 230], [],
  ['付款方式統計'], ['付款方式', '合計'], ['💵 現金', 230], [],
  ['收入明細'], ['日期', '金額', '類別', '備註'],
  ['2026-01-05', 30000, '💰 薪資', '一月薪水'], [],
  ['支出明細'], ['日期', '金額', '類別', '備註', '付款方式'],
  ['2026-01-06', 50, '🍜 餐飲', '咖啡', '💵 現金'],
  ['2026-01-06', 50, '🍜 餐飲', '咖啡', '💵 現金'],
  ['2026-01-07', 130, '🍜 餐飲', '', ''],
  []
];
const yearRows = [['2026年'], [], ['收支總計'], ['類別', '一月', '合計'], ['收入總計', 30000, 30000]];
const knownCats = ['餐飲', '薪資'];
const knownPays = ['現金'];

test('parseSheets 只讀收入明細／支出明細，略過年度總表與統計區塊，並拆掉圖示', () => {
  const X = load();
  const { items, skipped } = X.parseSheets([{ name: '年度總表', rows: yearRows }, { name: '2026年1月', rows: monthRows }], knownCats, knownPays);
  assert.equal(skipped, 0);
  assert.equal(items.length, 4);
  assert.deepEqual({ ...items[0] }, { type: 'income', date: '2026-01-05', amount: 30000, category: '薪資', categoryIcon: '💰', note: '一月薪水', paymentMethod: '', paymentIcon: '' });
  assert.equal(items[1].type, 'expense');
  assert.equal(items[1].paymentMethod, '現金');
  assert.equal(items[3].paymentMethod, '');
});

test('parseDate 支援文字日期與 Excel 日期序號', () => {
  const X = load();
  assert.equal(X.parseDate('2026-01-05'), '2026-01-05');
  assert.equal(X.parseDate('2026/1/5'), '2026-01-05');
  assert.equal(X.parseDate(46027), '2026-01-05');
  assert.equal(X.parseDate('2026-02-30'), null);
  assert.equal(X.parseDate('收入總計'), null);
});

test('splitIconLabel 名稱有空白也能對到已知類別；不認識的類別取第一個空白後的文字', () => {
  const X = load();
  assert.deepEqual({ ...X.splitIconLabel('☕ 早餐 店', ['早餐 店']) }, { icon: '☕', name: '早餐 店' });
  assert.deepEqual({ ...X.splitIconLabel('🎮 遊戲', []) }, { icon: '🎮', name: '遊戲' });
  assert.deepEqual({ ...X.splitIconLabel('遊戲', []) }, { icon: '', name: '遊戲' });
});

test('filterNew 依次數去重：同一個檔案匯入兩次不會重複，帳本有 1 筆咖啡、Excel 有 2 筆則補 1 筆', () => {
  const X = load();
  const { items } = X.parseSheets([{ name: '2026年1月', rows: monthRows }], knownCats, knownPays);
  const ts = (d) => new Date(2026, 0, d, 9, 30).getTime();
  const existing = [
    { type: 'expense', amount: 50, category: '餐飲', note: '', rawText: '咖啡', paymentMethod: '現金', timestamp: ts(6) }
  ];
  const r1 = X.filterNew(items, existing);
  assert.equal(r1.duplicates, 1);
  assert.equal(r1.fresh.length, 3);

  const all = existing.concat(r1.fresh.map(i => ({ ...i, timestamp: X.dateToTimestamp(i.date) })));
  const r2 = X.filterNew(items, all);
  assert.equal(r2.fresh.length, 0);
  assert.equal(r2.duplicates, 4);
});

test('收入紀錄去重不看付款方式', () => {
  const X = load();
  const items = [{ type: 'income', date: '2026-01-05', amount: 100, category: '薪資', note: '', paymentMethod: '' }];
  const existing = [{ type: 'income', amount: 100, category: '薪資', note: '', paymentMethod: '轉帳', timestamp: new Date(2026, 0, 5, 8).getTime() }];
  assert.equal(X.filterNew(items, existing).fresh.length, 0);
});
