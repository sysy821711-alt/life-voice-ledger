// 一次性「補填付款方式」：把付款方式空白的支出，依規則補上付款方式。
// 只處理純資料（收支紀錄陣列），不碰畫面與 localStorage，方便用 node 測試。
const PaymentBackfill = (() => {
  const RULES = [
    { key: 'parking', label: '停車費（交通＋備註含「停車」）', paymentMethod: '信用卡', icon: '💳' },
    { key: 'card', label: '全聯、SU（SketchUp）正版、Netflix', paymentMethod: '信用卡', icon: '💳' },
    { key: 'transfer', label: '房租、小孩生活費、零用金／零用錢、桃園店、桃園水電、公會會費、會計師', paymentMethod: '銀行轉帳', icon: '🏦' },
    { key: 'cash', label: '其他所有未指定的支出', paymentMethod: '現金', icon: '💵' }
  ];
  const CREDIT_CARD_WORDS = ['全聯', '正版', '網飛'];
  // 英文字大小寫都算；「SU」要單獨出現才算，避免 sushi 之類的字被誤判
  const CREDIT_CARD_PATTERNS = [/sketch\s*up/i, /netflix/i, /(^|[^a-z])su([^a-z]|$)/i];
  const TRANSFER_WORDS = ['房租', '小孩生活費', '零用金', '零用錢', '桃園店', '桃園水電', '公會', '會計師'];

  function isBlank(v) {
    return v == null || String(v).trim() === '';
  }

  function noteOf(t) {
    return `${t.note || ''} ${t.rawText || ''}`;
  }

  function ruleFor(t) {
    const category = String(t.category || '');
    const note = noteOf(t);
    if (category === '交通' && note.includes('停車')) return 'parking';
    const text = `${category} ${note}`;
    if (CREDIT_CARD_WORDS.some(w => text.includes(w)) || CREDIT_CARD_PATTERNS.some(p => p.test(text))) return 'card';
    if (TRANSFER_WORDS.some(w => text.includes(w))) return 'transfer';
    return 'cash';
  }

  // 找出要補的支出，依規則分組：{ groups: [{ ...rule, items: [tx] }], total, changes: [{ id, paymentMethod }] }
  function plan(transactions) {
    const groups = RULES.map(r => Object.assign({}, r, { items: [] }));
    const byKey = Object.fromEntries(groups.map(g => [g.key, g]));
    (transactions || []).forEach(t => {
      if (!t || t.type === 'income' || !isBlank(t.paymentMethod)) return;
      byKey[ruleFor(t)].items.push(t);
    });
    groups.forEach(g => g.items.sort((a, b) => a.timestamp - b.timestamp));
    const changes = [];
    groups.forEach(g => g.items.forEach(t => changes.push({ id: t.id, paymentMethod: g.paymentMethod })));
    return { groups, total: changes.length, changes };
  }

  // 直接改傳進來的陣列；只改「目前付款方式仍是空白」的那幾筆，回傳實際改了幾筆
  function applyFill(transactions, changes) {
    const map = new Map(changes.map(c => [c.id, c.paymentMethod]));
    let count = 0;
    transactions.forEach(t => {
      if (map.has(t.id) && t.type !== 'income' && isBlank(t.paymentMethod)) {
        t.paymentMethod = map.get(t.id);
        count++;
      }
    });
    return count;
  }

  // 復原：只把「還是當初補上的那個付款方式」的紀錄改回空白；之後手動改過的不動
  function applyUndo(transactions, changes) {
    const map = new Map(changes.map(c => [c.id, c.paymentMethod]));
    let count = 0;
    transactions.forEach(t => {
      if (map.has(t.id) && t.paymentMethod === map.get(t.id)) {
        t.paymentMethod = '';
        count++;
      }
    });
    return count;
  }

  return { RULES, plan, applyFill, applyUndo, ruleFor };
})();
