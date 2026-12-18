/**
 * Asterism Studio — Interactive Prompt Tag Chips Editor.
 * Features:
 * - Bilingual English + Chinese gloss chips with ±0.1 weights & one-click delete
 * - Visible emerald insertion caret (`insertIndex`) placed by clicking chip left/right halves or tray gaps
 * - Pointer-Event drag-and-drop with floating ghost, real placeholder slot,
 *   FLIP smooth displacement (automatic sibling avoidance), and proportional 60fps edge auto-scroll
 * - Vertical drag-to-resize tray height (persisted in localStorage)
 * - Double-click inline tag editing
 */

import { lookupTagTranslations } from './api.js';

const MIN_WEIGHT = 0.1;
const MAX_WEIGHT = 2.5;
const WEIGHT_STEP = 0.1;
const DRAG_THRESHOLD_PX = 5;
const AUTO_SCROLL_ZONE_PX = 46;
const FLIP_SWAP_COOLDOWN_MS = 95;

// Shared translation cache across positive & negative chip trays
const translationCache = new Map();
const pendingLookupKeys = new Set();
let lookupTimer = null;
let lookupAbort = null;
const refreshListeners = new Set();

function normalizeLookupKey(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function lookupCachedTranslation(tag) {
  const key = normalizeLookupKey(tag);
  return key ? translationCache.get(key) || '' : '';
}

export function seedTranslationsFromSixGod(categoriesPayload) {
  for (const cat of categoriesPayload?.categories || []) {
    for (const sub of cat.subcategories || []) {
      for (const item of sub.items || []) {
        const key = normalizeLookupKey(item.tag);
        if (key && item.label && !translationCache.has(key)) {
          translationCache.set(key, item.label);
        }
      }
    }
  }
  notifyTranslationRefresh();
}

function notifyTranslationRefresh() {
  for (const fn of refreshListeners) {
    try {
      fn();
    } catch {
      // Ignore listener errors.
    }
  }
}

function scheduleLookup(keys) {
  let added = false;
  for (const k of keys) {
    if (!k || k.length > 80 || translationCache.has(k) || pendingLookupKeys.has(k)) {
      continue;
    }
    if (/[\u4e00-\u9fff]/.test(k) || k.split(' ').length > 6) {
      translationCache.set(k, '');
      continue;
    }
    pendingLookupKeys.add(k);
    added = true;
  }

  if (!added) return;
  clearTimeout(lookupTimer);
  lookupTimer = setTimeout(async () => {
    const batch = Array.from(pendingLookupKeys).slice(0, 200);
    batch.forEach((k) => pendingLookupKeys.delete(k));
    if (!batch.length) return;

    if (lookupAbort) {
      lookupAbort.abort();
    }
    lookupAbort = new AbortController();

    try {
      const res = await lookupTagTranslations(batch, lookupAbort.signal);
      const map = res?.translations || {};
      let updated = false;
      for (const key of batch) {
        const zh = typeof map[key] === 'string' ? map[key] : '';
        translationCache.set(key, zh);
        if (zh) updated = true;
      }
      if (updated) {
        notifyTranslationRefresh();
      }
    } catch {
      // Quietly ignore transient lookup errors.
    }
  }, 140);
}

/**
 * Parse a single raw token into `{ inner, weight, raw }`.
 */
export function parseSingleToken(rawToken) {
  const trimmed = String(rawToken || '').trim();
  if (!trimmed) {
    return { inner: '', weight: 1.0, raw: '' };
  }

  const explicitMatch = trimmed.match(/^\((.+):([+-]?\d+(?:\.\d+)?)\)$/);
  if (explicitMatch) {
    const w = parseFloat(explicitMatch[2]);
    return {
      inner: explicitMatch[1].trim(),
      weight: Number.isFinite(w) ? Math.round(w * 100) / 100 : 1.0,
      raw: trimmed,
    };
  }

  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    let count = 0;
    let s = trimmed;
    while (s.startsWith('(') && s.endsWith(')') && s.length > 2) {
      let depth = 0;
      let wrapsWhole = true;
      for (let i = 0; i < s.length - 1; i += 1) {
        if (s[i] === '(') depth += 1;
        else if (s[i] === ')') depth -= 1;
        if (depth === 0) {
          wrapsWhole = false;
          break;
        }
      }
      if (!wrapsWhole) break;
      s = s.slice(1, -1).trim();
      count += 1;
    }
    if (count > 0 && s) {
      const w = Math.round(Math.pow(1.1, count) * 100) / 100;
      return { inner: s, weight: w, raw: trimmed };
    }
  }

  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    let count = 0;
    let s = trimmed;
    while (s.startsWith('[') && s.endsWith(']') && s.length > 2) {
      s = s.slice(1, -1).trim();
      count += 1;
    }
    if (count > 0 && s) {
      const w = Math.round(Math.pow(0.9, count) * 100) / 100;
      return { inner: s, weight: w, raw: trimmed };
    }
  }

  return { inner: trimmed, weight: 1.0, raw: trimmed };
}

/**
 * Parse full prompt string into ordered tokens with character spans and line-break metadata.
 */
export function parsePromptTokens(text) {
  const str = String(text || '');
  const tokens = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let segStart = 0;
  let pendingNewline = false;

  const pushSegment = (startIdx, endIdx) => {
    const slice = str.slice(startIdx, endIdx);
    const leadWs = slice.match(/^\s*/)?.[0] || '';
    const trailWs = slice.match(/\s*$/)?.[0] || '';
    if (leadWs.includes('\n')) {
      pendingNewline = true;
    }
    const content = slice.trim();
    if (!content) {
      if (trailWs.includes('\n')) pendingNewline = true;
      return;
    }

    const tokenStart = startIdx + leadWs.length;
    const tokenEnd = endIdx - trailWs.length;
    const parsed = parseSingleToken(content);
    tokens.push({
      ...parsed,
      start: tokenStart,
      end: tokenEnd,
      newlineBefore: tokens.length > 0 && pendingNewline,
      modified: false,
    });
    pendingNewline = trailWs.includes('\n');
  };

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (parenDepth === 0 && bracketDepth === 0 && (ch === ',' || ch === '，' || ch === '\n')) {
      pushSegment(segStart, i);
      if (ch === '\n') {
        pendingNewline = true;
      }
      segStart = i + 1;
    }
  }
  pushSegment(segStart, str.length);
  return tokens;
}

export function formatWeightNumber(w) {
  const rounded = Math.round(Number(w) * 100) / 100;
  return Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded);
}

export function formatTokenForOutput(tok) {
  if (!tok.modified && tok.raw) {
    return tok.raw;
  }
  const inner = String(tok.inner || '').trim();
  if (!inner) return '';
  const w = Math.round((Number(tok.weight) || 1.0) * 100) / 100;
  if (Math.abs(w - 1.0) < 0.001) {
    return inner;
  }
  return `(${inner}:${formatWeightNumber(w)})`;
}

export function serializePromptTokens(tokens, preserveTrailingComma = false) {
  const valid = (tokens || []).filter((t) => String(t.inner || '').trim());
  if (!valid.length) return '';

  let out = '';
  for (let i = 0; i < valid.length; i += 1) {
    const piece = formatTokenForOutput(valid[i]);
    if (!piece) continue;
    if (i > 0) {
      out += valid[i].newlineBefore ? ',\n' : ', ';
    }
    out += piece;
  }
  if (preserveTrailingComma && out) {
    out += ', ';
  }
  return out;
}

/**
 * Bind vertical drag-to-resize grip to a chips tray with localStorage persistence.
 */
export function bindTrayResizeHandle(
  trayEl,
  handleEl,
  storageKey,
  { minHeight = 96, maxHeight = 560, defaultHeight = 160 } = {}
) {
  if (!trayEl || !handleEl) return;

  const clampH = (px) =>
    Math.max(minHeight, Math.min(maxHeight, Math.round(Number(px) || defaultHeight)));

  let currentHeight = defaultHeight;
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (Number.isFinite(saved) && saved >= minHeight && saved <= maxHeight) {
      currentHeight = Math.round(saved);
    }
  } catch {
    // Ignore storage errors.
  }

  const applyHeight = (px) => {
    currentHeight = clampH(px);
    trayEl.style.height = `${currentHeight}px`;
  };
  applyHeight(currentHeight);

  let resizing = false;
  let startY = 0;
  let startH = currentHeight;

  const onMove = (e) => {
    if (!resizing) return;
    applyHeight(startH + (e.clientY - startY));
  };

  const onUp = () => {
    if (!resizing) return;
    resizing = false;
    handleEl.classList.remove('is-resizing');
    document.body.classList.remove('is-resizing-tray');
    try {
      localStorage.setItem(storageKey, String(currentHeight));
    } catch {
      // Ignore storage errors.
    }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };

  handleEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizing = true;
    startY = e.clientY;
    startH = trayEl.getBoundingClientRect().height || currentHeight;
    handleEl.classList.add('is-resizing');
    document.body.classList.add('is-resizing-tray');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

/**
 * Create an interactive Prompt Tag Chips controller bound to a container & prompt accessor.
 */
export function createPromptChips({
  containerEl,
  countEl = null,
  variant = 'positive', // 'positive' | 'negative'
  getText,
  onChange,
  onSelectPosition,
  onChipDragStart = null,
  onChipDragMove = null,
  onChipDragEnd = null,
}) {
  let tokens = [];
  let insertIndex = 0;
  let editingIndex = null;
  let dragState = null;
  let suppressNextClick = false;
  let externalDropState = null;

  function clampInsertIndex(idx) {
    return Math.max(0, Math.min(Number.isInteger(idx) ? idx : tokens.length, tokens.length));
  }

  function getCharOffsetForSlot(slotIdx) {
    const idx = clampInsertIndex(slotIdx);
    const fullText = getText() || '';
    if (idx === 0) return 0;
    if (idx < tokens.length && tokens[idx - 1]) {
      return tokens[idx - 1].end;
    }
    return fullText.length;
  }

  function notifySlotPosition() {
    if (!onSelectPosition) return;
    const offset = getCharOffsetForSlot(insertIndex);
    onSelectPosition(offset, offset, insertIndex);
  }

  function placeCaretElement() {
    if (!containerEl || !tokens.length || dragState?.active) return;
    const old = containerEl.querySelector('.chip-insert-caret');
    if (old) old.remove();

    const caret = document.createElement('span');
    caret.className =
      variant === 'negative'
        ? 'chip-insert-caret chip-insert-caret--negative'
        : 'chip-insert-caret';
    caret.setAttribute('aria-hidden', 'true');
    caret.title = '当前标签插入位置（点击胶囊左/右半侧或空白处可移动）';

    const chips = containerEl.querySelectorAll('.prompt-chip');
    const idx = clampInsertIndex(insertIndex);
    if (idx >= chips.length) {
      containerEl.appendChild(caret);
    } else {
      containerEl.insertBefore(caret, chips[idx]);
    }
  }

  function setInsertIndex(idx, { notify = true } = {}) {
    insertIndex = clampInsertIndex(idx);
    placeCaretElement();
    if (notify) {
      notifySlotPosition();
    }
  }

  function commitTokens(nextTokens, nextInsertSlot = null) {
    const currentText = getText() || '';
    const hadTrailingComma = /,\s*$/.test(currentText);
    const nextText = serializePromptTokens(nextTokens, hadTrailingComma);
    const reparsed = parsePromptTokens(nextText);

    insertIndex =
      nextInsertSlot !== null
        ? Math.max(0, Math.min(nextInsertSlot, reparsed.length))
        : reparsed.length;

    let selPos = nextText.length;
    if (insertIndex === 0) {
      selPos = 0;
    } else if (insertIndex < reparsed.length && reparsed[insertIndex - 1]) {
      selPos = reparsed[insertIndex - 1].end;
    }

    onChange(nextText, selPos, selPos, insertIndex);
    syncFromText(nextText, { preserveInsertIndex: true });
  }

  function adjustWeight(index, delta) {
    const tok = tokens[index];
    if (!tok) return;
    let nextW = Math.round((tok.weight + delta) * 100) / 100;
    if ((tok.weight < 1.0 && nextW > 1.0) || (tok.weight > 1.0 && nextW < 1.0)) {
      nextW = 1.0;
    }
    nextW = Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, nextW));
    const nextTokens = tokens.map((t, idx) =>
      idx === index ? { ...t, weight: nextW, modified: true } : t
    );
    commitTokens(nextTokens, index + 1);
  }

  function removeToken(index) {
    if (index < 0 || index >= tokens.length) return;
    const nextTokens = tokens.filter((_, idx) => idx !== index);
    if (nextTokens[0]) {
      nextTokens[0] = { ...nextTokens[0], newlineBefore: false };
    }
    const nextSlot = index < insertIndex ? insertIndex - 1 : Math.min(insertIndex, nextTokens.length);
    commitTokens(nextTokens, nextSlot);
  }

  function reorderTokenToSlot(fromIdx, targetSlot) {
    if (fromIdx < 0 || fromIdx >= tokens.length) return;
    const clampedSlot = Math.max(0, Math.min(targetSlot, tokens.length - 1));
    if (clampedSlot === fromIdx) {
      render();
      return;
    }
    const nextTokens = tokens.map((t) => ({ ...t }));
    const [moved] = nextTokens.splice(fromIdx, 1);
    moved.newlineBefore = false;
    nextTokens.splice(clampedSlot, 0, moved);
    if (nextTokens[0]) {
      nextTokens[0].newlineBefore = false;
    }
    commitTokens(nextTokens, clampedSlot + 1);
  }

  function startInlineEdit(index, chipEl) {
    const tok = tokens[index];
    if (!tok || !chipEl) return;
    editingIndex = index;

    const body = chipEl.querySelector('.prompt-chip-body');
    if (!body) return;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'prompt-chip-edit-input';
    input.value = tok.inner;
    input.setAttribute('aria-label', '编辑标签文本');

    let finished = false;
    const finish = (commit) => {
      if (finished) return;
      finished = true;
      editingIndex = null;
      if (!commit) {
        render();
        return;
      }
      const nextInner = input.value.trim();
      if (!nextInner) {
        removeToken(index);
        return;
      }
      if (nextInner === tok.inner) {
        render();
        return;
      }
      const nextTokens = tokens.map((t, idx) =>
        idx === index ? { ...t, inner: nextInner, modified: true } : t
      );
      commitTokens(nextTokens, index + 1);
    };

    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));

    body.innerHTML = '';
    body.appendChild(input);
    input.focus();
    input.select();
  }

  function render() {
    if (!containerEl) return;
    if (countEl) {
      countEl.textContent = tokens.length ? `${tokens.length} 词` : '0 词';
    }

    const prevScrollTop = containerEl.scrollTop;
    containerEl.innerHTML = '';
    if (!tokens.length) {
      containerEl.classList.add('is-empty');
      const hint = document.createElement('span');
      hint.className = 'prompt-chips-empty';
      hint.textContent =
        variant === 'negative'
          ? '暂无负向标签 · 从右侧预设库右键点击或在下方输入'
          : '暂无标签胶囊 · 从右侧预设库点击添加，或在下方输入后自动生成可拖拽胶囊';
      containerEl.appendChild(hint);
      insertIndex = 0;
      return;
    }

    containerEl.classList.remove('is-empty');
    const frag = document.createDocumentFragment();
    const keysToLookup = [];

    tokens.forEach((tok, idx) => {
      const lookupKey = normalizeLookupKey(tok.inner);
      if (lookupKey && !translationCache.has(lookupKey)) {
        keysToLookup.push(lookupKey);
      }
      const zh = translationCache.get(lookupKey) || '';

      const chip = document.createElement('div');
      chip.className = 'prompt-chip';
      if (variant === 'negative') chip.classList.add('prompt-chip--negative');
      if (tok.weight > 1.001) chip.classList.add('is-boosted');
      else if (tok.weight < 0.999) chip.classList.add('is-reduced');
      chip.dataset.index = String(idx);

      const body = document.createElement('button');
      body.type = 'button';
      body.className = 'prompt-chip-body';
      body.title = zh
        ? `${tok.inner}（${zh}）\n点左侧插在前面 · 点右侧插在后面 · 拖拽排序 · 双击编辑`
        : `${tok.inner}\n点左侧插在前面 · 点右侧插在后面 · 拖拽排序 · 双击编辑`;

      const enSpan = document.createElement('span');
      enSpan.className = 'prompt-chip-en';
      enSpan.textContent = tok.inner;
      body.appendChild(enSpan);

      if (zh && zh.toLowerCase() !== tok.inner.toLowerCase()) {
        const zhSpan = document.createElement('span');
        zhSpan.className = 'prompt-chip-zh';
        zhSpan.textContent = zh;
        body.appendChild(zhSpan);
      }

      if (Math.abs(tok.weight - 1.0) >= 0.001) {
        const badge = document.createElement('span');
        badge.className = 'prompt-chip-weight';
        badge.textContent = formatWeightNumber(tok.weight);
        body.appendChild(badge);
      }

      const actions = document.createElement('span');
      actions.className = 'prompt-chip-actions';

      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'prompt-chip-btn prompt-chip-dec';
      decBtn.title = '权重 -0.1';
      decBtn.setAttribute('aria-label', '权重减 0.1');
      decBtn.textContent = '−';

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'prompt-chip-btn prompt-chip-inc';
      incBtn.title = '权重 +0.1';
      incBtn.setAttribute('aria-label', '权重加 0.1');
      incBtn.textContent = '+';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'prompt-chip-btn prompt-chip-del';
      delBtn.title = '删除标签';
      delBtn.setAttribute('aria-label', '删除标签');
      delBtn.textContent = '×';

      actions.appendChild(decBtn);
      actions.appendChild(incBtn);
      actions.appendChild(delBtn);

      chip.appendChild(body);
      chip.appendChild(actions);
      frag.appendChild(chip);
    });

    containerEl.appendChild(frag);
    insertIndex = clampInsertIndex(insertIndex);
    placeCaretElement();
    containerEl.scrollTop = prevScrollTop;

    if (keysToLookup.length) {
      scheduleLookup(keysToLookup);
    }
  }

  function syncFromText(text, { preserveInsertIndex = false, explicitInsertIndex = null } = {}) {
    const prevLen = tokens.length;
    tokens = parsePromptTokens(text);
    if (Number.isInteger(explicitInsertIndex)) {
      insertIndex = clampInsertIndex(explicitInsertIndex);
    } else if (!preserveInsertIndex) {
      // If caret was at end (or empty), keep following the end smoothly
      if (insertIndex >= prevLen) {
        insertIndex = tokens.length;
      } else {
        insertIndex = clampInsertIndex(insertIndex);
      }
    } else {
      insertIndex = clampInsertIndex(insertIndex);
    }

    if (editingIndex === null && !dragState?.active) {
      render();
    }
  }

  // --------------------------------------------------------------------------
  // Pointer-Event FLIP Displacement Drag & Proportional Edge Auto-Scroll
  // --------------------------------------------------------------------------
  function getVisibleSiblingChips() {
    if (!containerEl) return [];
    return Array.from(containerEl.querySelectorAll('.prompt-chip')).filter(
      (el) => !el.classList.contains('is-drag-source-hidden')
    );
  }

  /**
   * Find which visible sibling chip the placeholder should sit immediately BEFORE
   * (returns null to place at the very end). Handles multi-row flex-wrap cleanly.
   */
  function findInsertBeforeSibling(clientX, clientY) {
    const siblings = getVisibleSiblingChips();
    if (!siblings.length) return null;

    // Group siblings into visual rows by vertical overlap
    const rows = [];
    for (const el of siblings) {
      const rect = el.getBoundingClientRect();
      let row = rows.find((r) => Math.abs(rect.top - r.top) < Math.max(12, r.height * 0.6));
      if (!row) {
        row = { top: rect.top, bottom: rect.bottom, height: rect.height, items: [] };
        rows.push(row);
      } else {
        row.top = Math.min(row.top, rect.top);
        row.bottom = Math.max(row.bottom, rect.bottom);
      }
      row.items.push({ el, rect });
    }

    // Above first row -> very start
    if (clientY < rows[0].top - 8) {
      return rows[0].items[0].el;
    }
    // Below last row -> very end
    const lastRow = rows[rows.length - 1];
    if (clientY > lastRow.bottom + 8) {
      return null;
    }

    // Pick closest row vertically
    let targetRow = rows[0];
    let bestDist = Infinity;
    for (const row of rows) {
      const midY = (row.top + row.bottom) / 2;
      const dist =
        clientY >= row.top && clientY <= row.bottom ? 0 : Math.abs(clientY - midY);
      if (dist < bestDist) {
        bestDist = dist;
        targetRow = row;
      }
    }

    // Within targetRow, find first chip whose midpoint lies to the right of pointer
    for (const entry of targetRow.items) {
      const midX = entry.rect.left + entry.rect.width / 2;
      if (clientX < midX) {
        return entry.el;
      }
    }

    // Past right end of targetRow -> insert before first chip of NEXT row (or null if last row)
    const rowIdx = rows.indexOf(targetRow);
    if (rowIdx >= 0 && rowIdx + 1 < rows.length) {
      return rows[rowIdx + 1].items[0].el;
    }
    return null;
  }

  function movePlaceholderWithFlip(beforeEl) {
    if (!dragState || !dragState.placeholder || !containerEl) return;
    const placeholder = dragState.placeholder;

    // Check if placeholder is already immediately before `beforeEl`
    if (beforeEl === null) {
      const lastRelevant = containerEl.lastElementChild;
      if (lastRelevant === placeholder) return;
    } else if (placeholder.nextElementSibling === beforeEl) {
      return;
    }

    const siblings = getVisibleSiblingChips();
    const targetSlotIdx =
      beforeEl === null ? siblings.length : Math.max(0, siblings.indexOf(beforeEl));

    // Hysteresis guard against rapid ping-pong between two adjacent differently-sized chips
    const now = performance.now();
    if (
      targetSlotIdx === dragState.prevSlotIdx &&
      now - dragState.lastSwapTime < FLIP_SWAP_COOLDOWN_MS
    ) {
      return;
    }
    dragState.prevSlotIdx = dragState.currentSlotIdx;
    dragState.currentSlotIdx = targetSlotIdx;
    dragState.lastSwapTime = now;

    // F (First): snapshot every visible sibling's current viewport rect
    const beforeRects = new Map();
    for (const el of siblings) {
      beforeRects.set(el, el.getBoundingClientRect());
    }

    // Move placeholder in DOM -> all siblings naturally reflow & part ways!
    if (beforeEl === null) {
      containerEl.appendChild(placeholder);
    } else {
      containerEl.insertBefore(placeholder, beforeEl);
    }

    // L / I (Last + Invert): shift moved siblings back to old visual coordinates
    const movedEls = [];
    for (const el of siblings) {
      const oldRect = beforeRects.get(el);
      const newRect = el.getBoundingClientRect();
      const dx = oldRect.left - newRect.left;
      const dy = oldRect.top - newRect.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.transition = 'none';
        el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        movedEls.push(el);
      }
    }

    if (!movedEls.length) return;
    // Force single layout flush before playing smooth slide to new resting position
    void containerEl.offsetHeight;
    for (const el of movedEls) {
      el.style.transition = 'transform 165ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translate3d(0, 0, 0)';
    }
  }

  function updateDragGhostAndSlot(clientX, clientY) {
    if (!dragState || !dragState.active) return;
    dragState.lastX = clientX;
    dragState.lastY = clientY;
    const gx = clientX - dragState.offsetX;
    const gy = clientY - dragState.offsetY;
    dragState.ghost.style.transform = `translate3d(${gx.toFixed(1)}px, ${gy.toFixed(1)}px, 0) scale(1.03)`;

    const beforeEl = findInsertBeforeSibling(clientX, clientY);
    movePlaceholderWithFlip(beforeEl);
  }

  function scrollContainerAtEdge(scrollEl, pointerY) {
    if (!scrollEl) return 0;
    const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
    if (maxScroll <= 1) return 0;

    const rect = scrollEl.getBoundingClientRect();
    let delta = 0;

    if (pointerY < rect.top + AUTO_SCROLL_ZONE_PX && scrollEl.scrollTop > 0) {
      const depth = Math.min(2.4, Math.max(0, (rect.top + AUTO_SCROLL_ZONE_PX - pointerY) / AUTO_SCROLL_ZONE_PX));
      delta = -(2.5 + depth * depth * 6);
    } else if (pointerY > rect.bottom - AUTO_SCROLL_ZONE_PX && scrollEl.scrollTop < maxScroll) {
      const depth = Math.min(2.4, Math.max(0, (pointerY - (rect.bottom - AUTO_SCROLL_ZONE_PX)) / AUTO_SCROLL_ZONE_PX));
      delta = 2.5 + depth * depth * 6;
    }

    if (delta !== 0) {
      const prev = scrollEl.scrollTop;
      scrollEl.scrollTop = Math.max(0, Math.min(maxScroll, prev + delta));
      return scrollEl.scrollTop - prev;
    }
    return 0;
  }

  function runAutoScrollFrame() {
    if (!dragState || !dragState.active) return;

    const movedTray = scrollContainerAtEdge(containerEl, dragState.lastY);
    let movedOuter = 0;
    if (movedTray === 0 && dragState.outerScrollEl) {
      movedOuter = scrollContainerAtEdge(dragState.outerScrollEl, dragState.lastY);
    }

    if (movedTray !== 0 || movedOuter !== 0) {
      const beforeEl = findInsertBeforeSibling(dragState.lastX, dragState.lastY);
      movePlaceholderWithFlip(beforeEl);
    }

    dragState.rafId = requestAnimationFrame(runAutoScrollFrame);
  }

  function beginActiveDrag() {
    if (!dragState || dragState.active) return;
    dragState.active = true;
    suppressNextClick = true;

    const { chipEl, startX, startY } = dragState;
    const rect = chipEl.getBoundingClientRect();
    dragState.offsetX = startX - rect.left;
    dragState.offsetY = startY - rect.top;

    // Remove insertion caret while dragging
    containerEl.querySelector('.chip-insert-caret')?.remove();

    // Floating elevated ghost chip
    const ghost = chipEl.cloneNode(true);
    ghost.classList.add('prompt-chip-ghost');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.left = '0px';
    ghost.style.top = '0px';
    ghost.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0) scale(1.03)`;
    document.body.appendChild(ghost);
    dragState.ghost = ghost;

    // Real dashed placeholder slot of identical size so siblings part cleanly
    const placeholder = document.createElement('div');
    placeholder.className =
      variant === 'negative'
        ? 'prompt-chip-placeholder prompt-chip-placeholder--negative'
        : 'prompt-chip-placeholder';
    placeholder.style.width = `${rect.width}px`;
    placeholder.style.height = `${rect.height}px`;
    dragState.placeholder = placeholder;

    containerEl.insertBefore(placeholder, chipEl);
    chipEl.classList.add('is-drag-source-hidden');
    containerEl.classList.add('is-chip-dragging');
    document.body.classList.add('is-dragging-chip');

    dragState.currentSlotIdx = dragState.fromIdx;
    dragState.prevSlotIdx = -1;
    dragState.lastSwapTime = 0;
    dragState.outerScrollEl = containerEl.closest('.control-scroll');
    dragState.rafId = requestAnimationFrame(runAutoScrollFrame);

    if (onChipDragStart) {
      const tok = tokens[dragState.fromIdx];
      if (tok) {
        onChipDragStart({
          tag: tok.inner,
          label: lookupCachedTranslation(tok.inner) || tok.inner,
          weight: tok.weight,
        });
      }
    }
  }

  function finishDrag(commit) {
    if (!dragState) return;
    const state = dragState;
    dragState = null;

    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerCancel);

    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
    }

    if (!state.active) {
      return;
    }

    // Check if dropped externally (e.g. into right-hand Custom Favorites Library)
    let handledExternally = false;
    if (onChipDragEnd) {
      const tok = tokens[state.fromIdx];
      handledExternally = Boolean(
        onChipDragEnd({
          clientX: state.lastX,
          clientY: state.lastY,
          tag: tok?.inner || '',
          label: tok ? lookupCachedTranslation(tok.inner) || tok.inner : '',
          weight: tok?.weight ?? 1.0,
          committed: commit,
        })
      );
    }

    // Count how many visible chips precede the placeholder -> exact target index!
    let targetSlot = state.fromIdx;
    if (!handledExternally && commit && state.placeholder && state.placeholder.parentElement === containerEl) {
      let countBefore = 0;
      for (const child of containerEl.children) {
        if (child === state.placeholder) break;
        if (
          child.classList.contains('prompt-chip') &&
          !child.classList.contains('is-drag-source-hidden')
        ) {
          countBefore += 1;
        }
      }
      targetSlot = countBefore;
    }

    state.ghost?.remove();
    state.placeholder?.remove();
    state.chipEl?.classList.remove('is-drag-source-hidden');
    containerEl.classList.remove('is-chip-dragging');
    document.body.classList.remove('is-dragging-chip');

    // Clear any FLIP inline styles before re-render
    containerEl.querySelectorAll('.prompt-chip').forEach((el) => {
      el.style.transition = '';
      el.style.transform = '';
    });

    if (commit && !handledExternally) {
      reorderTokenToSlot(state.fromIdx, targetSlot);
    } else {
      render();
    }

    // Release click suppression right after mouseup's synthetic click fires
    setTimeout(() => {
      suppressNextClick = false;
    }, 0);
  }

  function onWindowPointerMove(e) {
    if (!dragState) return;
    if (!dragState.active) {
      const dist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
      if (dist < DRAG_THRESHOLD_PX) return;
      beginActiveDrag();
    }
    e.preventDefault();
    if (onChipDragMove) {
      const overExternal = Boolean(onChipDragMove({ clientX: e.clientX, clientY: e.clientY }));
      if (overExternal) {
        dragState.lastX = e.clientX;
        dragState.lastY = e.clientY;
        const gx = e.clientX - dragState.offsetX;
        const gy = e.clientY - dragState.offsetY;
        dragState.ghost.style.transform = `translate3d(${gx.toFixed(1)}px, ${gy.toFixed(1)}px, 0) scale(1.03)`;
        return;
      }
    }
    updateDragGhostAndSlot(e.clientX, e.clientY);
  }

  // External drag-in preview (from right-hand Tag Library -> this chips tray)
  function clearExternalDrop() {
    if (!externalDropState) return;
    externalDropState.placeholder?.remove();
    externalDropState = null;
    if (containerEl) {
      containerEl.classList.remove('is-external-drop-active');
      containerEl.querySelectorAll('.prompt-chip').forEach((el) => {
        el.style.transition = '';
        el.style.transform = '';
      });
      placeCaretElement();
    }
  }

  function previewExternalDrop(clientX, clientY, widthPx = 112) {
    if (!containerEl) return null;
    const rect = containerEl.getBoundingClientRect();
    const inside =
      rect.width > 0 &&
      rect.height > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;

    if (!inside) {
      clearExternalDrop();
      return null;
    }

    containerEl.classList.add('is-external-drop-active');
    containerEl.querySelector('.chip-insert-caret')?.remove();

    if (!externalDropState) {
      const ph = document.createElement('div');
      ph.className =
        variant === 'negative'
          ? 'prompt-chip-placeholder prompt-chip-placeholder--negative'
          : 'prompt-chip-placeholder';
      ph.style.width = `${Math.max(76, Math.min(180, Math.round(widthPx)))}px`;
      ph.style.height = '26px';
      externalDropState = { placeholder: ph, prevSlot: -1, lastSwap: 0 };
    }

    // Smooth edge auto-scroll when dragging an external library tag near top/bottom
    scrollContainerAtEdge(containerEl, clientY);

    const beforeEl = findInsertBeforeSibling(clientX, clientY);
    const siblings = getVisibleSiblingChips();
    const slotIdx =
      beforeEl === null ? siblings.length : Math.max(0, siblings.indexOf(beforeEl));
    const ph = externalDropState.placeholder;

    const alreadyInPlace =
      beforeEl === null
        ? containerEl.lastElementChild === ph
        : ph.nextElementSibling === beforeEl;

    if (!alreadyInPlace) {
      const beforeRects = new Map();
      for (const el of siblings) {
        beforeRects.set(el, el.getBoundingClientRect());
      }
      const emptyHint = containerEl.querySelector('.prompt-chips-empty');
      if (emptyHint) emptyHint.remove();
      if (beforeEl === null) {
        containerEl.appendChild(ph);
      } else {
        containerEl.insertBefore(ph, beforeEl);
      }
      const movedEls = [];
      for (const el of siblings) {
        const oldR = beforeRects.get(el);
        const newR = el.getBoundingClientRect();
        const dx = oldR.left - newR.left;
        const dy = oldR.top - newR.top;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          el.style.transition = 'none';
          el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
          movedEls.push(el);
        }
      }
      if (movedEls.length) {
        void containerEl.offsetHeight;
        for (const el of movedEls) {
          el.style.transition = 'transform 165ms cubic-bezier(0.22, 1, 0.36, 1)';
          el.style.transform = 'translate3d(0, 0, 0)';
        }
      }
    }

    return slotIdx;
  }

  function onWindowPointerUp() {
    finishDrag(true);
  }

  function onWindowPointerCancel() {
    finishDrag(false);
  }

  // Event delegation on container
  if (containerEl) {
    containerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || editingIndex !== null) return;
      if (e.target.closest('.prompt-chip-btn') || e.target.closest('.prompt-chip-edit-input')) {
        return;
      }
      const chip = e.target.closest('.prompt-chip');
      if (!chip) return;
      const fromIdx = Number(chip.dataset.index);
      if (!Number.isInteger(fromIdx)) return;

      dragState = {
        active: false,
        chipEl: chip,
        fromIdx,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        offsetX: 0,
        offsetY: 0,
        ghost: null,
        placeholder: null,
        rafId: 0,
        outerScrollEl: null,
        currentSlotIdx: fromIdx,
        prevSlotIdx: -1,
        lastSwapTime: 0,
      };
      window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerCancel);
    });

    containerEl.addEventListener('click', (e) => {
      if (suppressNextClick) return;
      const chip = e.target.closest('.prompt-chip');

      if (!chip) {
        // Clicking empty space in the tray positions the emerald insertion caret right where clicked!
        if (!tokens.length || editingIndex !== null) return;
        const beforeEl = findInsertBeforeSibling(e.clientX, e.clientY);
        const siblings = getVisibleSiblingChips();
        const nextSlot =
          beforeEl === null ? tokens.length : Math.max(0, siblings.indexOf(beforeEl));
        setInsertIndex(nextSlot);
        return;
      }

      const idx = Number(chip.dataset.index);
      if (!Number.isInteger(idx)) return;

      if (e.target.closest('.prompt-chip-dec')) {
        e.stopPropagation();
        adjustWeight(idx, -WEIGHT_STEP);
        return;
      }
      if (e.target.closest('.prompt-chip-inc')) {
        e.stopPropagation();
        adjustWeight(idx, WEIGHT_STEP);
        return;
      }
      if (e.target.closest('.prompt-chip-del')) {
        e.stopPropagation();
        removeToken(idx);
        return;
      }
      if (e.target.closest('.prompt-chip-body') && editingIndex === null) {
        // Click left 38% of chip -> insert BEFORE it; click right 62% -> insert AFTER it!
        const rect = chip.getBoundingClientRect();
        const isLeftHalf = e.clientX < rect.left + rect.width * 0.38;
        setInsertIndex(isLeftHalf ? idx : idx + 1);
      }
    });

    containerEl.addEventListener('dblclick', (e) => {
      if (e.target.closest('.prompt-chip-btn')) return;
      const chip = e.target.closest('.prompt-chip');
      if (!chip) return;
      const idx = Number(chip.dataset.index);
      if (!Number.isInteger(idx)) return;
      startInlineEdit(idx, chip);
    });
  }

  const onTranslationsReady = () => {
    if (editingIndex === null && !dragState?.active && tokens.length > 0) {
      render();
    }
  };
  refreshListeners.add(onTranslationsReady);

  return {
    syncFromText,
    render,
    getInsertIndex: () => clampInsertIndex(insertIndex),
    setInsertIndex,
    previewExternalDrop,
    clearExternalDrop,
  };
}
