/**
 * Asterism Studio — Real-time bilingual tag autocomplete & Ctrl+Up/Down weight adjuster.
 */

import { searchTags } from './api.js';
import {
  adjustWeightAtSelection,
  extractTokenAtCursor,
  formatPostCount,
  formatTagForInsert,
} from './state.js';

const SEARCH_DEBOUNCE_MS = 120;
const MAX_RESULTS = 25;

export function createAutocomplete({
  textareas,
  popupEl,
  getMode,
  getUseSpaces,
  onValueChange,
}) {
  let activeTextarea = null;
  let activeToken = null;
  let results = [];
  let selectedIndex = 0;
  let debounceTimer = null;
  let abortController = null;
  let blurTimer = null;
  let suppressedKey = null;

  function isOpen() {
    return !popupEl.classList.contains('is-hidden') && results.length > 0;
  }

  function close() {
    clearTimeout(debounceTimer);
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    results = [];
    selectedIndex = 0;
    activeToken = null;
    popupEl.classList.add('is-hidden');
    popupEl.classList.remove('autocomplete-popup--above');
    popupEl.innerHTML = '';
  }

  function positionPopup(textarea) {
    const wrap = textarea.closest('.prompt-field-wrap');
    if (wrap && popupEl.parentElement !== wrap) {
      wrap.appendChild(popupEl);
    }
    const rect = textarea.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    if (spaceBelow < 240 && spaceAbove > 250) {
      popupEl.classList.add('autocomplete-popup--above');
    } else {
      popupEl.classList.remove('autocomplete-popup--above');
    }
  }

  function render() {
    if (!activeTextarea || !results.length) {
      close();
      return;
    }

    positionPopup(activeTextarea);
    popupEl.innerHTML = '';
    const useSpaces = getUseSpaces();

    const frag = document.createDocumentFragment();
    results.forEach((item, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = index === selectedIndex ? 'ac-item is-selected' : 'ac-item';
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', index === selectedIndex ? 'true' : 'false');
      btn.dataset.index = String(index);
      btn.dataset.tag = item.tag;

      const dot = document.createElement('span');
      dot.className = 'ac-cat-dot';
      dot.dataset.category = String(item.category ?? 0);

      const main = document.createElement('span');
      main.className = 'ac-main';

      const en = document.createElement('span');
      en.className = 'ac-en';
      en.textContent = formatTagForInsert(item.tag, useSpaces);

      const zh = document.createElement('span');
      zh.className = 'ac-zh';
      zh.textContent = item.zh || '';

      main.appendChild(en);
      if (item.zh) main.appendChild(zh);

      const count = document.createElement('span');
      count.className = 'ac-count';
      count.textContent = formatPostCount(item.post_count);

      btn.appendChild(dot);
      btn.appendChild(main);
      if (count.textContent) btn.appendChild(count);

      frag.appendChild(btn);
    });

    popupEl.appendChild(frag);
    popupEl.classList.remove('is-hidden');
  }

  function updateSelection(nextIndex) {
    if (!results.length) return;
    selectedIndex = (nextIndex + results.length) % results.length;
    const items = popupEl.querySelectorAll('.ac-item');
    items.forEach((el, idx) => {
      const active = idx === selectedIndex;
      el.classList.toggle('is-selected', active);
      el.setAttribute('aria-selected', active ? 'true' : 'false');
      if (active) {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function insertItem(item) {
    if (!activeTextarea || !item) return;
    const ta = activeTextarea;
    const token = extractTokenAtCursor(ta.value, ta.selectionStart);
    const useSpaces = getUseSpaces();
    const formatted = formatTagForInsert(item.tag, useSpaces);

    const rawPrefix = ta.value.slice(token.replaceStart, ta.selectionStart);
    const leadingParens = rawPrefix.match(/^\(+/)?.[0] || '';
    const replaceFrom = token.replaceStart + leadingParens.length;
    const tailInToken = ta.value.slice(ta.selectionStart, token.replaceEnd);
    const weightSuffixMatch = tailInToken.match(/(:[+-]?\d*(?:\.\d+)?\)?|\)+)$/);
    const preserveWeightSuffix = weightSuffixMatch
      ? ta.selectionStart + tailInToken.indexOf(weightSuffixMatch[0])
      : token.replaceEnd;
    const replaceTo = preserveWeightSuffix;

    const before = ta.value.slice(0, replaceFrom);
    const after = ta.value.slice(replaceTo);
    const hasTrailingComma = /^\s*(?:,|:|\))/.test(after);
    const suffix = hasTrailingComma ? '' : ', ';

    const nextValue = before + formatted + suffix + after;
    const nextCaret = before.length + formatted.length + (hasTrailingComma ? 0 : 2);

    ta.value = nextValue;
    ta.focus();
    ta.setSelectionRange(nextCaret, nextCaret);
    close();
    onValueChange(ta);
  }

  function shouldTriggerForQuery(query) {
    if (!query || query.length < 1) return false;
    const mode = getMode();
    const spaces = (query.match(/\s+/g) || []).length;
    const hasCjk = /[\u4e00-\u9fff]/.test(query);

    if (mode === 'krea2') {
      if (hasCjk) return query.length <= 24;
      return query.length <= 32 && spaces <= 2;
    }
    return query.length <= 48 && spaces <= 4;
  }

  async function runQuery(textarea, token) {
    if (abortController) {
      abortController.abort();
    }
    abortController = new AbortController();

    try {
      const data = await searchTags(token.query, MAX_RESULTS, abortController.signal);
      if (document.activeElement !== textarea) return;

      const latest = extractTokenAtCursor(textarea.value, textarea.selectionStart);
      if (latest.query !== token.query) return;

      const list = Array.isArray(data?.results) ? data.results : [];
      if (!list.length) {
        close();
        return;
      }

      activeTextarea = textarea;
      activeToken = latest;
      results = list;
      selectedIndex = 0;
      render();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      close();
    }
  }

  function scheduleSearch(textarea) {
    clearTimeout(debounceTimer);
    const token = extractTokenAtCursor(textarea.value, textarea.selectionStart);
    const key = `${textarea.id}:${token.replaceStart}:${token.query}`;

    if (suppressedKey === key || !shouldTriggerForQuery(token.query)) {
      close();
      return;
    }

    activeTextarea = textarea;
    activeToken = token;
    debounceTimer = setTimeout(() => {
      runQuery(textarea, token);
    }, SEARCH_DEBOUNCE_MS);
  }

  popupEl.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const btn = e.target.closest('.ac-item');
    if (!btn) return;
    const idx = Number(btn.dataset.index);
    if (Number.isInteger(idx) && results[idx]) {
      insertItem(results[idx]);
    }
  });

  textareas.forEach((ta) => {
    if (!ta) return;

    ta.addEventListener('input', () => {
      suppressedKey = null;
      scheduleSearch(ta);
    });

    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const delta = e.key === 'ArrowUp' ? 0.05 : -0.05;
        const next = adjustWeightAtSelection(
          ta.value,
          ta.selectionStart,
          ta.selectionEnd,
          delta
        );
        if (next.text !== ta.value) {
          ta.value = next.text;
          ta.setSelectionRange(next.selectionStart, next.selectionEnd);
          onValueChange(ta);
        }
        close();
        return;
      }

      if (!isOpen() || activeTextarea !== ta) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        updateSelection(selectedIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        updateSelection(selectedIndex - 1);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertItem(results[selectedIndex]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (activeToken) {
          suppressedKey = `${ta.id}:${activeToken.replaceStart}:${activeToken.query}`;
        }
        close();
      }
    });

    ta.addEventListener('focus', () => {
      clearTimeout(blurTimer);
    });

    ta.addEventListener('blur', () => {
      blurTimer = setTimeout(() => {
        close();
      }, 120);
    });
  });

  return {
    close,
  };
}
