// localStorage 存取層：帳本 (books)、收支紀錄 (transactions)、預算 (budgets)、定期收支 (recurrings) 的 CRUD
const DB = (() => {
  const BOOKS_KEY = 'voiceLedger.books';
  const TX_KEY = 'voiceLedger.transactions';
  const CURRENT_BOOK_KEY = 'voiceLedger.currentBookId';
  const BUDGETS_KEY = 'voiceLedger.budgets';
  const RECURRINGS_KEY = 'voiceLedger.recurrings';
  const CATEGORIES_KEY = 'voiceLedger.categories';
  const PAYMENT_METHODS_KEY = 'voiceLedger.paymentMethods';
  const RECORD_MODE_KEY = 'voiceLedger.recordMode';

  const DEFAULT_CATEGORIES = [
    { type: 'expense', name: '餐飲', icon: '🍜' },
    { type: 'expense', name: '交通', icon: '🚗' },
    { type: 'expense', name: '購物', icon: '🛍️' },
    { type: 'expense', name: '居住', icon: '🏠' },
    { type: 'expense', name: '娛樂', icon: '🎬' },
    { type: 'expense', name: '醫療', icon: '💊' },
    { type: 'expense', name: '教育', icon: '📚' },
    { type: 'expense', name: '人情', icon: '🎁' },
    { type: 'expense', name: '其他', icon: '📦' },
    { type: 'income', name: '薪資', icon: '💰' },
    { type: 'income', name: '獎金', icon: '🎉' },
    { type: 'income', name: '投資', icon: '📈' },
    { type: 'income', name: '退款', icon: '💵' },
    { type: 'income', name: '其他收入', icon: '💴' }
  ];

  const DEFAULT_PAYMENT_METHODS = [
    { name: '現金', icon: '💵' },
    { name: '信用卡', icon: '💳' },
    { name: '金融卡', icon: '🏧' },
    { name: '銀行轉帳', icon: '🏦' },
    { name: 'Line Pay', icon: '🟢' },
    { name: 'Apple Pay', icon: '🍎' },
    { name: '悠遊卡', icon: '🚇' }
  ];

  // 舊版「旅遊語音記帳」使用的 key，用來做一次性資料搬遷
  const OLD_TRIPS_KEY = 'voiceExpense.trips';
  const OLD_EXPENSES_KEY = 'voiceExpense.expenses';
  const OLD_CURRENT_TRIP_KEY = 'voiceExpense.currentTripId';

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      console.error('讀取資料失敗', key, e);
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.error('儲存資料失敗', key, error);
      throw new Error('資料無法儲存，可能是瀏覽器儲存空間已滿。請先匯出備份後再試一次。');
    }
  }

  // ---------- 一次性資料搬遷：舊版行程/花費 -> 新版帳本/收支紀錄 ----------
  function migrateFromOldVersion() {
    if (localStorage.getItem(BOOKS_KEY) !== null) return; // 已經是新版資料，不搬遷
    const oldTrips = readJSON(OLD_TRIPS_KEY, null);
    const oldExpenses = readJSON(OLD_EXPENSES_KEY, null);
    if (!oldTrips) return;

    const books = oldTrips.map(t => ({ id: t.id, name: t.name, currency: t.currency || 'TWD' }));
    const transactions = (oldExpenses || []).map(e => ({
      id: e.id,
      bookId: e.tripId,
      type: 'expense',
      amount: e.amount,
      category: e.category || '其他',
      note: e.note || '',
      rawText: e.rawText || '',
      timestamp: e.timestamp
    }));
    writeJSON(BOOKS_KEY, books);
    writeJSON(TX_KEY, transactions);
    const oldCurrent = localStorage.getItem(OLD_CURRENT_TRIP_KEY);
    if (oldCurrent) localStorage.setItem(CURRENT_BOOK_KEY, oldCurrent);
  }
  migrateFromOldVersion();

  // ---------- 首次啟動時，種入預設類別／付款方式 ----------
  function seedDefaults() {
    if (localStorage.getItem(CATEGORIES_KEY) === null) {
      writeJSON(CATEGORIES_KEY, DEFAULT_CATEGORIES.map(c => Object.assign({ id: uid(), builtin: true }, c)));
    }
    if (localStorage.getItem(PAYMENT_METHODS_KEY) === null) {
      writeJSON(PAYMENT_METHODS_KEY, DEFAULT_PAYMENT_METHODS.map(p => Object.assign({ id: uid(), builtin: true }, p)));
    }
  }
  seedDefaults();

  // ---------- Books ----------
  function getBooks() {
    return readJSON(BOOKS_KEY, []);
  }

  function saveBooks(books) {
    writeJSON(BOOKS_KEY, books);
  }

  function addBook({ name, currency }) {
    const books = getBooks();
    const book = { id: uid(), name, currency: currency || 'TWD' };
    books.push(book);
    saveBooks(books);
    return book;
  }

  function updateBook(id, patch) {
    const books = getBooks();
    const idx = books.findIndex(b => b.id === id);
    if (idx === -1) return null;
    books[idx] = Object.assign({}, books[idx], patch);
    saveBooks(books);
    return books[idx];
  }

  function deleteBook(id) {
    saveBooks(getBooks().filter(b => b.id !== id));
    saveTransactions(getTransactions().filter(t => t.bookId !== id));
    saveBudgets(getBudgetsRaw().filter(b => b.bookId !== id));
    saveRecurrings(getRecurringsRaw().filter(r => r.bookId !== id));
    if (getCurrentBookId() === id) {
      const remaining = getBooks();
      setCurrentBookId(remaining.length > 0 ? remaining[0].id : null);
    }
  }

  function getCurrentBookId() {
    return localStorage.getItem(CURRENT_BOOK_KEY) || null;
  }

  function setCurrentBookId(id) {
    if (id) localStorage.setItem(CURRENT_BOOK_KEY, id);
    else localStorage.removeItem(CURRENT_BOOK_KEY);
  }

  // ---------- Transactions ----------
  function getTransactions() {
    return readJSON(TX_KEY, []);
  }

  function saveTransactions(transactions) {
    writeJSON(TX_KEY, transactions);
  }

  // 一次批次修改多筆紀錄：fn 直接改傳入的陣列，改完整批存回（例如補填付款方式）
  function mutateTransactions(fn) {
    const transactions = getTransactions();
    const result = fn(transactions);
    saveTransactions(transactions);
    return result;
  }

  function addTransaction({ bookId, type, amount, category, note, rawText, timestamp, paymentMethod }) {
    const transactions = getTransactions();
    const tx = {
      id: uid(),
      bookId,
      type: type === 'income' ? 'income' : 'expense',
      amount: Number(amount),
      category: category || '其他',
      note: note || '',
      rawText: rawText || '',
      timestamp: timestamp || Date.now(),
      paymentMethod: paymentMethod || ''
    };
    transactions.push(tx);
    saveTransactions(transactions);
    return tx;
  }

  function updateTransaction(id, patch) {
    const transactions = getTransactions();
    const idx = transactions.findIndex(t => t.id === id);
    if (idx === -1) return null;
    transactions[idx] = Object.assign({}, transactions[idx], patch);
    saveTransactions(transactions);
    return transactions[idx];
  }

  function deleteTransaction(id) {
    saveTransactions(getTransactions().filter(t => t.id !== id));
  }

  function getTransactionsByBook(bookId, { type } = {}) {
    const all = getTransactions();
    return all.filter(t => (!bookId || t.bookId === bookId) && (!type || t.type === type));
  }

  // ---------- Budgets（每月固定預算，依帳本＋類別） ----------
  function getBudgetsRaw() {
    return readJSON(BUDGETS_KEY, []);
  }

  function saveBudgets(budgets) {
    writeJSON(BUDGETS_KEY, budgets);
  }

  function getBudgets(bookId) {
    return getBudgetsRaw().filter(b => b.bookId === bookId);
  }

  function setBudget(bookId, category, amount) {
    const budgets = getBudgetsRaw();
    const idx = budgets.findIndex(b => b.bookId === bookId && b.category === category);
    if (amount == null || amount <= 0) {
      if (idx !== -1) budgets.splice(idx, 1);
      saveBudgets(budgets);
      return null;
    }
    if (idx === -1) {
      const budget = { id: uid(), bookId, category, amount: Number(amount) };
      budgets.push(budget);
      saveBudgets(budgets);
      return budget;
    }
    budgets[idx].amount = Number(amount);
    saveBudgets(budgets);
    return budgets[idx];
  }

  // ---------- Recurrings（定期收支） ----------
  function getRecurringsRaw() {
    return readJSON(RECURRINGS_KEY, []);
  }

  function saveRecurrings(recurrings) {
    writeJSON(RECURRINGS_KEY, recurrings);
  }

  function getRecurrings(bookId) {
    return getRecurringsRaw().filter(r => r.bookId === bookId);
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function toDateStr(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  // 依頻率算出「下一次」日期字串 (YYYY-MM-DD)
  function computeNextDate(fromDateStr, frequency, dayOfMonth, weekday) {
    const d = new Date(fromDateStr + 'T00:00:00');
    if (frequency === 'daily') {
      d.setDate(d.getDate() + 1);
    } else if (frequency === 'weekly') {
      d.setDate(d.getDate() + 7);
    } else {
      // monthly／quarterly／yearly：移動 1／3／12 個月，並夾在該月天數內（例如 1/31 → 2/28）
      const step = frequency === 'yearly' ? 12 : frequency === 'quarterly' ? 3 : 1;
      const targetDay = dayOfMonth || d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + step);
      const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(targetDay, daysInMonth));
    }
    return toDateStr(d);
  }

  function addRecurring({ bookId, type, amount, category, note, frequency, dayOfMonth, weekday, startDate, paymentMethod }) {
    const recurrings = getRecurringsRaw();
    const start = startDate || toDateStr(new Date());
    const recurring = {
      id: uid(),
      bookId,
      type: type === 'income' ? 'income' : 'expense',
      amount: Number(amount),
      category: category || '其他',
      note: note || '',
      frequency: frequency || 'monthly',
      dayOfMonth: dayOfMonth || null,
      weekday: weekday != null ? weekday : null,
      startDate: start,
      nextDate: start,
      active: true,
      paymentMethod: paymentMethod || ''
    };
    recurrings.push(recurring);
    saveRecurrings(recurrings);
    return recurring;
  }

  function updateRecurring(id, patch) {
    const recurrings = getRecurringsRaw();
    const idx = recurrings.findIndex(r => r.id === id);
    if (idx === -1) return null;
    recurrings[idx] = Object.assign({}, recurrings[idx], patch);
    saveRecurrings(recurrings);
    return recurrings[idx];
  }

  function deleteRecurring(id) {
    saveRecurrings(getRecurringsRaw().filter(r => r.id !== id));
  }

  // 檢查所有啟用中的定期收支，把到期（含補記過去錯過的）的項目自動新增為收支紀錄
  // 回傳新增的紀錄數
  const MAX_CATCH_UP = 24; // 避免長時間沒開 App 時一次補太多筆
  // 新增時選過去的開始日期，一次最多補記這麼多筆（超過就請使用者把開始日期往後改）
  const MAX_BACKFILL = 400;

  // 從開始日期一路算到今天，列出每一個「應該已經發生」的日期（含今天）
  function dueOccurrenceDates(startDate, frequency, dayOfMonth, weekday) {
    const todayStr = toDateStr(new Date());
    const dates = [];
    let date = startDate;
    while (date <= todayStr && dates.length <= MAX_BACKFILL) {
      dates.push(date);
      date = computeNextDate(date, frequency, dayOfMonth, weekday);
    }
    return { dates: dates.slice(0, MAX_BACKFILL), tooMany: dates.length > MAX_BACKFILL, max: MAX_BACKFILL };
  }

  // maxCatchUp：每個項目這次最多補幾筆；onlyId：只處理指定的那一個項目
  function applyDueRecurrings({ maxCatchUp = MAX_CATCH_UP, onlyId } = {}) {
    const recurrings = getRecurringsRaw();
    const transactions = getTransactions();
    const occurrenceKeys = new Set(transactions.map(t => t.recurringOccurrenceKey).filter(Boolean));
    const todayStr = toDateStr(new Date());
    let addedCount = 0;
    let changed = false;

    recurrings.forEach(r => {
      if (!r.active || (onlyId && r.id !== onlyId)) return;
      let guard = 0;
      while (r.nextDate <= todayStr && guard < maxCatchUp) {
        const occurrenceKey = `${r.id}:${r.nextDate}`;
        if (!occurrenceKeys.has(occurrenceKey)) {
          transactions.push({
            id: uid(), bookId: r.bookId, type: r.type === 'income' ? 'income' : 'expense',
            amount: Number(r.amount), category: r.category || '其他', note: r.note || '',
            rawText: '[定期] ' + (r.note || r.category),
            timestamp: new Date(r.nextDate + 'T12:00:00').getTime(),
            paymentMethod: r.paymentMethod || '', recurringOccurrenceKey: occurrenceKey
          });
          occurrenceKeys.add(occurrenceKey);
          addedCount++;
        }
        r.nextDate = computeNextDate(r.nextDate, r.frequency, r.dayOfMonth, r.weekday);
        changed = true;
        guard++;
      }
    });

    if (addedCount > 0) saveTransactions(transactions);
    if (changed) saveRecurrings(recurrings);
    return addedCount;
  }

  // ---------- Categories（全帳本共用；內建類別不可刪除） ----------
  function getCategoriesRaw() {
    return readJSON(CATEGORIES_KEY, []);
  }

  function getCategories(type) {
    const all = getCategoriesRaw();
    return type ? all.filter(c => c.type === type) : all;
  }

  function getCategoryIcon(name) {
    const found = getCategoriesRaw().find(c => c.name === name);
    return found ? found.icon : '🏷️';
  }

  function addCategory(type, name, icon) {
    const all = getCategoriesRaw();
    const existing = all.find(c => c.type === type && c.name === name);
    if (existing) return existing;
    const category = { id: uid(), type: type === 'income' ? 'income' : 'expense', name, icon: icon || '📦', builtin: false };
    all.push(category);
    writeJSON(CATEGORIES_KEY, all);
    return category;
  }

  // 內建類別也可以刪除／改名，跟付款方式一樣不再特別保護
  function deleteCategory(id) {
    const all = getCategoriesRaw();
    const category = all.find(c => c.id === id);
    if (!category) return false;
    writeJSON(CATEGORIES_KEY, all.filter(c => c.id !== id));
    // 同時清掉所有帳本裡，指向這個已刪除類別的預算設定
    saveBudgets(getBudgetsRaw().filter(b => b.category !== category.name));
    return true;
  }

  // 編輯類別（改名、換圖示）。改名時同步更新所有帳本裡引用舊名稱的收支紀錄與預算，
  // 這樣改名不會讓過去的紀錄變成「找不到類別」的孤兒資料。
  function updateCategory(id, patch) {
    const all = getCategoriesRaw();
    const idx = all.findIndex(c => c.id === id);
    if (idx === -1) return null;
    const old = all[idx];
    if (patch.name && all.some(c => c.id !== id && c.type === old.type && c.name === patch.name)) return null;
    const updated = Object.assign({}, old, patch);
    all[idx] = updated;
    writeJSON(CATEGORIES_KEY, all);

    if (patch.name && patch.name !== old.name) {
      const transactions = getTransactions();
      let txChanged = false;
      transactions.forEach(t => {
        if (t.type === old.type && t.category === old.name) {
          t.category = patch.name;
          txChanged = true;
        }
      });
      if (txChanged) saveTransactions(transactions);

      if (old.type === 'expense') {
        const budgets = getBudgetsRaw();
        let budgetChanged = false;
        budgets.forEach(b => {
          if (b.category === old.name) {
            b.category = patch.name;
            budgetChanged = true;
          }
        });
        if (budgetChanged) saveBudgets(budgets);
      }
    }
    return updated;
  }

  // ---------- Payment methods（全帳本共用） ----------
  function getPaymentMethods() {
    return readJSON(PAYMENT_METHODS_KEY, []);
  }

  function getPaymentMethodIcon(name) {
    if (!name) return '';
    const found = getPaymentMethods().find(p => p.name === name);
    return found ? found.icon : '💰';
  }

  function addPaymentMethod(name, icon) {
    const all = getPaymentMethods();
    const existing = all.find(p => p.name === name);
    if (existing) return existing;
    const method = { id: uid(), name, icon: icon || '💰', builtin: false };
    all.push(method);
    writeJSON(PAYMENT_METHODS_KEY, all);
    return method;
  }

  // 付款方式沒有像類別那樣被語音關鍵字比對綁定，內建的也可以刪除／改名
  function deletePaymentMethod(id) {
    const all = getPaymentMethods();
    if (!all.some(p => p.id === id)) return false;
    writeJSON(PAYMENT_METHODS_KEY, all.filter(p => p.id !== id));
    return true;
  }

  // 改名時同步更新所有帳本裡引用舊名稱的收支紀錄，避免變成孤兒資料
  function updatePaymentMethod(id, patch) {
    const all = getPaymentMethods();
    const idx = all.findIndex(p => p.id === id);
    if (idx === -1) return null;
    const old = all[idx];
    if (patch.name && all.some(p => p.id !== id && p.name === patch.name)) return null;
    const updated = Object.assign({}, old, patch);
    all[idx] = updated;
    writeJSON(PAYMENT_METHODS_KEY, all);

    if (patch.name && patch.name !== old.name) {
      const transactions = getTransactions();
      let changed = false;
      transactions.forEach(t => {
        if (t.paymentMethod === old.name) {
          t.paymentMethod = patch.name;
          changed = true;
        }
      });
      if (changed) saveTransactions(transactions);
    }
    return updated;
  }

  // ---------- 記帳輸入模式（語音優先 / 手動優先，裝置本機設定，不隨備份匯出） ----------
  function getRecordMode() {
    return localStorage.getItem(RECORD_MODE_KEY) === 'manual' ? 'manual' : 'voice';
  }

  function setRecordMode(mode) {
    localStorage.setItem(RECORD_MODE_KEY, mode === 'manual' ? 'manual' : 'voice');
  }

  // ---------- Backup / Restore ----------
  function exportAll() {
    return {
      version: 3,
      exportedAt: new Date().toISOString(),
      books: getBooks(),
      transactions: getTransactions(),
      budgets: getBudgetsRaw(),
      recurrings: getRecurringsRaw(),
      categories: getCategoriesRaw(),
      paymentMethods: getPaymentMethods()
    };
  }

  // 合併匯入：只新增本機沒有的資料（依 id 判斷），不覆蓋、不刪除既有資料
  function importAll(data) {
    const incomingBooks = Array.isArray(data && data.books) ? data.books : [];
    const incomingTx = Array.isArray(data && data.transactions) ? data.transactions : [];
    const incomingBudgets = Array.isArray(data && data.budgets) ? data.budgets : [];
    const incomingRecurrings = Array.isArray(data && data.recurrings) ? data.recurrings : [];

    const books = getBooks();
    const existingBookIds = new Set(books.map(b => b.id));
    let addedBooks = 0;
    incomingBooks.forEach(b => {
      if (b && typeof b.id === 'string' && typeof b.name === 'string' && b.name.trim() && !existingBookIds.has(b.id)) {
        books.push({ id: b.id, name: b.name.trim().slice(0, 100), currency: String(b.currency || 'TWD').slice(0, 6) });
        existingBookIds.add(b.id);
        addedBooks++;
      }
    });
    saveBooks(books);

    const transactions = getTransactions();
    const existingTxIds = new Set(transactions.map(t => t.id));
    let addedTx = 0;
    incomingTx.forEach(t => {
      const amount = Number(t && t.amount);
      const timestamp = Number(t && t.timestamp);
      if (t && typeof t.id === 'string' && existingBookIds.has(t.bookId) && Number.isFinite(amount) && amount > 0 && Number.isFinite(timestamp) && !existingTxIds.has(t.id)) {
        transactions.push({
          id: t.id, bookId: t.bookId, type: t.type === 'income' ? 'income' : 'expense', amount,
          category: String(t.category || '其他').slice(0, 100), note: String(t.note || '').slice(0, 1000),
          rawText: String(t.rawText || '').slice(0, 1000), timestamp,
          paymentMethod: String(t.paymentMethod || '').slice(0, 100),
          recurringOccurrenceKey: t.recurringOccurrenceKey ? String(t.recurringOccurrenceKey).slice(0, 200) : undefined
        });
        existingTxIds.add(t.id);
        addedTx++;
      }
    });
    saveTransactions(transactions);

    const budgets = getBudgetsRaw();
    const existingBudgetIds = new Set(budgets.map(b => b.id));
    incomingBudgets.forEach(b => {
      if (b && b.id && !existingBudgetIds.has(b.id)) {
        budgets.push(b);
        existingBudgetIds.add(b.id);
      }
    });
    saveBudgets(budgets);

    const recurrings = getRecurringsRaw();
    const existingRecurringIds = new Set(recurrings.map(r => r.id));
    incomingRecurrings.forEach(r => {
      if (r && r.id && !existingRecurringIds.has(r.id)) {
        recurrings.push(r);
        existingRecurringIds.add(r.id);
      }
    });
    saveRecurrings(recurrings);

    // 類別／付款方式依名稱去重（不同裝置各自種預設值時 id 不會相同，但名稱相同就不必重複加入）
    const incomingCategories = Array.isArray(data && data.categories) ? data.categories : [];
    const categories = getCategoriesRaw();
    incomingCategories.forEach(c => {
      const type = c && c.type === 'income' ? 'income' : 'expense';
      const name = c && typeof c.name === 'string' ? c.name.trim().slice(0, 100) : '';
      if (name && !categories.some(existing => existing.type === type && existing.name === name)) {
        categories.push({ id: uid(), type, name, icon: String(c.icon || '📦').slice(0, 8), builtin: false });
      }
    });
    writeJSON(CATEGORIES_KEY, categories);

    const incomingPaymentMethods = Array.isArray(data && data.paymentMethods) ? data.paymentMethods : [];
    const paymentMethods = getPaymentMethods();
    incomingPaymentMethods.forEach(p => {
      const name = p && typeof p.name === 'string' ? p.name.trim().slice(0, 100) : '';
      if (name && !paymentMethods.some(existing => existing.name === name)) {
        paymentMethods.push({ id: uid(), name, icon: String(p.icon || '💰').slice(0, 8), builtin: false });
      }
    });
    writeJSON(PAYMENT_METHODS_KEY, paymentMethods);

    return { addedBooks, addedTx };
  }

  return {
    getBooks, addBook, updateBook, deleteBook,
    getCurrentBookId, setCurrentBookId,
    getTransactions, addTransaction, updateTransaction, deleteTransaction, getTransactionsByBook, mutateTransactions,
    getBudgets, setBudget,
    getRecurrings, addRecurring, updateRecurring, deleteRecurring, applyDueRecurrings, dueOccurrenceDates,
    getCategories, getCategoryIcon, addCategory, deleteCategory, updateCategory,
    getPaymentMethods, getPaymentMethodIcon, addPaymentMethod, deletePaymentMethod, updatePaymentMethod,
    getRecordMode, setRecordMode,
    exportAll, importAll
  };
})();
