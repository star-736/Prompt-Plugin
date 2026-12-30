(() => {
  try { window.__futureContextPalette?.destroy?.(); } catch { /* 扩展重载后旧脚本上下文已失效。 */ }

  const SHORTCUT_LABEL = 'Alt+Shift+F';
  const unbind = [];
  let host = null;
  let shadow = null;
  let panel = null;
  let toastHost = null;
  let toastShadow = null;
  let open = false;
  let mode = 'inline';
  let target = null;
  let anchorOffset = 0;
  let savedRange = null;
  let savedInputRange = null;
  let items = [];
  let selected = 0;
  let triggerEnabled = true;
  let queryInput = null;
  let openedAt = 0;
  let dismissTimer = 0;
  let queryGen = 0;
  let templateSession = null;
  let preparingTemplate = false;
  const INLINE_DISMISS_MS = 80;
  let toastTimer: ReturnType<typeof setTimeout>;

  const isField = (el) => el.matches('textarea, input');
  const editableAttr = (el) => {
    if (!el) return false;
    if (el.matches('textarea, input[type="text"], input[type="search"], input:not([type])')) return true;
    if (!el.matches('[contenteditable]')) return false;
    const v = el.getAttribute('contenteditable');
    return v === '' || v === 'true' || v === 'plaintext-only';
  };
  const editableFrom = (el) => {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) el = el?.parentElement;
    while (el) {
      if (editableAttr(el)) return el;
      el = el.parentElement;
    }
    return null;
  };

  async function bg(type, payload = {}, silent = false) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await chrome.runtime.sendMessage({ type, ...payload });
        if (!res?.ok) throw new Error(res?.error || '后台失败');
        return res.result;
      } catch (error) {
        // Submission errors are not retried: the write may already have begun.
        if (['palette-insert', 'palette-template', 'palette-used'].includes(type)) {
          if (!silent) showToast(error.message || '取用失败，请重试。');
          return null;
        }
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 80));
      }
    }
    if (!silent) close();
    return null;
  }

  function ensureHost() {
    if (host?.isConnected) return;
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;top:0;left:0;width:0;height:0;';
    (document.body || document.documentElement).appendChild(host);
    shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `.fc-palette{pointer-events:auto;background:#fff;border:1px solid #e4e4e7;border-radius:12px;box-shadow:0 12px 30px rgba(9,9,11,.1),0 2px 6px rgba(9,9,11,.05);font-family:Inter,"Microsoft YaHei UI",system-ui,sans-serif;overflow:hidden;position:fixed}.fc-search{width:100%;border:0;border-bottom:1px solid #f1f1f3;box-sizing:border-box;color:#09090b;font-size:13px;outline:0;padding:10px 12px}.fc-list{max-height:320px;overflow:auto;padding:4px}.fc-item{align-items:flex-start;background:transparent;border:0;border-radius:8px;color:#09090b;cursor:pointer;display:grid;gap:2px;padding:8px 10px;text-align:left;width:100%}.fc-item.is-active{background:#f4f4f5;color:#09090b}.fc-type{color:#71717a;font-size:11px}.fc-title{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fc-preview{color:#71717a;font-size:11px;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fc-pin{color:#3f3f46;font-size:10px;font-weight:500;margin-left:6px}.fc-item-wrap{position:relative}.fc-empty{color:#71717a;font-size:12px;line-height:1.5;padding:14px 12px}.fc-empty-hint{color:#a1a1aa;font-size:11px;margin-top:4px}`;
    style.textContent += `.fc-template-form{color:#09090b;display:grid;gap:10px;font-size:13px;padding:12px}.fc-template-toolbar,.fc-template-actions{display:flex;align-items:center;justify-content:space-between;gap:8px}.fc-template-result{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.6;max-height:140px;overflow:auto;margin:0;padding:10px 12px;border:1px solid #e4e4e7;border-radius:10px;background:#fafafa}.fc-slot{background:#f4f4f5;box-shadow:inset 0 0 0 1px #e4e4e7;color:#71717a;border-radius:5px;padding:0 5px}.fc-slot[data-filled=false]{white-space:nowrap}.fc-slot[data-filled=true]{background:transparent;box-shadow:none;color:#09090b;font-weight:500;padding:0}.fc-template-fields{display:grid;gap:8px;max-height:180px;overflow:auto}.fc-template-field{display:grid;gap:4px}.fc-template-head{display:flex;align-items:center;justify-content:space-between;gap:6px}.fc-template-label{color:#71717a;font-size:11.5px;font-weight:500}.fc-template-count{color:#71717a;font-size:11px;opacity:.75}.fc-variable{box-sizing:border-box;width:100%;field-sizing:content;min-height:34px;max-height:110px;padding:6px 10px;border:1px solid #e4e4e7;border-radius:8px;background:#fff;color:#09090b;font:inherit;line-height:1.45;resize:none}.fc-variable:focus{border-color:#09090b;box-shadow:0 0 0 3px #f4f4f5;outline:none}.fc-template-button{border:1px solid #e4e4e7;border-radius:999px;background:#fff;color:#3f3f46;font:inherit;font-size:12px;font-weight:600;padding:5px 11px;cursor:pointer}.fc-template-submit{background:#09090b;border-color:#09090b;color:#fff}.fc-template-button:disabled{opacity:.5;cursor:default}.fc-template-progress{color:#71717a;font-size:11px;font-weight:500}.fc-template-progress[data-complete=true]{color:#059669}.fc-template-hint{color:#71717a;font-size:11px;margin:0}.fc-template-error{color:#e11d48;font-size:12px;margin:0}`;
    shadow.appendChild(style);
    panel = document.createElement('div');
    panel.className = 'fc-palette';
    panel.hidden = true;
    shadow.appendChild(panel);
    panel.addEventListener('mousedown', (e) => e.stopPropagation());
  }

  function ensureToast() {
    if (toastHost?.isConnected) return;
    toastHost = document.createElement('div');
    toastHost.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;bottom:16px;right:16px;';
    (document.body || document.documentElement).appendChild(toastHost);
    toastShadow = toastHost.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = '.fc-toast{background:#09090b;border-radius:999px;color:#fff;font-family:Inter,"Microsoft YaHei UI",system-ui,sans-serif;font-size:12px;font-weight:600;opacity:0;padding:8px 14px;transition:opacity .12s}.fc-toast.show{opacity:1}';
    toastShadow.appendChild(style);
  }

  function showToast(text) {
    ensureToast();
    let el = toastShadow.querySelector('.fc-toast');
    if (!el) { el = document.createElement('div'); el.className = 'fc-toast'; toastShadow.appendChild(el); }
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2000);
  }

  // 与 in-place.js 保持一致：只挡掉以 :// 结尾的 URL 协议，不挡行首 //。
  function shouldTrigger(before) {
    const text = String(before ?? '');
    if (!text.endsWith('//')) return false;
    if (text.endsWith('://')) return false;
    if (text.endsWith('///')) return false;
    return true;
  }

  function slashCompletesTrigger(before) {
    const text = String(before ?? '');
    if (!text.endsWith('/')) return false;
    if (text.endsWith('//')) return false;
    if (text.endsWith(':/')) return false;
    return true;
  }

  function inlineAnchorQuery(before, pos, anchorOffset, caretUnknown = false) {
    if (caretUnknown) return null;
    if (!Number.isFinite(pos) || pos < anchorOffset + 2) return false;
    const text = String(before ?? '');
    if (text.slice(anchorOffset, anchorOffset + 2) !== '//') return false;
    const query = text.slice(anchorOffset + 2, pos);
    if (query.includes('\n')) return false;
    return query;
  }

  function caretRange(el) {
    const sel = document.getSelection();
    if (!sel?.rangeCount || !sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (range.startContainer !== el && !el.contains(range.startContainer)) return null;
    return range;
  }

  function textBeforeCaret(el) {
    if (isField(el)) return el.value.slice(0, el.selectionStart ?? 0);
    const range = caretRange(el);
    if (!range) return '';
    try {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let out = '';
      let node;
      while ((node = walker.nextNode())) {
        const len = node.textContent.length;
        if (range.comparePoint(node, 0) > 0) break;
        if (range.comparePoint(node, len) <= 0) {
          out += node.textContent;
          continue;
        }
        if (node === range.startContainer && node.nodeType === Node.TEXT_NODE) {
          out += node.textContent.slice(0, range.startOffset);
        } else {
          let i = 0;
          while (i < len && range.comparePoint(node, i) < 0) i += 1;
          out += node.textContent.slice(0, i);
        }
        break;
      }
      return out;
    } catch {
      try {
        const pre = document.createRange();
        pre.selectNodeContents(el);
        pre.setEnd(range.startContainer, range.startOffset);
        return pre.toString();
      } catch { return ''; }
    }
  }

  function caretCharOffset(el) {
    if (isField(el)) return el.selectionStart ?? 0;
    return textBeforeCaret(el).length;
  }

  function charOffsetsToRange(el, start, end) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let startNode;
    let startOff = 0;
    let endNode;
    let endOff = 0;
    let node;
    while ((node = walker.nextNode())) {
      const len = node.textContent.length;
      if (!startNode && seen + len >= start) {
        startNode = node;
        startOff = start - seen;
      }
      if (seen + len >= end) {
        endNode = node;
        endOff = end - seen;
        break;
      }
      seen += len;
    }
    if (!startNode) return null;
    const range = document.createRange();
    range.setStart(startNode, Math.max(0, startOff));
    range.setEnd(endNode || startNode, endNode ? Math.max(0, endOff) : Math.max(0, startOff));
    return range;
  }

  function saveSelection(el) {
    if (isField(el)) savedInputRange = { start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 };
    else { const sel = document.getSelection(); savedRange = sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null; }
  }

  function restoreSelection(el, { inputRange, range }) {
    if (isField(el) && inputRange) el.setSelectionRange(inputRange.start, inputRange.end);
    else if (range) { const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
  }

  function selectInlineRange(el, start, end) {
    if (isField(el)) {
      el.setSelectionRange(start, end);
      return;
    }
    const range = charOffsetsToRange(el, start, end);
    if (!range) return;
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function positionPanel() {
    if (!target || !panel) return;
    const rect = target.getBoundingClientRect();
    const width = Math.max(200, Math.min(window.innerWidth - 16, 560, Math.max(360, rect.width)));
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.min(window.innerWidth - width - 8, Math.max(8, rect.left))}px`;
    panel.hidden = false;
    panel.style.visibility = 'hidden';
    const h = panel.offsetHeight || 240;
    let top = rect.top - h - 8;
    if (top < 8) top = rect.bottom + 8;
    top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
    panel.style.maxHeight = `${Math.max(160, window.innerHeight - 16)}px`;
    panel.style.overflowY = 'auto';
    panel.style.top = `${top}px`;
    panel.style.visibility = '';
  }

  function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderItems() {
    if (!items.length) {
      const empty = el('div', 'fc-empty', '没有匹配的资产');
      empty.appendChild(el('div', 'fc-empty-hint', '可在 Cue 面板中新建'));
      return empty;
    }
    const list = el('div', 'fc-list');
    items.forEach((item, i) => {
      const wrap = el('div', 'fc-item-wrap');
      const btn = el('button', `fc-item${i === selected ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.dataset.i = String(i);
      const type = el('span', 'fc-type', item.typeLabel ?? '');
      if (item.pinned) type.appendChild(el('span', 'fc-pin', '置顶'));
      if (item.templateEnabled) type.appendChild(el('span', 'fc-pin', '占位符'));
      btn.append(type, el('span', 'fc-title', item.title ?? ''), el('span', 'fc-preview', item.preview ?? ''));
      btn.addEventListener('mousedown', (e) => {
        if (!e.isTrusted) return;
        e.preventDefault();
        void insert(Number(btn.dataset.i), e);
      });
      wrap.appendChild(btn);
      list.appendChild(wrap);
    });
    return list;
  }

  function renderList() {
    if (!panel) return;
    const body = renderItems();
    if (mode === 'standalone') {
      let search = panel.querySelector('.fc-search');
      if (!search) {
        panel.replaceChildren();
        search = el('input', 'fc-search');
        search.type = 'search';
        search.placeholder = '搜索资产…';
        search.autocomplete = 'off';
        search.addEventListener('input', (e) => { if (e.isTrusted) void runQuery(search.value); });
        panel.appendChild(search);
      }
      queryInput = search;
      panel.querySelectorAll('.fc-list, .fc-empty').forEach((node) => node.remove());
      panel.appendChild(body);
    } else {
      panel.replaceChildren(body);
    }
  }

  async function runQuery(q) {
    const gen = ++queryGen;
    const result = await bg('palette-query', { query: q }, true);
    if (!open || gen !== queryGen) return;
    items = Array.isArray(result) ? result : [];
    selected = 0;
    renderList();
    positionPanel();
  }

  function cancelDismiss() {
    if (!dismissTimer) return;
    clearTimeout(dismissTimer);
    dismissTimer = 0;
  }

  function addOpenListeners() {
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onOutside, true);
    if (mode === 'standalone') document.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('resize', positionPanel);
    window.addEventListener('scroll', positionPanel, true);
  }

  function close() {
    if (!open) return;
    open = false;
    mode = 'inline';
    anchorOffset = 0;
    openedAt = 0;
    queryGen += 1;
    templateSession = null;
    preparingTemplate = false;
    cancelDismiss();
    savedRange = null;
    savedInputRange = null;
    queryInput = null;
    if (panel) { panel.hidden = true; panel.style.visibility = ''; }
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('focusout', onFocusOut, true);
    window.removeEventListener('resize', positionPanel);
    window.removeEventListener('scroll', positionPanel, true);
  }

  async function openInline(el) {
    ensureHost();
    cancelDismiss();
    target = el;
    mode = 'inline';
    open = true;
    openedAt = Date.now();
    selected = 0;
    items = [];
    anchorOffset = Math.max(0, caretCharOffset(el) - 2);
    renderList();
    positionPanel();
    addOpenListeners();
    await runQuery('');
  }

  async function openStandalone(el) {
    ensureHost();
    cancelDismiss();
    target = el;
    mode = 'standalone';
    open = true;
    openedAt = Date.now();
    selected = 0;
    items = [];
    saveSelection(el);
    queryInput = null;
    renderList();
    positionPanel();
    queryInput?.focus();
    addOpenListeners();
    await runQuery('');
  }

  function liveTarget() {
    if (target?.isConnected) return target;
    const el = editableFrom(document.activeElement);
    if (el) target = el;
    return target;
  }

  function readInlineQuery() {
    const el = liveTarget();
    if (!el) return false;
    const caretUnknown = !isField(el) && !caretRange(el);
    return inlineAnchorQuery(textBeforeCaret(el), caretCharOffset(el), anchorOffset, caretUnknown);
  }

  function scheduleInlineCheck() {
    if (!open || mode !== 'inline' || templateSession || preparingTemplate) return;
    const q = readInlineQuery();
    if (q === null) return;
    if (q === false) {
      if (Date.now() - openedAt < INLINE_DISMISS_MS) return;
      scheduleDismiss();
      return;
    }
    cancelDismiss();
    void runQuery(q);
  }

  function scheduleDismiss() {
    if (dismissTimer) return;
    dismissTimer = setTimeout(() => {
      dismissTimer = 0;
      if (!open || mode !== 'inline') return;
      const q = readInlineQuery();
      if (q === false) close();
      else if (q !== null) void runQuery(q);
    }, INLINE_DISMISS_MS);
  }

  function considerOpen(el) {
    if (!triggerEnabled || open || !el) return;
    if (isField(el) && el.selectionStart !== el.selectionEnd) return;
    if (!isField(el) && !caretRange(el)) return;
    const before = textBeforeCaret(el);
    if (shouldTrigger(before)) void openInline(el);
  }

  function interceptCompletingSlash(e, el) {
    if (!el) return false;
    if (open && mode === 'inline') {
      e.stopImmediatePropagation();
      return true;
    }
    if (!open && slashCompletesTrigger(textBeforeCaret(el))) {
      e.stopImmediatePropagation();
      return true;
    }
    return false;
  }

  function onDocInput(e) {
    if (!e.isTrusted || inHost(e)) return;
    const el = editableFrom(e.target) || editableFrom(document.activeElement);
    if (open) {
      if (templateSession) { close(); return; }
      if (mode === 'inline') scheduleInlineCheck();
      return;
    }
    considerOpen(el);
  }

  function onBeforeInput(e) {
    if (!e.isTrusted || !triggerEnabled || inHost(e)) return;
    const el = editableFrom(e.target) || editableFrom(document.activeElement);
    const data = e.data;
    if (typeof data === 'string' && data.includes('/')) interceptCompletingSlash(e, el);
    if (open || typeof data !== 'string' || !data.includes('/')) return;
    if (!el) return;
    queueMicrotask(() => considerOpen(el));
  }

  function onDocKeyDown(e) {
    if (!e.isTrusted || !triggerEnabled || inHost(e)) return;
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    interceptCompletingSlash(e, editableFrom(e.target) || editableFrom(document.activeElement));
  }

  function onKeyUp(e) {
    if (!e.isTrusted || !triggerEnabled || open || inHost(e)) return;
    considerOpen(editableFrom(e.target) || editableFrom(document.activeElement));
  }

  function onSelectionChange() {
    if (!open || mode !== 'inline') return;
    scheduleInlineCheck();
  }

  function inHost(e) { return Boolean(host) && e.composedPath().includes(host); }
  function inTarget(e) { return Boolean(target) && e.composedPath().includes(target); }

  function onOutside(e) {
    if (!open || inHost(e)) return;
    if (!e.isTrusted) return;
    if (inTarget(e) && !templateSession) return;
    if (mode === 'inline' && Date.now() - openedAt < INLINE_DISMISS_MS) return;
    close();
  }

  function onFocusOut(e) {
    if (!open || mode !== 'standalone' || !target || templateSession || preparingTemplate) return;
    if (inHost(e)) return;
    const next = e.relatedTarget;
    if (next && (host === next || host?.contains(next) || (queryInput && (next === queryInput || queryInput.contains(next))))) return;
    queueMicrotask(() => {
      if (!open || mode !== 'standalone') return;
      if (shadow?.activeElement === queryInput) return;
      close();
    });
  }

  function onKey(e) {
    if (!open || !e.isTrusted) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return close(); }
    if (templateSession) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopImmediatePropagation(); void submitTemplate(); }
      else if (e.key === 'Enter' && inHost(e)) e.stopImmediatePropagation();
      return;
    }
    if (preparingTemplate) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); selected = items.length ? (selected + 1) % items.length : 0; renderList(); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); selected = items.length ? (selected - 1 + items.length) % items.length : 0; renderList(); return; }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      if (items.length) { e.preventDefault(); e.stopImmediatePropagation(); void insert(selected, e); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); }
    }
  }

  async function writeText(el, content) {
    if (isField(el)) {
      const before = el.value;
      el.focus();
      if (document.execCommand('insertText', false, content) && el.value !== before) return true;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      const proto = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
      if (proto) proto.call(el, before.slice(0, start) + content + before.slice(end));
      else el.value = before.slice(0, start) + content + before.slice(end);
      const pos = start + content.length;
      el.setSelectionRange(pos, pos);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: content }));
      return el.value !== before;
    }
    const before = el.innerText;
    el.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', content);
    if (el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) && el.innerText !== before) return true;
    if (document.execCommand('insertText', false, content) && el.innerText !== before) return true;
    return el.innerText !== before;
  }

  function insertionSnapshot(item) {
    const el = target;
    return { id: item.id, el, mode, start: anchorOffset, end: caretCharOffset(el), text: isField(el) ? el.value : el.textContent, selection: { inputRange: savedInputRange && { ...savedInputRange }, range: savedRange?.cloneRange() } };
  }

  function insertionStillValid(snapshot, generation) {
    return armed && queryGen === generation && snapshot.el.isConnected && (isField(snapshot.el) ? snapshot.el.value : snapshot.el.textContent) === snapshot.text;
  }

  async function applyInsertion(snapshot, result, generation) {
    if (!result?.content || !insertionStillValid(snapshot, generation)) return;
    const { el } = snapshot;
    el.focus();
    if (snapshot.mode === 'inline') selectInlineRange(el, snapshot.start, snapshot.end ?? snapshot.start);
    else restoreSelection(el, snapshot.selection);
    await new Promise((r) => setTimeout(r, 30));
    if (!insertionStillValid(snapshot, generation) || editableFrom(document.activeElement) !== el) return;
    const ok = await writeText(el, result.content);
    if (!ok) {
      try { await navigator.clipboard.writeText(result.content); showToast('已复制，请粘贴到输入框'); } catch { showToast('写入失败，请手动粘贴'); return; }
    }
    if (!await bg('palette-used', { id: snapshot.id }, true)) showToast('内容已取用，取用次数暂未保存。');
  }

  function renderTemplate(session) {
    queryInput = null;
    const form = el('form', 'fc-template-form');
    const toolbar = el('div', 'fc-template-toolbar');
    const result = el('pre', 'fc-template-result');
    const fieldsWrap = el('div', 'fc-template-fields');
    const fields = [];
    const slots = [];
    const values = Object.create(null);
    session.values = values;
    const error = el('p', 'fc-template-error');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const progress = el('span', 'fc-template-progress');
    const button = (text) => { const node = el('button', 'fc-template-button', text); node.type = 'button'; return node; };
    const counts = new Map();
    session.template.segments.forEach((segment) => {
      if (segment.name === undefined) { result.appendChild(document.createTextNode(segment.text)); return; }
      counts.set(segment.name, (counts.get(segment.name) ?? 0) + 1);
      const slot = el('mark', 'fc-slot', segment.raw);
      slot.dataset.filled = 'false';
      slots.push({ name: segment.name, raw: segment.raw, node: slot });
      result.appendChild(slot);
    });
    const preview = () => {
      slots.forEach((slot) => {
        const value = values[slot.name];
        const filled = Boolean(value?.trim());
        slot.node.textContent = filled ? value : slot.raw;
        slot.node.dataset.filled = String(filled);
      });
      const filledCount = session.template.names.filter((name) => values[name]?.trim()).length;
      progress.textContent = `已填写 ${filledCount}/${session.template.names.length}`;
      progress.dataset.complete = String(session.template.names.length > 0 && filledCount === session.template.names.length);
    };
    session.template.names.forEach((name) => {
      const wrap = el('label', 'fc-template-field');
      const head = el('span', 'fc-template-head');
      head.appendChild(el('span', 'fc-template-label', name));
      const count = counts.get(name) ?? 1;
      if (count > 1) head.appendChild(el('span', 'fc-template-count', `×${count}`));
      wrap.appendChild(head);
      const field = el('textarea', 'fc-variable');
      field.rows = 1;
      field.placeholder = `输入 ${name}`;
      field.setAttribute('aria-label', name);
      fields.push({ name, field });
      field.addEventListener('input', (e) => {
        if (!e.isTrusted || templateSession !== session) return;
        values[name] = field.value;
        if (typeof CSS === 'undefined' || !CSS.supports?.('field-sizing', 'content')) {
          field.style.height = 'auto';
          field.style.height = `${Math.max(34, Math.min(110, field.scrollHeight))}px`;
        }
        error.hidden = true;
        preview();
      });
      wrap.appendChild(field);
      fieldsWrap.appendChild(wrap);
    });
    const actions = el('div', 'fc-template-actions');
    const cancel = button('取消');
    cancel.addEventListener('click', (e) => { if (e.isTrusted) { close(); session.snapshot.el.focus(); } });
    const submit = button('插入结果');
    submit.type = 'submit';
    submit.classList.add('fc-template-submit');
    form.addEventListener('submit', (e) => { e.preventDefault(); if (e.isTrusted) void submitTemplate(); });
    session.validate = () => {
      const missing = session.template.names.find((name) => !values[name]?.trim());
      if (!missing) return true;
      error.textContent = `请填写：${missing}`;
      error.hidden = false;
      fields.find((item) => item.name === missing).field.focus();
      return false;
    };
    session.form = form;
    toolbar.append(el('strong', '', '使用 Prompt'), progress);
    actions.append(cancel, submit);
    form.append(toolbar, result, fieldsWrap, error, el('p', 'fc-template-hint', '本次填写不修改收藏。Ctrl / ⌘ + Enter 插入，Esc 取消。'), actions);
    panel.replaceChildren(form);
    preview();
    positionPanel();
    (fields[0]?.field ?? submit).focus();
  }

  async function submitTemplate() {
    const session = templateSession;
    if (!session || session.busy || !session.validate()) return;
    if (!insertionStillValid(session.snapshot, session.generation)) { close(); showToast('原输入框已变化，请重新取用。'); return; }
    session.busy = true;
    for (const control of session.form.elements) control.disabled = true;
    const result = await bg('palette-insert', { id: session.snapshot.id, values: session.values, templateContent: session.content, deferUsage: true });
    if (!open || templateSession !== session) return;
    if (!result) {
      session.busy = false;
      for (const control of session.form.elements) control.disabled = false;
      return;
    }
    if (!insertionStillValid(session.snapshot, session.generation)) { close(); return; }
    close();
    await applyInsertion(session.snapshot, result, queryGen);
  }

  async function insert(index, event) {
    if (event && !event.isTrusted) return;
    const item = items[index];
    if (!item || !target) return close();
    if (preparingTemplate || templateSession) return;
    const snapshot = insertionSnapshot(item);
    if (item.templateEnabled) {
      preparingTemplate = true;
      const generation = queryGen;
      const result = await bg('palette-template', { id: item.id });
      if (!open || !insertionStillValid(snapshot, generation)) {
        if (open) { preparingTemplate = false; if (queryGen === generation) close(); }
        return;
      }
      preparingTemplate = false;
      if (!result) return;
      templateSession = { ...result, snapshot, generation };
      cancelDismiss();
      renderTemplate(templateSession);
      return;
    }
    close();
    const generation = queryGen;
    const result = await bg('palette-insert', { id: snapshot.id, deferUsage: true });
    await applyInsertion(snapshot, result, generation);
  }

  function bind(targetEl: EventTarget, type: string, handler: EventListener, opts?: boolean | AddEventListenerOptions) {
    targetEl.addEventListener(type, handler, opts);
    unbind.push(() => targetEl.removeEventListener(type, handler, opts));
  }

  let armed = false;

  function destroy() {
    close();
    queryGen += 1;
    unbind.splice(0).forEach((off) => { try { off(); } catch { /* 旧监听可能已失效 */ } });
    host?.remove();
    toastHost?.remove();
    host = null;
    shadow = null;
    panel = null;
    toastHost = null;
    toastShadow = null;
    armed = false;
    if (window.__futureContextPalette?.destroy === destroy) delete window.__futureContextPalette;
  }

  function arm() {
    if (armed) return;
    bind(document, 'input', onDocInput, true);
    bind(document, 'keyup', onKeyUp, true);
    bind(document, 'keydown', onDocKeyDown, true);
    bind(document, 'beforeinput', onBeforeInput, true);
    bind(document, 'compositionend', onDocInput, true);
    bind(document, 'selectionchange', onSelectionChange);
    armed = true;
    window.__futureContextPalette = { destroy, openFromShortcut, getShadow: () => shadow };
  }

  function applySettings(s) {
    if (!s) return;
    if (s.enabled === false) {
      destroy();
      return;
    }
    triggerEnabled = s.triggerEnabled !== false;
    arm();
  }

  function openFromShortcut() {
    if (!armed) return false;
    if (!document.hasFocus()) return false;
    const el = editableFrom(document.activeElement);
    if (!el) {
      showToast(`请先点击一个输入框，再按 ${SHORTCUT_LABEL}`);
      return false;
    }
    void openStandalone(el);
    return true;
  }

  function onMessage(msg) {
    if (msg?.type === 'fc-destroy') { destroy(); return; }
    if (msg?.type === 'fc-settings') { applySettings(msg); return; }
    if (!armed) return;
    if (msg.type === 'fc-ping') return;
    if (msg.type === 'fc-toast') showToast(msg.text);
    if (msg.type === 'fc-open-palette') openFromShortcut();
  }

  if (globalThis.__fcPaletteOnMessage) {
    try { chrome.runtime.onMessage.removeListener(globalThis.__fcPaletteOnMessage); } catch { /* 旧监听可能已失效。 */ }
  }
  globalThis.__fcPaletteOnMessage = onMessage;
  chrome.runtime.onMessage.addListener(onMessage);

  arm();
  void bg('palette-settings', {}, true).then((s) => applySettings(s));
})();
