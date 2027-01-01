const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'payment-backfill.js'), 'utf8');

function load() {
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${source}\nthis.PaymentBackfill = PaymentBackfill;`, context);
  return context.PaymentBackfill;
}

const ts = (m, d) => new Date(2026, m - 1, d, 12).getTime();
const sample = () => [
  { id: 'a', type: 'expense', category: '交通', note: '停車費', amount: 60, paymentMethod: '', timestamp: ts(1, 2) },
  { id: 'b', type: 'expense', category: '交通', note: '', rawText: '捷運停車場', amount: 40, timestamp: ts(1, 3) },
  { id: 'c', type: 'expense', category: '交通', note: '計程車', amount: 200, paymentMethod: '', timestamp: ts(1, 4) },
  { id: 'd', type: 'expense', category: '居住', note: '一月房租', amount: 15000, paymentMethod: '', timestamp: ts(1, 5) },
  { id: 'e', type: 'expense', category: '小孩生活費', note: '', amount: 5000, paymentMethod: '  ', timestamp: ts(1, 6) },
  { id: 'f', type: 'expense', category: '其他', note: '零用錢', amount: 1000, paymentMethod: null, timestamp: ts(1, 7) },
  { id: 'g', type: 'expense', category: '其他', note: '給媽媽零用金', amount: 3000, paymentMethod: '', timestamp: ts(1, 8) },
  { id: 'h', type: 'expense', category: '餐飲', note: '午餐', amount: 120, paymentMethod: '', timestamp: ts(1, 9) },
  { id: 'i', type: 'expense', category: '居住', note: '房租', amount: 15000, paymentMethod: 'Line Pay', timestamp: ts(1, 10) },
  { id: 'j', type: 'income', category: '薪資', note: '', amount: 50000, paymentMethod: '', timestamp: ts(1, 11) },
  { id: 'k', type: 'expense', category: '購物', note: '停車', amount: 30, paymentMethod: '', timestamp: ts(1, 12) }
];

test('全聯、SU 正版、Netflix → 信用卡；桃園水電、公會會費、會計師 → 銀行轉帳（桃園店不算）', () => {
  const P = load();
  const r = P.plan([
    { id: 'p1', type: 'expense', category: '餐飲', note: '全聯買菜', amount: 500, paymentMethod: '', timestamp: ts(2, 1) },
    { id: 'p2', type: 'expense', category: '購物', note: '', rawText: '全聯福利中心', amount: 300, paymentMethod: '', timestamp: ts(2, 2) },
    { id: 'c0', type: 'expense', category: '其他', note: '桃園店', amount: 8000, paymentMethod: '', timestamp: ts(2, 3) },
    { id: 't2', type: 'expense', category: '其他', note: '公會會費', amount: 600, paymentMethod: '', timestamp: ts(2, 3) },
    { id: 't4', type: 'expense', category: '其他', note: '會計師記帳費', amount: 2500, paymentMethod: '', timestamp: ts(2, 3) },
    { id: 't5', type: 'expense', category: '居住', note: '桃園水電', amount: 3200, paymentMethod: '', timestamp: ts(2, 3) },
    { id: 't3', type: 'expense', category: '公會費', note: '', amount: 600, paymentMethod: '', timestamp: ts(2, 3) },
    { id: 's1', type: 'expense', category: '其他', note: 'SU正版', amount: 12000, paymentMethod: '', timestamp: ts(2, 5) },
    { id: 's2', type: 'expense', category: '教育', note: 'sketchup 年費', amount: 12000, paymentMethod: '', timestamp: ts(2, 5) },
    { id: 's3', type: 'expense', category: '其他', note: 'su 授權', amount: 12000, paymentMethod: '', timestamp: ts(2, 5) },
    { id: 'n1', type: 'expense', category: '娛樂', note: 'Netflix月費', amount: 390, paymentMethod: '', timestamp: ts(2, 5) },
    { id: 'c1', type: 'expense', category: '餐飲', note: '便當', amount: 100, paymentMethod: '', timestamp: ts(2, 4) },
    { id: 'c2', type: 'expense', category: '餐飲', note: 'sushi', amount: 300, paymentMethod: '', timestamp: ts(2, 6) }
  ]);
  const ids = (key) => [...r.groups.find(g => g.key === key).items.map(t => t.id)];
  assert.deepEqual(ids('card'), ['p1', 'p2', 's1', 's2', 's3', 'n1']);
  assert.deepEqual(ids('transfer'), ['t2', 't4', 't5', 't3']);
  assert.deepEqual(ids('cash'), ['c0', 'c1', 'c2']);
});

test('plan 依規則分組：停車費→信用卡、房租等→銀行轉帳、其他→現金；已有付款方式與收入不算', () => {
  const P = load();
  const r = P.plan(sample());
  const ids = (key) => [...r.groups.find(g => g.key === key).items.map(t => t.id)];
  assert.deepEqual(ids('parking'), ['a', 'b']);
  assert.deepEqual(ids('transfer'), ['d', 'e', 'f', 'g']);
  assert.deepEqual(ids('cash'), ['c', 'h', 'k']);
  assert.equal(r.total, 9);
});

test('applyFill 只改空白的；applyUndo 只改回仍是當初補上的值', () => {
  const P = load();
  const txs = sample();
  const { changes } = P.plan(txs);
  assert.equal(P.applyFill(txs, changes), 9);
  const by = (id) => txs.find(t => t.id === id);
  assert.equal(by('a').paymentMethod, '信用卡');
  assert.equal(by('d').paymentMethod, '銀行轉帳');
  assert.equal(by('h').paymentMethod, '現金');
  assert.equal(by('i').paymentMethod, 'Line Pay');
  assert.equal(by('j').paymentMethod, '');
  assert.equal(P.plan(txs).total, 0);
  assert.equal(P.applyFill(txs, changes), 0);

  by('h').paymentMethod = '悠遊卡'; // 補完後使用者自己改過
  assert.equal(P.applyUndo(txs, changes), 8);
  assert.equal(by('a').paymentMethod, '');
  assert.equal(by('h').paymentMethod, '悠遊卡');
  assert.equal(by('i').paymentMethod, 'Line Pay');
});
