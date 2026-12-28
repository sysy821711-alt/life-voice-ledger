// 解析 App 自己匯出的「收支統計報表」Excel：從每個工作表找出「收入明細」「支出明細」區塊，
// 轉成收支紀錄；並提供去重，避免把已經存在的帳再加一次。
// 這裡只處理「一列一列的儲存格資料」，不碰 XLSX 函式庫，方便用 node 測試。
const ExcelImport = (() => {
  const SECTION_TITLES = ['收支總計', '收入統計', '支出統計', '付款方式統計', '收入明細', '支出明細'];

  function cellText(v) {
    return v == null ? '' : String(v).trim();
  }

  // 儲存格可能是 "2026-01-05" 文字，也可能被 Excel 改成日期序號（數字）
  function parseDate(v) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      const d = new Date(Math.round((v - 25569) * 86400000));
      return toDateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    if (v instanceof Date && !isNaN(v)) {
      return toDateKey(v.getFullYear(), v.getMonth() + 1, v.getDate());
    }
    const m = cellText(v).match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (!m) return null;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const check = new Date(y, mo - 1, d);
    if (check.getFullYear() !== y || check.getMonth() !== mo - 1 || check.getDate() !== d) return null;
    return toDateKey(y, mo, d);
  }

  function toDateKey(y, m, d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  function parseAmount(v) {
    const n = typeof v === 'number' ? v : Number(cellText(v).replace(/[,\s$＄元]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  // 「🍜 餐飲」→ { icon: '🍜', name: '餐飲' }；優先比對已知名稱，名稱本身有空白也不會拆錯
  function splitIconLabel(v, knownNames) {
    const text = cellText(v);
    if (!text) return { icon: '', name: '' };
    const sorted = [...knownNames].sort((a, b) => b.length - a.length);
    for (const name of sorted) {
      if (!name) continue;
      if (text === name) return { icon: '', name };
      if (text.endsWith(' ' + name)) return { icon: text.slice(0, -name.length).trim(), name };
    }
    const idx = text.indexOf(' ');
    if (idx > 0) return { icon: text.slice(0, idx), name: text.slice(idx + 1).trim() };
    return { icon: '', name: text };
  }

  // sheets: [{ name, rows: [[cell, ...], ...] }]
  // 回傳 { items: [{ type, date, amount, category, categoryIcon, note, paymentMethod, paymentIcon }], skipped }
  function parseSheets(sheets, knownCategoryNames, knownPaymentNames) {
    const items = [];
    let skipped = 0;
    (sheets || []).forEach(sheet => {
      const rows = sheet.rows || [];
      for (let i = 0; i < rows.length; i++) {
        const title = cellText(rows[i] && rows[i][0]);
        if (title !== '收入明細' && title !== '支出明細') continue;
        const type = title === '收入明細' ? 'income' : 'expense';
        const header = (rows[i + 1] || []).map(cellText);
        const col = (label) => header.indexOf(label);
        const cDate = col('日期'), cAmount = col('金額'), cCat = col('類別'), cNote = col('備註'), cPay = col('付款方式');
        if (cDate < 0 || cAmount < 0) continue;
        let j = i + 2;
        for (; j < rows.length; j++) {
          const row = rows[j] || [];
          const first = cellText(row[0]);
          if (!row.some(c => cellText(c) !== '') || SECTION_TITLES.includes(first)) break;
          const date = parseDate(row[cDate]);
          const amount = parseAmount(row[cAmount]);
          if (!date || !amount) { skipped++; continue; }
          const cat = cCat >= 0 ? splitIconLabel(row[cCat], knownCategoryNames) : { icon: '', name: '' };
          const pay = type === 'expense' && cPay >= 0 ? splitIconLabel(row[cPay], knownPaymentNames) : { icon: '', name: '' };
          items.push({
            type, date, amount,
            category: cat.name || '其他', categoryIcon: cat.icon,
            note: cNote >= 0 ? cellText(row[cNote]) : '',
            paymentMethod: pay.name, paymentIcon: pay.icon
          });
        }
        i = j - 1;
      }
    });
    return { items, skipped };
  }

  function txKey(type, date, amount, category, note, paymentMethod) {
    return [type, date, amount, category, note, type === 'income' ? '' : (paymentMethod || '')].join('\u0001');
  }

  function dateKeyOfTimestamp(ts) {
    const d = new Date(ts);
    return toDateKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  // 用「次數」比對：帳本裡已有 2 筆一模一樣的（同一天兩杯 50 元咖啡），Excel 也有 2 筆，就一筆都不加；
  // Excel 有 3 筆才加 1 筆。所以同一個檔案匯入兩次，第二次不會再多出任何紀錄。
  function filterNew(items, existingTransactions) {
    const counts = new Map();
    (existingTransactions || []).forEach(t => {
      const type = t.type === 'income' ? 'income' : 'expense';
      const key = txKey(type, dateKeyOfTimestamp(t.timestamp), Number(t.amount), t.category, t.note || t.rawText || '', t.paymentMethod);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const fresh = [];
    let duplicates = 0;
    items.forEach(item => {
      const key = txKey(item.type, item.date, item.amount, item.category, item.note, item.paymentMethod);
      const left = counts.get(key) || 0;
      if (left > 0) {
        counts.set(key, left - 1);
        duplicates++;
      } else {
        fresh.push(item);
      }
    });
    return { fresh, duplicates };
  }

  // 日期記成當天中午，避免時區差一點就跑到前一天／後一天
  function dateToTimestamp(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    return new Date(y, m - 1, d, 12).getTime();
  }

  return { parseSheets, filterNew, dateToTimestamp, parseDate, splitIconLabel };
})();
