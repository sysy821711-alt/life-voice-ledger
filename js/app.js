// 主控制器：分頁切換、事件綁定、畫面渲染
(function () {
  const now = new Date();
  const state = {
    recognizedText: '',
    pendingTx: null,
    editingTxId: null,
    pendingType: 'expense',
    confirmType: 'expense',
    recurringType: 'expense',
    historyTypeFilter: '',
    historySearch: '',
    monthCollapsed: {},
    statsFilterTouched: false,
    categoryManageType: 'expense',
    statsPeriodType: 'month',
    statsPeriodYear: now.getFullYear(),
    statsPeriodMonth: now.getMonth()
  };

  const el = {};

  function cacheEls() {
    const ids = [
      'book-select', 'mic-btn', 'mic-status', 'transcript', 'manual-entry-link', 'mic-area', 'record-mode-toggle',
      'confirm-form', 'confirm-book-select', 'amount-input', 'category-chips', 'payment-chips', 'payment-chips-label', 'note-input',
      'save-expense-btn', 'cancel-expense-btn', 'record-empty-state', 'record-main',
      'history-list', 'history-empty', 'history-search-input', 'paste-receipt-link', 'stats-book-select',
      'stats-period-type-toggle', 'period-prev-btn', 'period-next-btn', 'period-label', 'export-period-excel-btn',
      'summary-table', 'income-table', 'income-pie-chart', 'income-pie-legend',
      'expense-table', 'payment-table', 'budget-card', 'budget-card-title',
      'trend-chart', 'stats-change-rate', 'pie-chart', 'pie-legend', 'budget-usage',
      'book-list', 'book-form', 'book-name-input', 'book-currency-input',
      'dictation-area', 'dictation-input', 'dictation-parse-btn',
      'confirm-form-title', 'datetime-input',
      'export-json-btn', 'export-excel-btn', 'import-file-input',
      'type-toggle', 'confirm-type-toggle', 'history-type-filter',
      'recurring-list', 'recurring-form', 'recurring-note-input', 'recurring-amount-input',
      'recurring-category-chips', 'recurring-payment-chips', 'recurring-payment-chips-label', 'recurring-frequency-input', 'recurring-start-input',
      'recurring-type-toggle', 'budget-form',
      'category-manage-type-toggle', 'category-manage-list', 'new-category-icon', 'new-category-name', 'new-category-btn',
      'payment-manage-list', 'new-payment-icon', 'new-payment-name', 'new-payment-btn',
      'backfill-preview-btn', 'backfill-preview', 'backfill-undo-btn'
    ];
    ids.forEach(id => {
      el[toCamel(id)] = document.getElementById(id);
    });
    el.tabPanels = document.querySelectorAll('.tab-panel');
    el.navButtons = document.querySelectorAll('.nav-btn');
  }

  function toCamel(id) {
    return id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  }

  function init() {
    cacheEls();
    bindNav();
    bindRecordTab();
    bindHistoryFilter();
    bindBookTab();
    bindRecurringTab();
    bindCategoryManageTab();
    bindStatsPeriod();
    el.statsBookSelect.addEventListener('change', () => {
      state.statsFilterTouched = true;
      renderStats();
    });
    ensureCurrentBook();
    DB.applyDueRecurrings();
    renderAll();
    handleShortcutEntry();
    registerServiceWorker();
  }

  function ensureCurrentBook() {
    const books = DB.getBooks();
    const current = DB.getCurrentBookId();
    if (!current && books.length > 0) {
      DB.setCurrentBookId(books[0].id);
    }
  }

  // 接收 iPhone「捷徑」帶進來的聽寫或收據 OCR 文字，沿用既有確認表單。
  // 這裡刻意不呼叫 saveTransaction()：網址只能預填，必須由使用者按下儲存。
  function handleShortcutEntry() {
    const request = getShortcutRequest(window.location.search, window.location.hash);
    if (!request) return;

    if (!DB.getCurrentBookId()) {
      alert('已收到捷徑內容，但目前沒有帳本。請先建立帳本，再重新執行捷徑。');
      switchTab('books');
      return;
    }

    openShortcutForm(request);
    clearShortcutParams();
  }

  function openShortcutForm(request) {
    const isReceipt = request.mode === 'receipt';
    const parsed = isReceipt ? parseReceiptText(request.text) : parseSpeechText(request.text);
    state.editingTxId = null;
    state.pendingType = parsed.type;
    setActiveTypeBtn(el.typeToggle, parsed.type);
    switchTab('record');
    openConfirmForm(Object.assign({}, parsed, { rawText: request.text }));
    el.confirmFormTitle.textContent = isReceipt ? '確認收據記帳' : '確認捷徑記帳';
    el.micStatus.textContent = isReceipt && parsed.amount == null
      ? '未能確認收據總金額，請手動填寫並檢查其他欄位'
      : '已從 iPhone 捷徑帶入，確認內容後再儲存';
    el.transcript.textContent = isReceipt
      ? `收據：${parsed.note || '已辨識'}`
      : request.text;
  }

  // 成功帶入後移除一次性參數，避免重新整理或返回頁面時再次彈出相同表單。
  // shortcut/text 可能出現在 query string（口述模式）或 fragment（收據模式），兩邊都要清。
  function clearShortcutParams() {
    const url = new URL(window.location.href);
    url.searchParams.delete('shortcut');
    url.searchParams.delete('text');
    const fragmentParams = new URLSearchParams(url.hash.replace(/^#/, ''));
    fragmentParams.delete('shortcut');
    fragmentParams.delete('text');
    url.hash = fragmentParams.toString() ? `#${fragmentParams.toString()}` : '';
    const cleanUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, '', cleanUrl);
  }

  function switchTab(tab) {
    el.tabPanels.forEach(panel => {
      panel.classList.toggle('active', panel.id === `tab-${tab}`);
    });
    el.navButtons.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    if (tab === 'stats') renderStats();
    if (tab === 'history') renderHistory();
    if (tab === 'books') { renderBooks(); renderBudgetForm(); renderCategoryManageList(); renderPaymentManageList(); }
    if (tab === 'record') renderRecordTab();
    if (tab === 'recurring') renderRecurringList();
  }

  function bindNav() {
    el.navButtons.forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
  }

  function bindTypeToggle(container, onChange) {
    container.querySelectorAll('.type-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        container.querySelectorAll('.type-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        onChange(btn.dataset.type);
      });
    });
  }

  function setActiveTypeBtn(container, type) {
    container.querySelectorAll('.type-btn').forEach(b => b.classList.toggle('active', b.dataset.type === type));
  }

  // 類別：一定要選一個。多附一顆「＋」用來即時新增自訂類別（含圖示）。
  function renderCategoryChips(container, type, selected, onSelect) {
    const categories = DB.getCategories(type);
    container.innerHTML = '';
    categories.forEach(cat => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (cat.name === selected ? ' selected' : '');
      chip.textContent = `${cat.icon} ${cat.name}`;
      chip.dataset.value = cat.name;
      chip.addEventListener('click', () => {
        container.querySelectorAll('.chip').forEach(c => c.classList.remove('selected'));
        chip.classList.add('selected');
        if (onSelect) onSelect(cat.name);
      });
      container.appendChild(chip);
    });
    const addChip = document.createElement('button');
    addChip.type = 'button';
    addChip.className = 'chip chip-add';
    addChip.textContent = '＋ 新增類別';
    addChip.addEventListener('click', () => {
      const icon = (prompt('輸入類別圖示（可留空，例如 🏋️）', '') || '').trim();
      const name = (prompt('輸入新類別名稱') || '').trim();
      if (!name) return;
      const created = DB.addCategory(type, name, icon);
      renderCategoryChips(container, type, created.name, onSelect);
      if (onSelect) onSelect(created.name);
    });
    container.appendChild(addChip);
  }

  // 付款方式：選填，可以不選（再點一次已選的 chip 會取消選取）。也附一顆「＋」新增。
  function renderPaymentChips(container, selected, onSelect) {
    const methods = DB.getPaymentMethods();
    container.innerHTML = '';
    methods.forEach(pm => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (pm.name === selected ? ' selected' : '');
      chip.textContent = `${pm.icon} ${pm.name}`;
      chip.dataset.value = pm.name;
      chip.addEventListener('click', () => {
        const wasSelected = chip.classList.contains('selected');
        container.querySelectorAll('.chip').forEach(c => c.classList.remove('selected'));
        if (!wasSelected) {
          chip.classList.add('selected');
          if (onSelect) onSelect(pm.name);
        } else if (onSelect) {
          onSelect(null);
        }
      });
      container.appendChild(chip);
    });
    const addChip = document.createElement('button');
    addChip.type = 'button';
    addChip.className = 'chip chip-add';
    addChip.textContent = '＋ 新增付款方式';
    addChip.addEventListener('click', () => {
      const icon = (prompt('輸入付款方式圖示（可留空，例如 💳）', '') || '').trim();
      const name = (prompt('輸入新付款方式名稱') || '').trim();
      if (!name) return;
      const created = DB.addPaymentMethod(name, icon);
      renderPaymentChips(container, created.name, onSelect);
      if (onSelect) onSelect(created.name);
    });
    container.appendChild(addChip);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function todayDateStr() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // 收入要「收款」、支出要「付款」，欄位標籤依類型顯示對應的字
  function paymentLabelFor(type) {
    return type === 'income' ? '收款方式（選填）' : '付款方式（選填）';
  }

  // ---------- Record tab ----------
  function bindRecordTab() {
    bindTypeToggle(el.typeToggle, (type) => { state.pendingType = type; });
    bindTypeToggle(el.confirmTypeToggle, (type) => {
      state.confirmType = type;
      state.pendingType = type;
      const categories = DB.getCategories(type);
      const fallback = categories.length ? categories[categories.length - 1].name : '其他';
      renderCategoryChips(el.categoryChips, type, fallback);
      el.paymentChipsLabel.textContent = paymentLabelFor(type);
    });

    el.recordModeToggle.addEventListener('click', (e) => {
      e.preventDefault();
      const next = DB.getRecordMode() === 'manual' ? 'voice' : 'manual';
      DB.setRecordMode(next);
      closeConfirmForm();
      renderRecordTab();
    });

    el.pasteReceiptLink.addEventListener('click', (e) => {
      e.preventDefault();
      pasteReceiptText();
    });

    el.micBtn.addEventListener('click', toggleListening);
    el.manualEntryLink.addEventListener('click', (e) => {
      e.preventDefault();
      state.editingTxId = null;
      openConfirmForm({ type: state.pendingType, amount: null, category: null, note: '', rawText: '' });
    });
    el.cancelExpenseBtn.addEventListener('click', closeConfirmForm);
    el.saveExpenseBtn.addEventListener('click', saveTransaction);
    el.dictationParseBtn.addEventListener('click', () => {
      const text = el.dictationInput.value.trim();
      if (!text) {
        el.dictationInput.focus();
        return;
      }
      const parsed = parseSpeechText(text);
      state.editingTxId = null;
      openConfirmForm(Object.assign({}, parsed, { rawText: text }));
      el.dictationInput.value = '';
    });
    el.bookSelect.addEventListener('change', () => {
      DB.setCurrentBookId(el.bookSelect.value || null);
      renderAll();
    });
  }

  // 捷徑只能開 Safari，資料不會進主畫面圖示；所以捷徑把辨識文字複製到剪貼簿，這裡再貼進主畫面的 App。
  async function pasteReceiptText() {
    if (!DB.getCurrentBookId()) {
      alert('請先建立並選擇一個帳本');
      return;
    }
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch (err) {
      text = window.prompt('請貼上收據或簡訊辨識出的文字') || '';
    }
    text = text.trim();
    if (!text) {
      alert('剪貼簿裡沒有文字，請先用「收據」捷徑辨識並複製');
      return;
    }
    openShortcutForm({ mode: 'receipt', text });
  }

  // 瀏覽器回報的是英文錯誤碼；多數只是暫時中斷，重按一次就好，不需要叫使用者改手動輸入
  function speechErrorMessage(code) {
    switch (code) {
      case 'aborted': return '辨識被中斷了，請再按一次麥克風';
      case 'no-speech': return '沒有聽到聲音，請再按一次麥克風';
      case 'audio-capture': return '抓不到麥克風，請確認沒有其他 App 正在使用';
      case 'not-allowed':
      case 'service-not-allowed': return '沒有麥克風或語音辨識的權限，請到 iPhone 設定允許，或改用手動輸入';
      case 'network': return '網路不穩，語音辨識暫時無法使用，請稍後再試或改用手動輸入';
      default: return `辨識失敗：${code}，請再按一次麥克風或改用手動輸入`;
    }
  }

  function toggleListening() {
    if (!Speech.isSupported) return;
    if (Speech.isListening()) {
      el.micStatus.textContent = '停止中…';
      Speech.stop();
      return;
    }
    startListening(false);
  }

  // 第一次被 iOS 中斷（aborted）時自動重試一次；重試還是失敗才請使用者再按。
  // 開始前先讓輸入框失焦：上一筆確認表單的鍵盤還沒收乾淨時開麥克風，iOS 容易直接中斷。
  function startListening(isRetry) {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    state.recognizedText = '';
    el.transcript.textContent = '';
    el.micStatus.textContent = isRetry ? '重新聆聽中…請說出收支項目與金額' : '聆聽中…請說出收支項目與金額';
    el.micBtn.classList.add('listening');

    Speech.start({
      lang: 'zh-TW',
      onResult: ({ finalText, interimText }) => {
        const text = finalText || interimText;
        el.transcript.textContent = text;
        // 有結果就先記著（不管是不是「最終」結果）：有些裝置的語音辨識結束時
        // 從沒送過 isFinal 的結果，只靠 finalText 會讓畫面卡在只顯示逐字稿、
        // 什麼都沒發生——退而求其次採用當下看到的逐字稿內容繼續往下走。
        if (text) state.recognizedText = text;
      },
      onEnd: () => {
        el.micBtn.classList.remove('listening');
        el.micStatus.textContent = '';
        if (state.recognizedText) {
          const parsed = parseSpeechText(state.recognizedText);
          state.editingTxId = null;
          openConfirmForm(Object.assign({}, parsed, { rawText: state.recognizedText }));
          state.recognizedText = '';
        } else {
          el.micStatus.textContent = '沒有聽到內容，請再按一次麥克風';
        }
      },
      onError: (err) => {
        if (err.message === 'aborted' && !isRetry && !state.recognizedText) {
          el.micStatus.textContent = '辨識被中斷了，自動重試中…';
          setTimeout(() => {
            if (!Speech.isListening()) startListening(true);
          }, 700);
          return;
        }
        el.micBtn.classList.remove('listening');
        // 重試是沒有手指點擊觸發的，若再失敗多半也是被中斷，統一提示再按一次
        el.micStatus.textContent = speechErrorMessage(isRetry ? 'aborted' : err.message);
      }
    });
  }

  function toDatetimeLocalValue(timestamp) {
    const d = new Date(timestamp);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function openConfirmForm({ type, amount, category, note, rawText, timestamp, paymentMethod, bookId }) {
    state.pendingTx = { rawText: rawText || '' };
    state.confirmType = type || 'expense';
    setActiveTypeBtn(el.confirmTypeToggle, state.confirmType);
    el.paymentChipsLabel.textContent = paymentLabelFor(state.confirmType);
    populateBookSelect(el.confirmBookSelect, DB.getBooks(), bookId || DB.getCurrentBookId());
    el.amountInput.value = amount != null ? amount : '';
    el.noteInput.value = note || '';
    el.datetimeInput.value = toDatetimeLocalValue(timestamp || Date.now());
    const categories = DB.getCategories(state.confirmType);
    const selected = category && categories.some(c => c.name === category)
      ? category
      : (categories.length ? categories[categories.length - 1].name : '其他');
    renderCategoryChips(el.categoryChips, state.confirmType, selected);
    renderPaymentChips(el.paymentChips, paymentMethod || null);
    el.confirmFormTitle.textContent = state.editingTxId ? '編輯收支' : '確認收支';
    el.confirmForm.classList.remove('hidden');
    el.amountInput.focus();
  }

  function closeConfirmForm() {
    el.confirmForm.classList.add('hidden');
    state.pendingTx = null;
    state.editingTxId = null;
    // 手動優先模式下沒有麥克風畫面可以回去，取消／存檔後直接重開一張空白表單，方便連續輸入
    const onRecordTab = document.getElementById('tab-record').classList.contains('active');
    if (DB.getRecordMode() === 'manual' && DB.getCurrentBookId() && onRecordTab) {
      openConfirmForm({ type: state.pendingType, amount: null, category: null, note: '', rawText: '' });
    }
  }

  function saveTransaction() {
    const bookId = el.confirmBookSelect.value || DB.getCurrentBookId();
    if (!bookId) {
      alert('請先建立並選擇一個帳本');
      return;
    }
    const amount = parseFloat(el.amountInput.value);
    if (isNaN(amount) || amount <= 0) {
      alert('請輸入有效的金額');
      return;
    }
    const type = state.confirmType;
    const categories = DB.getCategories(type);
    const selectedChip = el.categoryChips.querySelector('.chip.selected');
    const category = selectedChip ? selectedChip.dataset.value : (categories.length ? categories[categories.length - 1].name : '其他');
    const selectedPaymentChip = el.paymentChips.querySelector('.chip.selected');
    const paymentMethod = selectedPaymentChip ? selectedPaymentChip.dataset.value : '';
    const note = el.noteInput.value.trim();
    const rawText = state.pendingTx ? state.pendingTx.rawText : '';
    const parsedTimestamp = new Date(el.datetimeInput.value).getTime();
    const timestamp = isNaN(parsedTimestamp) ? Date.now() : parsedTimestamp;

    if (state.editingTxId) {
      DB.updateTransaction(state.editingTxId, { bookId, type, amount, category, note, rawText, timestamp, paymentMethod });
    } else {
      DB.addTransaction({ bookId, type, amount, category, note, rawText, timestamp, paymentMethod });
    }
    closeConfirmForm();
    el.transcript.textContent = '';
    switchTab('history');
  }

  function renderRecordTab() {
    const books = DB.getBooks();
    populateBookSelect(el.bookSelect, books, DB.getCurrentBookId());
    const hasBook = !!DB.getCurrentBookId();
    el.recordEmptyState.classList.toggle('hidden', hasBook);
    el.recordMain.classList.toggle('hidden', !hasBook);

    const manualFirst = DB.getRecordMode() === 'manual';
    el.recordModeToggle.textContent = manualFirst ? '🎤 切換為語音輸入' : '⌨️ 切換為手動輸入';
    el.typeToggle.classList.toggle('hidden', manualFirst);
    el.micArea.classList.toggle('hidden', manualFirst);

    if (manualFirst && hasBook && el.confirmForm.classList.contains('hidden')) {
      state.editingTxId = null;
      openConfirmForm({ type: state.pendingType, amount: null, category: null, note: '', rawText: '' });
    }

    el.micBtn.classList.toggle('hidden', !Speech.isSupported);
  }

  function populateBookSelect(selectEl, books, currentId) {
    selectEl.innerHTML = '';
    if (books.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '尚無帳本';
      selectEl.appendChild(opt);
      return;
    }
    books.forEach(book => {
      const opt = document.createElement('option');
      opt.value = book.id;
      opt.textContent = book.name;
      if (book.id === currentId) opt.selected = true;
      selectEl.appendChild(opt);
    });
  }

  // ---------- History tab ----------
  function bindHistoryFilter() {
    bindTypeToggle(el.historyTypeFilter, (type) => {
      state.historyTypeFilter = type;
      renderHistory();
    });
    el.historySearchInput.addEventListener('input', () => {
      state.historySearch = el.historySearchInput.value.trim().toLowerCase();
      renderHistory();
    });
  }

  function renderHistory() {
    const bookId = DB.getCurrentBookId();
    const filter = state.historyTypeFilter ? { type: state.historyTypeFilter } : {};
    const query = state.historySearch;
    const transactions = DB.getTransactionsByBook(bookId, filter)
      .filter(tx => !query || [tx.note, tx.rawText, tx.category, tx.paymentMethod]
        .some(field => field && field.toLowerCase().includes(query)))
      .sort((a, b) => b.timestamp - a.timestamp);
    el.historyList.innerHTML = '';
    el.historyEmpty.classList.toggle('hidden', transactions.length > 0);
    const book = DB.getBooks().find(b => b.id === bookId);
    const currency = book ? book.currency : '';

    // 依「年-月」分組，長清單可以逐月收合；搜尋中則全部展開方便看結果
    const groups = [];
    const groupByKey = new Map();
    transactions.forEach(tx => {
      const d = new Date(tx.timestamp);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      let group = groupByKey.get(key);
      if (!group) {
        group = { key, label: `${d.getFullYear()}年${d.getMonth() + 1}月`, items: [], income: 0, expense: 0 };
        groupByKey.set(key, group);
        groups.push(group);
      }
      group.items.push(tx);
      if (tx.type === 'income') group.income += tx.amount; else group.expense += tx.amount;
    });

    groups.forEach((group, index) => {
      const collapsed = query ? false : (state.monthCollapsed[group.key] != null ? state.monthCollapsed[group.key] : index !== 0);
      const groupEl = document.createElement('li');
      groupEl.className = 'history-month-group';
      const net = group.income - group.expense;
      const netClass = net >= 0 ? 'income' : 'expense';
      const netSign = net >= 0 ? '+' : '−';
      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'history-month-header';
      header.setAttribute('aria-expanded', String(!collapsed));
      header.innerHTML = `
        <span class="history-month-caret">${collapsed ? '▸' : '▾'}</span>
        <span class="history-month-label">${escapeHtml(group.label)}</span>
        <span class="history-month-count">${group.items.length} 筆</span>
        <span class="history-month-net ${netClass}">${netSign}${escapeHtml(currency)} ${Math.abs(net).toLocaleString()}</span>
      `;
      const itemsList = document.createElement('ul');
      itemsList.className = 'history-month-items' + (collapsed ? ' collapsed' : '');
      group.items.forEach(tx => itemsList.appendChild(buildHistoryItem(tx, currency)));
      header.addEventListener('click', () => {
        const nowCollapsed = !itemsList.classList.contains('collapsed');
        itemsList.classList.toggle('collapsed', nowCollapsed);
        state.monthCollapsed[group.key] = nowCollapsed;
        header.querySelector('.history-month-caret').textContent = nowCollapsed ? '▸' : '▾';
        header.setAttribute('aria-expanded', String(!nowCollapsed));
      });
      groupEl.appendChild(header);
      groupEl.appendChild(itemsList);
      el.historyList.appendChild(groupEl);
    });
  }

  function buildHistoryItem(tx, currency) {
    const item = document.createElement('li');
    item.className = 'history-item';
    const date = new Date(tx.timestamp);
    const dateStr = `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    const badgeBg = getCategoryColor(tx.category) + '22';
    const badgeText = getCategoryTextColor(tx.category);
    const catIcon = DB.getCategoryIcon(tx.category);
    const sign = tx.type === 'income' ? '+' : '−';
    const amountClass = tx.type === 'income' ? 'income' : 'expense';
    const paymentBadge = tx.paymentMethod
      ? `<span class="history-payment">${DB.getPaymentMethodIcon(tx.paymentMethod)} ${escapeHtml(tx.paymentMethod)}</span>`
      : '';
    item.innerHTML = `
      <div class="history-main">
        <div class="history-top">
          <span class="history-category" style="background:${badgeBg};color:${badgeText}">${escapeHtml(catIcon)} ${escapeHtml(tx.category)}</span>
          ${paymentBadge}
          <span class="history-date">${dateStr}</span>
        </div>
        <div class="history-note">${escapeHtml(tx.note || tx.rawText || '（無備註）')}</div>
      </div>
      <div class="history-amount ${amountClass}">${sign}${escapeHtml(currency)} ${Number(tx.amount).toLocaleString()}</div>
      <div class="history-actions">
        <button class="history-edit" aria-label="編輯">✎</button>
        <button class="history-delete" aria-label="刪除">✕</button>
      </div>
    `;
    item.querySelector('.history-edit').addEventListener('click', () => {
      state.editingTxId = tx.id;
      openConfirmForm({
        type: tx.type,
        amount: tx.amount,
        category: tx.category,
        note: tx.note,
        rawText: tx.rawText,
        timestamp: tx.timestamp,
        paymentMethod: tx.paymentMethod,
        bookId: tx.bookId
      });
      switchTab('record');
    });
    item.querySelector('.history-delete').addEventListener('click', () => {
      if (confirm('確定刪除這筆紀錄？')) {
        DB.deleteTransaction(tx.id);
        renderHistory();
        if (document.getElementById('tab-stats').classList.contains('active')) renderStats();
      }
    });
    return item;
  }

  // ---------- Stats tab ----------
  function bindStatsPeriod() {
    bindTypeToggle(el.statsPeriodTypeToggle, (type) => {
      state.statsPeriodType = type;
      const today = new Date();
      state.statsPeriodYear = today.getFullYear();
      state.statsPeriodMonth = today.getMonth();
      renderStats();
    });
    el.periodPrevBtn.addEventListener('click', () => shiftStatsPeriod(-1));
    el.periodNextBtn.addEventListener('click', () => shiftStatsPeriod(1));
    el.exportPeriodExcelBtn.addEventListener('click', () => exportExcel(currentStatsPeriod()));
  }

  function shiftStatsPeriod(delta) {
    if (state.statsPeriodType === 'year') {
      state.statsPeriodYear += delta;
    } else {
      let m = state.statsPeriodMonth + delta;
      let y = state.statsPeriodYear;
      while (m < 0) { m += 12; y -= 1; }
      while (m > 11) { m -= 12; y += 1; }
      state.statsPeriodMonth = m;
      state.statsPeriodYear = y;
    }
    renderStats();
  }

  function periodLabelFor(period) {
    if (!period) return '全部';
    return period.type === 'year'
      ? `${period.year}年`
      : `${period.year}年${period.month + 1}月`;
  }

  function currentStatsPeriod() {
    return state.statsPeriodType === 'year'
      ? { type: 'year', year: state.statsPeriodYear }
      : { type: 'month', year: state.statsPeriodYear, month: state.statsPeriodMonth };
  }

  function periodLabelText() {
    return periodLabelFor(currentStatsPeriod());
  }

  function renderSummaryTable(container, income, expense, net) {
    container.innerHTML = `
      <table class="breakdown-table">
        <thead><tr><th>項目</th><th>金額</th></tr></thead>
        <tbody>
          <tr><td>💰 收入</td><td class="income">${income.toLocaleString()}</td></tr>
          <tr><td>💸 支出</td><td class="expense">${expense.toLocaleString()}</td></tr>
          <tr class="breakdown-total-row"><td>總計</td><td class="${net < 0 ? 'expense' : 'income'}">${net.toLocaleString()}</td></tr>
        </tbody>
      </table>
    `;
  }

  function renderBreakdownTable(container, rows, totalLabel, totalValue) {
    let html = '<table class="breakdown-table"><thead><tr><th>類別</th><th>合計</th></tr></thead><tbody>';
    rows.forEach(r => {
      html += `<tr><td>${escapeHtml(r.icon)} ${escapeHtml(r.label)}</td><td>${Number(r.value).toLocaleString()}</td></tr>`;
    });
    html += `<tr class="breakdown-total-row"><td>${escapeHtml(totalLabel)}</td><td>${totalValue.toLocaleString()}</td></tr>`;
    html += '</tbody></table>';
    container.innerHTML = html;
  }

  function renderPieLegend(container, rows, total) {
    container.innerHTML = '';
    rows.forEach((d) => {
      const percent = total > 0 ? (d.value / total * 100) : 0;
      const row = document.createElement('div');
      row.className = 'legend-row';
      row.innerHTML = `<span class="legend-dot" style="background:${getCategoryColor(d.label)}"></span>
        <span class="legend-label">${escapeHtml(d.icon)} ${escapeHtml(d.label)}</span>
        <span class="legend-value">${d.value.toLocaleString()}（${percent.toFixed(0)}%）</span>`;
      container.appendChild(row);
    });
  }

  function renderStats() {
    const books = DB.getBooks();
    const prevValue = el.statsBookSelect.value;
    el.statsBookSelect.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = '全部帳本';
    el.statsBookSelect.appendChild(allOpt);
    books.forEach(book => {
      const opt = document.createElement('option');
      opt.value = book.id;
      opt.textContent = book.name;
      el.statsBookSelect.appendChild(opt);
    });
    const optionValues = Array.from(el.statsBookSelect.options).map(o => o.value);
    if (state.statsFilterTouched && optionValues.includes(prevValue)) {
      el.statsBookSelect.value = prevValue;
    } else {
      el.statsBookSelect.value = DB.getCurrentBookId() || '';
    }

    const bookId = el.statsBookSelect.value || null;
    const transactions = DB.getTransactionsByBook(bookId);

    el.periodLabel.textContent = periodLabelText();
    el.exportPeriodExcelBtn.textContent = `匯出 ${periodLabelText()} 的 Excel`;
    const period = currentStatsPeriod();
    const periodSummary = Stats.summarizePeriod(transactions, period, DB.getCategories(), DB.getPaymentMethods());

    renderSummaryTable(el.summaryTable, periodSummary.income, periodSummary.expense, periodSummary.net);
    renderBreakdownTable(el.incomeTable, periodSummary.incomeByCategory, '收入總計', periodSummary.income);
    renderBreakdownTable(el.expenseTable, periodSummary.expenseByCategory, '支出總計', periodSummary.expense);
    renderBreakdownTable(el.paymentTable, periodSummary.paymentBreakdown, '支出總計', periodSummary.expense);

    const incomeChartData = periodSummary.incomeByCategory.filter(d => d.value > 0);
    renderPieChart(el.incomePieChart, incomeChartData, '收入');
    renderPieLegend(el.incomePieLegend, incomeChartData, periodSummary.income);

    const expenseChartData = periodSummary.expenseByCategory.filter(d => d.value > 0);
    renderPieChart(el.pieChart, expenseChartData, '支出');
    renderPieLegend(el.pieLegend, expenseChartData, periodSummary.expense);

    // 每月收支趨勢／變化率：看全部歷史月份，跟上面挑選的單一期間分開顯示
    const allTimeSummary = Stats.summarize(transactions);
    renderGroupedBarChart(el.trendChart, allTimeSummary.monthlyData);
    if (allTimeSummary.expenseChangeRate == null) {
      el.statsChangeRate.textContent = '';
    } else {
      const rate = allTimeSummary.expenseChangeRate;
      el.statsChangeRate.textContent = `本月支出較上月${rate >= 0 ? '增加' : '減少'} ${Math.abs(rate).toFixed(1)}%`;
      el.statsChangeRate.classList.toggle('negative', rate > 0);
    }

    // 預算是「每月」的概念，切到年度檢視時先不顯示
    if (state.statsPeriodType === 'year') {
      el.budgetCard.classList.add('hidden');
    } else {
      el.budgetCard.classList.remove('hidden');
      el.budgetCardTitle.textContent = `${periodLabelText()}預算使用狀況`;
      if (!bookId) {
        el.budgetUsage.innerHTML = '<p class="chart-empty-text">請選擇特定帳本以查看預算使用狀況</p>';
      } else {
        const budgets = DB.getBudgets(bookId);
        const usage = Stats.budgetUsage(transactions, budgets, state.statsPeriodYear, state.statsPeriodMonth);
        renderBudgetBars(el.budgetUsage, usage);
      }
    }
  }

  // ---------- Recurring tab ----------
  function frequencyLabel(r) {
    if (r.frequency === 'daily') return '每天';
    if (r.frequency === 'weekly') {
      const days = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
      return `每${days[r.weekday || 0]}`;
    }
    if (r.frequency === 'quarterly') return `每季${r.dayOfMonth || '?'}日`;
    if (r.frequency === 'yearly') return `每年${Number(String(r.startDate).slice(5, 7))}月${r.dayOfMonth || '?'}日`;
    return `每月${r.dayOfMonth || '?'}日`;
  }

  function bindRecurringTab() {
    bindTypeToggle(el.recurringTypeToggle, (type) => {
      state.recurringType = type;
      const categories = DB.getCategories(type);
      const fallback = categories.length ? categories[categories.length - 1].name : '其他';
      renderCategoryChips(el.recurringCategoryChips, type, fallback);
      el.recurringPaymentChipsLabel.textContent = paymentLabelFor(type);
    });
    renderCategoryChips(el.recurringCategoryChips, state.recurringType, '其他');
    renderPaymentChips(el.recurringPaymentChips, null);
    el.recurringPaymentChipsLabel.textContent = paymentLabelFor(state.recurringType);
    el.recurringStartInput.value = todayDateStr();

    el.recurringForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const bookId = DB.getCurrentBookId();
      if (!bookId) {
        alert('請先建立並選擇一個帳本');
        return;
      }
      const amount = parseFloat(el.recurringAmountInput.value);
      if (isNaN(amount) || amount <= 0) {
        alert('請輸入有效的金額');
        return;
      }
      const categories = DB.getCategories(state.recurringType);
      const selectedChip = el.recurringCategoryChips.querySelector('.chip.selected');
      const category = selectedChip ? selectedChip.dataset.value : (categories.length ? categories[categories.length - 1].name : '其他');
      const selectedPaymentChip = el.recurringPaymentChips.querySelector('.chip.selected');
      const paymentMethod = selectedPaymentChip ? selectedPaymentChip.dataset.value : '';
      const note = el.recurringNoteInput.value.trim();
      const frequency = el.recurringFrequencyInput.value;
      const startDate = el.recurringStartInput.value || todayDateStr();
      const startDateObj = new Date(startDate + 'T00:00:00');
      const dayOfMonth = ['monthly', 'quarterly', 'yearly'].includes(frequency) ? startDateObj.getDate() : null;
      const weekday = null;

      // 開始日期是今天或過去：新增當下就把到今天為止應該發生的都補記進紀錄，
      // 補記前先告訴使用者筆數，避免一次寫進一堆不想要的紀錄
      const due = DB.dueOccurrenceDates(startDate, frequency, dayOfMonth, weekday);
      if (due.tooMany) {
        alert(`從這個開始日期算起要補記超過 ${due.max} 筆，請把開始日期往後改。`);
        return;
      }
      if (due.dates.length > 0 && startDate < todayDateStr()) {
        const fmt = (d) => d.replace(/-/g, '/');
        const range = due.dates.length === 1 ? fmt(due.dates[0]) : `${fmt(due.dates[0])} ～ ${fmt(due.dates[due.dates.length - 1])}`;
        if (!confirm(`開始日期是過去的日期，新增後會立刻補記 ${due.dates.length} 筆（${range}），之後照週期繼續自動新增。\n\n確定要新增嗎？`)) {
          return;
        }
      }

      const recurring = DB.addRecurring({ bookId, type: state.recurringType, amount, category, note, frequency, dayOfMonth, weekday, startDate, paymentMethod });
      if (due.dates.length > 0) {
        const added = DB.applyDueRecurrings({ maxCatchUp: due.dates.length, onlyId: recurring.id });
        if (added > 1) alert(`已新增，並補記 ${added} 筆收支紀錄`);
      }
      el.recurringForm.reset();
      el.recurringStartInput.value = todayDateStr();
      renderCategoryChips(el.recurringCategoryChips, state.recurringType, category);
      renderPaymentChips(el.recurringPaymentChips, null);
      renderRecurringList();
    });
  }

  function renderRecurringList() {
    const bookId = DB.getCurrentBookId();
    const items = bookId ? DB.getRecurrings(bookId) : [];
    el.recurringList.innerHTML = '';
    if (items.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-state';
      li.textContent = '尚未設定任何定期收支';
      el.recurringList.appendChild(li);
      return;
    }
    items.forEach(r => {
      const li = document.createElement('li');
      li.className = 'history-item' + (r.active ? '' : ' inactive');
      const badgeBg = getCategoryColor(r.category) + '22';
      const badgeText = getCategoryTextColor(r.category);
      const catIcon = DB.getCategoryIcon(r.category);
      const sign = r.type === 'income' ? '+' : '−';
      const amountClass = r.type === 'income' ? 'income' : 'expense';
      const paymentBadge = r.paymentMethod
        ? `<span class="history-payment">${escapeHtml(DB.getPaymentMethodIcon(r.paymentMethod))} ${escapeHtml(r.paymentMethod)}</span>`
        : '';
      li.innerHTML = `
        <div class="history-main">
          <div class="history-top">
            <span class="history-category" style="background:${badgeBg};color:${badgeText}">${escapeHtml(catIcon)} ${escapeHtml(r.category)}</span>
            ${paymentBadge}
            <span class="history-date">${escapeHtml(frequencyLabel(r))} · 下次 ${escapeHtml(r.nextDate)}</span>
          </div>
          <div class="history-note">${escapeHtml(r.note || r.category)}</div>
        </div>
        <div class="history-amount ${amountClass}">${sign}${r.amount.toLocaleString()}</div>
        <div class="history-actions">
          <button class="recurring-toggle" aria-label="啟用或暫停">${r.active ? '⏸' : '▶'}</button>
          <button class="history-delete" aria-label="刪除">✕</button>
        </div>
      `;
      li.querySelector('.recurring-toggle').addEventListener('click', () => {
        DB.updateRecurring(r.id, { active: !r.active });
        renderRecurringList();
      });
      li.querySelector('.history-delete').addEventListener('click', () => {
        if (confirm('確定刪除這筆定期收支設定？')) {
          DB.deleteRecurring(r.id);
          renderRecurringList();
        }
      });
      el.recurringList.appendChild(li);
    });
  }

  // ---------- Books tab ----------
  function bindBookTab() {
    el.bookForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = el.bookNameInput.value.trim();
      if (!name) return;
      const book = DB.addBook({
        name,
        currency: el.bookCurrencyInput.value.trim() || 'TWD'
      });
      DB.setCurrentBookId(book.id);
      el.bookForm.reset();
      renderAll();
      switchTab('record');
    });

    el.exportJsonBtn.addEventListener('click', exportJson);
    el.exportExcelBtn.addEventListener('click', () => exportExcel());
    el.importFileInput.addEventListener('change', handleImportFile);
    el.backfillPreviewBtn.addEventListener('click', showBackfillPreview);
    el.backfillUndoBtn.addEventListener('click', undoBackfill);
  }

  // ---------- 一次性補填付款方式 ----------
  const BACKFILL_BACKUP_KEY = 'voiceLedger.paymentBackfillBackup';

  function readBackfillBackup() {
    try { return JSON.parse(localStorage.getItem(BACKFILL_BACKUP_KEY) || 'null'); } catch (e) { return null; }
  }

  function renderBackfillUndo() {
    const backup = readBackfillBackup();
    el.backfillUndoBtn.classList.toggle('hidden', !backup);
    if (backup) {
      const d = new Date(backup.at);
      el.backfillUndoBtn.textContent = `復原上一次補填（${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}，${backup.changes.length} 筆）`;
    }
  }

  function showBackfillPreview() {
    const bookId = DB.getCurrentBookId();
    const book = DB.getBooks().find(b => b.id === bookId);
    if (!book) {
      alert('請先建立並選擇一個帳本');
      return;
    }
    const result = PaymentBackfill.plan(DB.getTransactionsByBook(bookId));
    el.backfillPreview.classList.remove('hidden');
    if (result.total === 0) {
      el.backfillPreview.innerHTML = `<p class="backfill-summary">帳本「${escapeHtml(book.name)}」裡沒有付款方式空白的支出，不需要補填 👍</p>`;
      return;
    }
    const groupHtml = result.groups.map(g => {
      const list = g.items.map(t => `<li>${formatDateOnly(t.timestamp)}　${escapeHtml(DB.getCategoryIcon(t.category))} ${escapeHtml(t.category)}　${escapeHtml(t.note || t.rawText || '')}　<b>${t.amount.toLocaleString()}</b></li>`).join('');
      return `
        <div class="backfill-group">
          <div class="backfill-group-head"><span>${escapeHtml(g.label)} → ${g.icon} ${escapeHtml(g.paymentMethod)}</span><b>${g.items.length} 筆</b></div>
          ${g.items.length ? `<details><summary>查看明細</summary><ul>${list}</ul></details>` : ''}
        </div>`;
    }).join('');
    el.backfillPreview.innerHTML = `
      <p class="backfill-summary">帳本「${escapeHtml(book.name)}」共有 <b>${result.total}</b> 筆支出付款方式空白，預計這樣補：</p>
      ${groupHtml}
      <div class="backfill-actions">
        <button type="button" class="secondary-btn" data-backfill="cancel">取消</button>
        <button type="button" class="primary-btn" data-backfill="apply">確認套用（${result.total} 筆）</button>
      </div>`;
    el.backfillPreview.querySelector('[data-backfill="cancel"]').addEventListener('click', hideBackfillPreview);
    el.backfillPreview.querySelector('[data-backfill="apply"]').addEventListener('click', () => applyBackfill(bookId, book.name));
  }

  function hideBackfillPreview() {
    el.backfillPreview.classList.add('hidden');
    el.backfillPreview.innerHTML = '';
  }

  function applyBackfill(bookId, bookName) {
    // 按下確認的當下重新計算一次，避免預覽後資料又有變動
    const { changes } = PaymentBackfill.plan(DB.getTransactionsByBook(bookId));
    if (changes.length === 0) {
      hideBackfillPreview();
      return;
    }
    // 套用前備份：整份資料＋這次要改的清單，存在這台裝置裡，可用「復原」改回去
    try {
      localStorage.setItem(BACKFILL_BACKUP_KEY, JSON.stringify({ at: Date.now(), bookId, changes, fullBackup: DB.exportAll() }));
    } catch (e) {
      alert('備份失敗（裝置儲存空間可能不足），為了安全沒有套用。請先用「匯出全部資料（JSON 備份）」存一份再試。');
      return;
    }
    PaymentBackfill.RULES.forEach(r => DB.addPaymentMethod(r.paymentMethod, r.icon));
    const count = DB.mutateTransactions(txs => PaymentBackfill.applyFill(txs, changes));
    hideBackfillPreview();
    renderAll();
    alert(`補填完成：帳本「${bookName}」共 ${count} 筆支出已補上付款方式。\n已在這台裝置備份，需要的話可以按「復原上一次補填」。`);
  }

  function undoBackfill() {
    const backup = readBackfillBackup();
    if (!backup) return;
    if (!confirm(`要把上一次補填的 ${backup.changes.length} 筆付款方式改回空白嗎？\n（之後你自己手動改過付款方式的帳不會被動到）`)) return;
    const count = DB.mutateTransactions(txs => PaymentBackfill.applyUndo(txs, backup.changes));
    localStorage.removeItem(BACKFILL_BACKUP_KEY);
    renderAll();
    alert(`已復原：${count} 筆支出的付款方式改回空白`);
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function todayStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  function exportJson() {
    const data = DB.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob(`生活記帳備份-${todayStamp()}.json`, blob);
  }

  function formatDateOnly(timestamp) {
    const d = new Date(timestamp);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // 粗略估計字串顯示寬度（中日韓字元算 2 個半形寬），用來讓每欄自動貼合內容
  function textWidth(str) {
    let len = 0;
    for (const ch of String(str == null ? '' : str)) {
      len += /[　-鿿＀-￯]/.test(ch) ? 2 : 1;
    }
    return len;
  }

  function sheetFromRows(rows) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const widths = [];
    rows.forEach(row => {
      row.forEach((cell, i) => {
        widths[i] = Math.max(widths[i] || 0, textWidth(cell));
      });
    });
    ws['!cols'] = widths.map(w => ({ wch: Math.min(Math.max(w + 2, 6), 40) }));
    return ws;
  }

  const MONTH_NAMES = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];

  // 一段期間的報表：收支總計、各類別統計、付款方式統計、收入／支出明細，全部疊在同一組列裡
  function buildPeriodRows(transactions, categories, paymentMethods) {
    const incomeTx = transactions.filter(t => t.type === 'income');
    const expenseTx = transactions.filter(t => t.type !== 'income');
    const income = incomeTx.reduce((s, t) => s + t.amount, 0);
    const expense = expenseTx.reduce((s, t) => s + t.amount, 0);

    const incomeRows = [['日期', '金額', '類別', '備註']];
    incomeTx.forEach(t => {
      incomeRows.push([formatDateOnly(t.timestamp), t.amount, `${DB.getCategoryIcon(t.category)} ${t.category}`, t.note || t.rawText || '']);
    });

    const expenseRows = [['日期', '金額', '類別', '備註', '付款方式']];
    expenseTx.forEach(t => {
      const paymentLabel = t.paymentMethod ? `${DB.getPaymentMethodIcon(t.paymentMethod)} ${t.paymentMethod}` : '';
      expenseRows.push([formatDateOnly(t.timestamp), t.amount, `${DB.getCategoryIcon(t.category)} ${t.category}`, t.note || t.rawText || '', paymentLabel]);
    });

    const summaryRows = [
      ['類別', '合計'],
      ['💰 收入', income],
      ['💸 支出', expense],
      ['總計', income - expense]
    ];

    const incomeStatRows = [['類別', '合計']];
    Stats.categoryBreakdown(transactions, 'income', categories).forEach(r => {
      incomeStatRows.push([`${r.icon} ${r.label}`, r.value]);
    });
    incomeStatRows.push(['收入總計', income]);

    const expenseStatRows = [['類別', '合計']];
    Stats.categoryBreakdown(transactions, 'expense', categories).forEach(r => {
      expenseStatRows.push([`${r.icon} ${r.label}`, r.value]);
    });
    expenseStatRows.push(['支出總計', expense]);

    const paymentStatRows = [['付款方式', '合計']];
    Stats.paymentBreakdown(transactions, paymentMethods).forEach(r => {
      paymentStatRows.push([`${r.icon} ${r.label}`, r.value]);
    });

    // 全部表格依序疊在同一個工作表裡，每個表格前面加一列標題、後面留一列空白隔開
    const rows = [];
    const addSection = (title, sectionRows) => {
      rows.push([title]);
      sectionRows.forEach(r => rows.push(r));
      rows.push([]);
    };
    addSection('收支總計', summaryRows);
    addSection('收入統計', incomeStatRows);
    addSection('支出統計', expenseStatRows);
    addSection('付款方式統計', paymentStatRows);
    addSection('收入明細', incomeRows);
    addSection('支出明細', expenseRows);
    return rows;
  }

  // 年度總表：每一年一個區塊，列出「類別 × 一月～十二月」的收入／支出統計與每月收支總計
  function buildYearlyRows(transactions, categories) {
    const years = [...new Set(transactions.map(t => new Date(t.timestamp).getFullYear()))].sort((a, b) => a - b);
    const header = ['類別', ...MONTH_NAMES, '合計'];
    const sum = (list) => list.reduce((s, v) => s + v, 0);
    const rows = [];
    years.forEach((year, i) => {
      const yearTx = Stats.filterByPeriod(transactions, { type: 'year', year });
      const monthlyTotals = (isIncome) => {
        const totals = new Array(12).fill(0);
        yearTx.filter(t => (t.type === 'income') === isIncome).forEach(t => { totals[new Date(t.timestamp).getMonth()] += t.amount; });
        return totals;
      };
      const incomeByMonth = monthlyTotals(true);
      const expenseByMonth = monthlyTotals(false);
      const netByMonth = incomeByMonth.map((v, m) => v - expenseByMonth[m]);
      const categoryTable = (type, totalLabel, totals) => [
        header,
        ...Stats.categoryByMonth(yearTx, type, categories).map(r => [`${r.icon} ${r.label}`, ...r.months, r.total]),
        [totalLabel, ...totals, sum(totals)]
      ];
      const addSection = (title, sectionRows) => {
        rows.push([title]);
        sectionRows.forEach(r => rows.push(r));
        rows.push([]);
      };
      rows.push([`${year}年`]);
      rows.push([]);
      addSection('收支總計', [
        header,
        ['收入總計', ...incomeByMonth, sum(incomeByMonth)],
        ['支出總計', ...expenseByMonth, sum(expenseByMonth)],
        ['總計', ...netByMonth, sum(netByMonth)]
      ]);
      addSection('收入統計', categoryTable('income', '收入總計', incomeByMonth));
      addSection('支出統計', categoryTable('expense', '支出總計', expenseByMonth));
      if (i < years.length - 1) rows.push([]);
    });
    return rows;
  }

  // period: { type: 'month'|'year', year, month } 指定只匯出該月／該年；不傳則匯出全部歷史紀錄
  function exportExcel(period) {
    if (typeof XLSX === 'undefined') {
      alert('匯出功能需要先連上網路載入一次所需元件，請確認網路連線後再試一次');
      return;
    }
    const bookId = DB.getCurrentBookId();
    if (!bookId) {
      alert('請先建立並選擇一個帳本');
      return;
    }
    const book = DB.getBooks().find(b => b.id === bookId);
    const bookName = book ? book.name : '帳本';
    const allTransactions = DB.getTransactionsByBook(bookId).sort((a, b) => a.timestamp - b.timestamp);
    const transactions = Stats.filterByPeriod(allTransactions, period);
    if (period && transactions.length === 0) {
      alert('這個期間沒有任何收支紀錄，無法匯出');
      return;
    }
    const categories = DB.getCategories();
    const paymentMethods = DB.getPaymentMethods();
    const wb = XLSX.utils.book_new();

    if (period) {
      // 單月／單年：全部表格疊在同一個工作表
      XLSX.utils.book_append_sheet(wb, sheetFromRows(buildPeriodRows(transactions, categories, paymentMethods)), '收支統計');
    } else {
      if (transactions.length === 0) {
        alert('目前沒有任何收支紀錄，無法匯出');
        return;
      }
      // 全部：第一頁是年度總表，之後每個「有紀錄的月份」各一個分頁（依時間由早到晚）
      XLSX.utils.book_append_sheet(wb, sheetFromRows(buildYearlyRows(transactions, categories)), '年度總表');
      const byMonth = new Map();
      transactions.forEach(t => {
        const d = new Date(t.timestamp);
        const key = d.getFullYear() * 100 + d.getMonth();
        if (!byMonth.has(key)) byMonth.set(key, { year: d.getFullYear(), month: d.getMonth(), list: [] });
        byMonth.get(key).list.push(t);
      });
      [...byMonth.keys()].sort((a, b) => a - b).forEach(key => {
        const { year, month, list } = byMonth.get(key);
        XLSX.utils.book_append_sheet(wb, sheetFromRows(buildPeriodRows(list, categories, paymentMethods)), `${year}年${month + 1}月`);
      });
    }
    XLSX.writeFile(wb, `${bookName}-${periodLabelFor(period)}收支統計-${todayStamp()}.xlsx`);
  }

  function handleImportFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      importExcelFile(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const result = DB.importAll(data);
        alert(`匯入完成：新增 ${result.addedBooks} 個帳本、${result.addedTx} 筆收支紀錄`);
        renderAll();
      } catch (err) {
        alert('匯入失敗：檔案格式不正確');
      }
      el.importFileInput.value = '';
    };
    reader.readAsText(file);
  }

  // 匯入 App 匯出的收支統計報表 Excel：Excel 裡沒有帳本資訊，所以匯入到「目前選的帳本」；
  // 只新增帳本裡還沒有的紀錄（日期、金額、類別、備註、付款方式都一樣就視為同一筆）
  function importExcelFile(file) {
    const done = () => { el.importFileInput.value = ''; };
    if (typeof XLSX === 'undefined') {
      alert('匯入 Excel 需要先連上網路載入一次所需元件，請確認網路連線後再試一次');
      return done();
    }
    const bookId = DB.getCurrentBookId();
    const book = DB.getBooks().find(b => b.id === bookId);
    if (!book) {
      alert('請先建立並選擇一個帳本');
      return done();
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const wb = XLSX.read(new Uint8Array(reader.result), { type: 'array' });
        const sheets = wb.SheetNames.map(name => ({
          name,
          rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '', blankrows: true })
        }));
        const categories = DB.getCategories();
        const paymentMethods = DB.getPaymentMethods();
        const { items, skipped } = ExcelImport.parseSheets(sheets, categories.map(c => c.name), paymentMethods.map(p => p.name));
        if (items.length === 0) {
          alert('這個 Excel 裡找不到「收入明細」或「支出明細」，請選擇本 App 匯出的收支統計報表');
          return done();
        }
        const { fresh, duplicates } = ExcelImport.filterNew(items, DB.getTransactionsByBook(bookId));
        if (fresh.length === 0) {
          alert(`沒有需要新增的紀錄：Excel 裡的 ${items.length} 筆，帳本「${book.name}」都已經有了`);
          return done();
        }
        if (!confirm(`要把 ${fresh.length} 筆新的收支紀錄匯入到目前的帳本「${book.name}」嗎？\n（另有 ${duplicates} 筆帳本裡已經有，會略過）`)) {
          return done();
        }
        const stamp = Date.now().toString(36);
        const data = {
          transactions: fresh.map((item, i) => ({
            id: `xlsx-${stamp}-${i}-${Math.random().toString(36).slice(2, 8)}`,
            bookId, type: item.type, amount: item.amount, category: item.category,
            note: item.note, rawText: '', timestamp: ExcelImport.dateToTimestamp(item.date),
            paymentMethod: item.paymentMethod
          })),
          // 帳本裡沒有的類別／付款方式一併加進去（名稱已存在的會自動略過）
          categories: fresh.map(item => ({ type: item.type, name: item.category, icon: item.categoryIcon || undefined })),
          paymentMethods: fresh.filter(item => item.paymentMethod).map(item => ({ name: item.paymentMethod, icon: item.paymentIcon || undefined }))
        };
        const result = DB.importAll(data);
        const skippedText = skipped ? `；另有 ${skipped} 列日期或金額看不懂，已略過` : '';
        alert(`匯入完成：新增 ${result.addedTx} 筆收支紀錄到帳本「${book.name}」，略過 ${duplicates} 筆重複${skippedText}`);
        renderAll();
      } catch (err) {
        alert('匯入失敗：無法讀取這個 Excel 檔');
      }
      done();
    };
    reader.readAsArrayBuffer(file);
  }

  function renderBooks() {
    const books = DB.getBooks();
    el.bookList.innerHTML = '';
    if (books.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-state';
      li.textContent = '尚未建立任何帳本，請在下方新增';
      el.bookList.appendChild(li);
      return;
    }
    const currentId = DB.getCurrentBookId();
    books.forEach(book => {
      const li = document.createElement('li');
      li.className = 'trip-item' + (book.id === currentId ? ' active' : '');
      li.innerHTML = `
        <div class="trip-info">
          <div class="trip-name">${escapeHtml(book.name)}${book.id === currentId ? '（目前）' : ''}</div>
          <div class="trip-meta">幣別：${escapeHtml(book.currency)}</div>
        </div>
        <div class="trip-actions">
          <button class="btn-select">選用</button>
          <button class="btn-delete">刪除</button>
        </div>
      `;
      li.querySelector('.btn-select').addEventListener('click', () => {
        DB.setCurrentBookId(book.id);
        renderAll();
      });
      li.querySelector('.btn-delete').addEventListener('click', () => {
        if (confirm(`確定刪除帳本「${book.name}」？其收支紀錄也會一併刪除`)) {
          DB.deleteBook(book.id);
          renderAll();
        }
      });
      el.bookList.appendChild(li);
    });
  }

  function renderBudgetForm() {
    const bookId = DB.getCurrentBookId();
    if (!bookId) {
      el.budgetForm.innerHTML = '<p class="chart-empty-text">請先建立帳本</p>';
      return;
    }
    const budgets = DB.getBudgets(bookId);
    const budgetMap = {};
    budgets.forEach(b => { budgetMap[b.category] = b.amount; });
    el.budgetForm.innerHTML = '';
    DB.getCategories('expense').filter(cat => cat.name !== '其他').forEach(cat => {
      const row = document.createElement('label');
      row.className = 'field budget-input-row';
      row.innerHTML = `<span>${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</span><input type="number" min="0" step="1" placeholder="未設定" value="${budgetMap[cat.name] != null ? Number(budgetMap[cat.name]) : ''}">`;
      const input = row.querySelector('input');
      input.addEventListener('change', () => {
        const val = parseFloat(input.value);
        DB.setBudget(bookId, cat.name, isNaN(val) || val <= 0 ? null : val);
      });
      el.budgetForm.appendChild(row);
    });
  }

  // ---------- 類別／付款方式管理 ----------
  function bindCategoryManageTab() {
    bindTypeToggle(el.categoryManageTypeToggle, (type) => {
      state.categoryManageType = type;
      renderCategoryManageList();
    });

    el.newCategoryBtn.addEventListener('click', () => {
      const name = el.newCategoryName.value.trim();
      if (!name) {
        alert('請輸入類別名稱');
        return;
      }
      DB.addCategory(state.categoryManageType, name, el.newCategoryIcon.value.trim());
      el.newCategoryIcon.value = '';
      el.newCategoryName.value = '';
      renderCategoryManageList();
      renderBudgetForm();
    });

    el.newPaymentBtn.addEventListener('click', () => {
      const name = el.newPaymentName.value.trim();
      if (!name) {
        alert('請輸入付款方式名稱');
        return;
      }
      DB.addPaymentMethod(name, el.newPaymentIcon.value.trim());
      el.newPaymentIcon.value = '';
      el.newPaymentName.value = '';
      renderPaymentManageList();
    });
  }

  function renderCategoryManageList() {
    setActiveTypeBtn(el.categoryManageTypeToggle, state.categoryManageType);
    const categories = DB.getCategories(state.categoryManageType);
    el.categoryManageList.innerHTML = '';
    categories.forEach(cat => {
      const li = document.createElement('li');
      li.className = 'manage-item';
      li.innerHTML = `
        <span class="manage-item-label">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</span>
        <button class="manage-item-edit" aria-label="編輯">✎</button>
        <button class="manage-item-delete" aria-label="刪除">✕</button>
      `;
      li.querySelector('.manage-item-edit').addEventListener('click', () => {
        const icon = prompt('輸入類別圖示（可留空表示不變）', cat.icon);
        if (icon === null) return;
        const name = prompt('輸入類別名稱', cat.name);
        if (name === null) return;
        const trimmedName = name.trim();
        if (!trimmedName) {
          alert('名稱不能是空白');
          return;
        }
        if (!DB.updateCategory(cat.id, { name: trimmedName, icon: icon.trim() || cat.icon })) {
          alert('已有同名類別，請使用其他名稱');
          return;
        }
        renderCategoryManageList();
        renderBudgetForm();
      });
      li.querySelector('.manage-item-delete').addEventListener('click', () => {
        if (confirm(`確定刪除類別「${cat.name}」？（已記錄的舊紀錄不會被刪除，只是這個類別不會再出現在選單）`)) {
          DB.deleteCategory(cat.id);
          renderCategoryManageList();
          renderBudgetForm();
        }
      });
      el.categoryManageList.appendChild(li);
    });
  }

  // 內建類別／付款方式都不再受保護，可以直接刪除或改名
  function renderPaymentManageList() {
    const methods = DB.getPaymentMethods();
    el.paymentManageList.innerHTML = '';
    methods.forEach(pm => {
      const li = document.createElement('li');
      li.className = 'manage-item';
      li.innerHTML = `
        <span class="manage-item-label">${escapeHtml(pm.icon)} ${escapeHtml(pm.name)}</span>
        <button class="manage-item-edit" aria-label="編輯">✎</button>
        <button class="manage-item-delete" aria-label="刪除">✕</button>
      `;
      li.querySelector('.manage-item-edit').addEventListener('click', () => {
        const icon = prompt('輸入付款方式圖示（可留空表示不變）', pm.icon);
        if (icon === null) return;
        const name = prompt('輸入付款方式名稱', pm.name);
        if (name === null) return;
        const trimmedName = name.trim();
        if (!trimmedName) {
          alert('名稱不能是空白');
          return;
        }
        if (!DB.updatePaymentMethod(pm.id, { name: trimmedName, icon: icon.trim() || pm.icon })) {
          alert('已有同名付款方式，請使用其他名稱');
          return;
        }
        renderPaymentManageList();
      });
      li.querySelector('.manage-item-delete').addEventListener('click', () => {
        if (confirm(`確定刪除付款方式「${pm.name}」？`)) {
          DB.deletePaymentMethod(pm.id);
          renderPaymentManageList();
        }
      });
      el.paymentManageList.appendChild(li);
    });
  }

  function renderAll() {
    renderRecordTab();
    renderHistory();
    renderStats();
    renderBooks();
    renderBudgetForm();
    renderRecurringList();
    renderCategoryManageList();
    renderPaymentManageList();
    renderBackfillUndo();
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(err => {
          console.warn('Service worker 註冊失敗', err);
        });
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
