/**
 * Asterism Studio — Permanently Docked Right-Column Tag Library.
 * Features:
 * - ★ 常用库 (Custom Favorites Library) with custom categories, custom category/chip sorting,
 *   manual add, delete, and drag-back from Prompt Tag Chips (auto-switch + auto-return)
 * - SixGod 13 curated categories + 140k Danbooru + TagComplete-CN dictionary
 * - Fuzzy CJK char-bag & Pinyin (full/initials) search across Custom + SixGod + Danbooru
 * - Pointer-Event drag directly from any library chip into Positive/Negative Prompt Box
 */

import { fetchCustomTags, fetchTagCategories, saveCustomTags, searchTags } from './api.js';
import {
  applyWeightedTagAtCursor,
  formatPostCount,
  formatTagForInsert,
  promptHasTag,
} from './state.js';

const MIN_WEIGHT = 0.5;
const MAX_WEIGHT = 2.0;
const WEIGHT_STEP = 0.1;
const ALL_SUBCATEGORIES = '__all__';
const CUSTOM_CATEGORY_ID = '__custom__';
const DANBOORU_SEARCH_DEBOUNCE_MS = 140;
const DANBOORU_SEARCH_LIMIT = 60;
const DRAG_THRESHOLD_PX = 6;

function normalizeForMatch(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .trim();
}

function isSubsequence(needle, haystack) {
  if (!needle) return true;
  if (!haystack || needle.length > haystack.length) return false;
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j += 1) {
    if (haystack[j] === needle[i]) i += 1;
  }
  return i === needle.length;
}

function matchesItemFuzzy(item, qRaw) {
  const q = normalizeForMatch(qRaw);
  if (!q) return true;
  const qCompact = q.replace(/\s+/g, '');
  const label = normalizeForMatch(item.label);
  const tag = normalizeForMatch(item.tag);
  const py = String(item.py || '').toLowerCase();
  const pyInit = String(item.py_init || '').toLowerCase();

  // Direct substring match (CN / EN / full Pinyin / Pinyin initials)
  if (label.includes(q) || tag.includes(q)) return true;
  if (qCompact.length >= 2 && /^[a-z]+$/.test(qCompact)) {
    if ((py && py.includes(qCompact)) || (pyInit && pyInit.includes(qCompact))) {
      return true;
    }
  }

  // Order-independent CJK character-bag fuzzy match (e.g., "短发银" -> "银色短发")
  const cjk = Array.from(q).filter((ch) => ch >= '\u4e00' && ch <= '\u9fff');
  if (cjk.length >= 2 && cjk.every((ch) => label.includes(ch))) {
    return true;
  }

  // Space-separated multi-term match
  const terms = q.split(/\s+/).filter(Boolean);
  if (terms.length >= 2) {
    const combined = `${label} ${tag} ${py} ${pyInit}`;
    if (terms.every((t) => combined.includes(t))) return true;
  }

  // Subsequence match on pinyin or compact English (len >= 3)
  if (qCompact.length >= 3 && /^[a-z]+$/.test(qCompact)) {
    if (py && isSubsequence(qCompact, py)) return true;
    if (isSubsequence(qCompact, tag.replace(/\s+/g, ''))) return true;
  }

  return false;
}

function roundWeight(val) {
  const clamped = Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, Number(val) || 1.0));
  return Math.round(clamped * 10) / 10;
}

export function createTagDrawer({
  store,
  els,
  getPositiveSelection,
  getNegativeSelection,
  getPositiveInsertIndex,
  getNegativeInsertIndex,
  onPositiveUpdated,
  onNegativeUpdated,
  onCategoriesLoaded,
  onExternalDragMove = null,
  onExternalDragDrop = null,
  onExternalDragCancel = null,
  showToast,
}) {
  let activeCategoryId = null;
  let activeSubcategory = ALL_SUBCATEGORIES;
  let searchQuery = '';
  let loading = false;
  let loadError = false;
  let danbooruLoading = false;
  let danbooruQuery = '';
  let danbooruResults = [];
  let danbooruTimer = null;
  let danbooruAbort = null;

  // Custom favorites library state
  let customData = {
    version: 1,
    categories: [{ id: 'cat_default', name: '默认常用', items: [] }],
  };
  let savedBeforeDrop = null;

  // Library chip pointer drag state (either reorder inside custom OR drag to left prompt box)
  let libDrag = null;
  let suppressClick = false;
  const stagedWeights = new Map();

  function getTotalCustomCount() {
    return (customData.categories || []).reduce(
      (sum, c) => sum + (Array.isArray(c.items) ? c.items.length : 0),
      0
    );
  }

  function getStagedWeight(rawTag, fallback = 1.0) {
    return stagedWeights.has(rawTag) ? stagedWeights.get(rawTag) : fallback;
  }

  function applyWeightToChipEl(chipEl, weight) {
    const rounded = roundWeight(weight);
    const hasWeight = Math.abs(rounded - 1.0) >= 0.001;
    chipEl.dataset.weight = rounded.toFixed(1);
    chipEl.classList.toggle('has-weight', hasWeight);
    const badge = chipEl.querySelector('.tag-weight-badge');
    if (badge) {
      badge.textContent = rounded.toFixed(1);
    }
  }

  async function persistCustomData() {
    try {
      const saved = await saveCustomTags(customData);
      if (saved && Array.isArray(saved.categories)) {
        customData = saved;
      }
    } catch (err) {
      showToast(err?.message || '保存常用库失败', 'error');
    }
  }

  function updateClickHint() {
    if (!els.clickHint) return;
    els.clickHint.textContent =
      store.activeMode === 'wai'
        ? '左键/拖拽 +正向 · 右键 +负向 · 悬停调权重'
        : '左键/拖拽 +正向 · 悬停调权重';
  }

  function renderChips(container, items, { isCustom = false, customCatId = '' } = {}) {
    const useSpaces = store.autocompleteSpaces;
    const grid = document.createElement('div');
    grid.className = isCustom ? 'tag-chip-grid tag-chip-grid--custom' : 'tag-chip-grid';
    if (isCustom && customCatId) {
      grid.dataset.customCatId = customCatId;
    }

    const frag = document.createDocumentFragment();
    items.forEach((item, idx) => {
      const defaultW = Number.isFinite(Number(item.weight)) ? Number(item.weight) : 1.0;
      const weight = isCustom ? defaultW : getStagedWeight(item.tag, defaultW);
      const formattedEn = formatTagForInsert(item.tag, useSpaces);

      const chip = document.createElement('div');
      chip.className = isCustom ? 'tag-chip tag-chip--custom' : 'tag-chip';
      chip.dataset.tag = item.tag;
      chip.dataset.label = item.label;
      if (isCustom) {
        chip.dataset.customCatId = customCatId;
        chip.dataset.customItemId = item.id || '';
        chip.dataset.customIndex = String(idx);
      }

      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'tag-weight-btn tag-weight-dec';
      decBtn.setAttribute('aria-label', '权重减 0.1');
      decBtn.title = '权重 -0.1';
      decBtn.textContent = '−';

      const bodyBtn = document.createElement('button');
      bodyBtn.type = 'button';
      bodyBtn.className = 'tag-chip-body';
      bodyBtn.title = item.metaHint
        ? `${item.label} — ${formattedEn} (${item.metaHint})\n左键或拖拽至左侧添加`
        : `${item.label} — ${formattedEn}\n左键或拖拽至左侧添加${isCustom ? ' · 框内拖动可自定义排序' : ''}`;

      const top = document.createElement('span');
      top.className = 'tag-chip-top';

      const zh = document.createElement('span');
      zh.className = 'tag-chip-zh';
      zh.textContent = item.label;

      const badge = document.createElement('span');
      badge.className = 'tag-weight-badge';
      badge.textContent = weight.toFixed(1);

      top.appendChild(zh);
      top.appendChild(badge);

      const en = document.createElement('span');
      en.className = 'tag-chip-en';
      en.textContent = item.subLabel !== undefined ? item.subLabel : formattedEn;

      bodyBtn.appendChild(top);
      if (en.textContent) {
        bodyBtn.appendChild(en);
      }

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'tag-weight-btn tag-weight-inc';
      incBtn.setAttribute('aria-label', '权重加 0.1');
      incBtn.title = '权重 +0.1';
      incBtn.textContent = '+';

      chip.appendChild(decBtn);
      chip.appendChild(bodyBtn);
      chip.appendChild(incBtn);

      if (isCustom) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'tag-chip-del';
        delBtn.title = '从常用库删除';
        delBtn.setAttribute('aria-label', '从常用库删除');
        delBtn.textContent = '×';
        chip.appendChild(delBtn);
      }

      applyWeightToChipEl(chip, weight);
      frag.appendChild(chip);
    });

    grid.appendChild(frag);
    container.appendChild(grid);
  }

  function renderRail(categories) {
    els.rail.innerHTML = '';
    const frag = document.createDocumentFragment();

    // First pill: ★ 常用库 (Custom Favorites Library)
    const customBtn = document.createElement('button');
    customBtn.type = 'button';
    customBtn.className =
      !searchQuery && activeCategoryId === CUSTOM_CATEGORY_ID
        ? 'rail-item rail-item--custom is-active'
        : 'rail-item rail-item--custom';
    customBtn.dataset.category = CUSTOM_CATEGORY_ID;
    const cName = document.createElement('span');
    cName.className = 'rail-name';
    cName.textContent = '★ 常用库';
    const cCount = document.createElement('span');
    cCount.className = 'rail-count';
    cCount.textContent = String(getTotalCustomCount());
    customBtn.appendChild(cName);
    customBtn.appendChild(cCount);
    frag.appendChild(customBtn);

    for (const cat of categories) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        !searchQuery && cat.id === activeCategoryId ? 'rail-item is-active' : 'rail-item';
      btn.dataset.category = cat.id;

      const name = document.createElement('span');
      name.className = 'rail-name';
      name.textContent = cat.name;

      const count = document.createElement('span');
      count.className = 'rail-count';
      count.textContent = String(cat.item_count ?? 0);

      btn.appendChild(name);
      btn.appendChild(count);
      frag.appendChild(btn);
    }

    els.rail.appendChild(frag);
  }

  function renderCustomToolbar() {
    if (!els.customToolbar) return;
    const show = !searchQuery && activeCategoryId === CUSTOM_CATEGORY_ID;
    els.customToolbar.classList.toggle('is-hidden', !show);
    if (!show) return;

    const cats = customData.categories || [];
    const selectedCatIdx = cats.findIndex((c) => c.id === activeSubcategory);
    const activeCat = selectedCatIdx >= 0 ? cats[selectedCatIdx] : cats[0];

    els.customToolbar.innerHTML = '';

    const left = document.createElement('div');
    left.className = 'custom-toolbar-left';

    const tagInput = document.createElement('input');
    tagInput.type = 'text';
    tagInput.className = 'custom-add-input';
    tagInput.id = 'custom-add-tag-input';
    tagInput.placeholder = '英文标签（如 silver hair）';

    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'custom-add-input';
    labelInput.id = 'custom-add-label-input';
    labelInput.placeholder = '中文名（可选）';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'custom-mini-btn is-accent';
    addBtn.textContent = '+ 添加';
    const commitManualAdd = async () => {
      const tag = tagInput.value.trim();
      if (!tag) return;
      const label = labelInput.value.trim() || tag;
      const targetCat = activeCat || cats[0];
      if (!targetCat) return;
      await addTagToCustomCategory(targetCat.id, { tag, label, weight: 1.0 });
      tagInput.value = '';
      labelInput.value = '';
    };
    addBtn.addEventListener('click', commitManualAdd);
    tagInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commitManualAdd();
    });
    labelInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commitManualAdd();
    });

    left.appendChild(tagInput);
    left.appendChild(labelInput);
    left.appendChild(addBtn);

    const right = document.createElement('div');
    right.className = 'custom-toolbar-right';

    if (selectedCatIdx >= 0) {
      const moveLeftBtn = document.createElement('button');
      moveLeftBtn.type = 'button';
      moveLeftBtn.className = 'custom-mini-btn';
      moveLeftBtn.title = '分类左移';
      moveLeftBtn.textContent = '←';
      moveLeftBtn.disabled = selectedCatIdx <= 0;
      moveLeftBtn.addEventListener('click', async () => {
        if (selectedCatIdx <= 0) return;
        const arr = customData.categories;
        [arr[selectedCatIdx - 1], arr[selectedCatIdx]] = [arr[selectedCatIdx], arr[selectedCatIdx - 1]];
        await persistCustomData();
        renderContent();
      });

      const moveRightBtn = document.createElement('button');
      moveRightBtn.type = 'button';
      moveRightBtn.className = 'custom-mini-btn';
      moveRightBtn.title = '分类右移';
      moveRightBtn.textContent = '→';
      moveRightBtn.disabled = selectedCatIdx >= cats.length - 1;
      moveRightBtn.addEventListener('click', async () => {
        if (selectedCatIdx >= cats.length - 1) return;
        const arr = customData.categories;
        [arr[selectedCatIdx], arr[selectedCatIdx + 1]] = [arr[selectedCatIdx + 1], arr[selectedCatIdx]];
        await persistCustomData();
        renderContent();
      });

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'custom-mini-btn';
      renameBtn.textContent = '重命名';
      renameBtn.addEventListener('click', async () => {
        const nextName = window.prompt('重命名常用分类：', activeCat.name);
        if (!nextName || !nextName.trim()) return;
        activeCat.name = nextName.trim().slice(0, 32);
        await persistCustomData();
        renderContent();
      });

      const delCatBtn = document.createElement('button');
      delCatBtn.type = 'button';
      delCatBtn.className = 'custom-mini-btn is-danger';
      delCatBtn.textContent = '删分类';
      delCatBtn.disabled = cats.length <= 1;
      delCatBtn.addEventListener('click', async () => {
        if (cats.length <= 1) return;
        if (!window.confirm(`确定删除分类「${activeCat.name}」及其中的 ${activeCat.items.length} 个词条吗？`)) {
          return;
        }
        customData.categories = cats.filter((c) => c.id !== activeCat.id);
        activeSubcategory = customData.categories[0]?.id || ALL_SUBCATEGORIES;
        await persistCustomData();
        renderRail(store.tagCategories?.categories || []);
        renderContent();
      });

      right.appendChild(moveLeftBtn);
      right.appendChild(moveRightBtn);
      right.appendChild(renameBtn);
      right.appendChild(delCatBtn);
    }

    els.customToolbar.appendChild(left);
    els.customToolbar.appendChild(right);
  }

  function renderSubrail(activeCat) {
    if (!els.subrail) return;

    // Custom Library subcategory bar
    if (!searchQuery && activeCategoryId === CUSTOM_CATEGORY_ID) {
      const cats = customData.categories || [];
      if (
        activeSubcategory !== ALL_SUBCATEGORIES &&
        !cats.some((c) => c.id === activeSubcategory)
      ) {
        activeSubcategory = cats[0]?.id || ALL_SUBCATEGORIES;
      }

      els.subrail.classList.remove('is-hidden');
      els.subrail.innerHTML = '';
      const frag = document.createDocumentFragment();

      const makeBtn = (value, label, count, extraClass = '') => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          activeSubcategory === value
            ? `subrail-item is-active ${extraClass}`.trim()
            : `subrail-item ${extraClass}`.trim();
        btn.dataset.subcategory = value;
        if (value !== ALL_SUBCATEGORIES) {
          btn.dataset.customCatId = value;
        }
        const nameEl = document.createElement('span');
        nameEl.className = 'rail-name';
        nameEl.textContent = label;
        btn.appendChild(nameEl);
        if (count !== null) {
          const countEl = document.createElement('span');
          countEl.className = 'rail-count';
          countEl.textContent = String(count);
          btn.appendChild(countEl);
        }
        return btn;
      };

      frag.appendChild(makeBtn(ALL_SUBCATEGORIES, '全部', getTotalCustomCount()));
      for (const cat of cats) {
        frag.appendChild(makeBtn(cat.id, cat.name, (cat.items || []).length));
      }

      const addCatBtn = document.createElement('button');
      addCatBtn.type = 'button';
      addCatBtn.className = 'subrail-item subrail-add-btn';
      addCatBtn.dataset.action = 'new-custom-cat';
      addCatBtn.textContent = '+ 新建分类';
      frag.appendChild(addCatBtn);

      els.subrail.appendChild(frag);
      return;
    }

    if (searchQuery || !activeCat) {
      els.subrail.classList.add('is-hidden');
      els.subrail.innerHTML = '';
      return;
    }

    const subs = (activeCat.subcategories || []).filter(
      (s) => Array.isArray(s.items) && s.items.length > 0
    );
    if (!subs.length) {
      els.subrail.classList.add('is-hidden');
      els.subrail.innerHTML = '';
      return;
    }

    if (
      activeSubcategory !== ALL_SUBCATEGORIES &&
      !subs.some((s) => s.name === activeSubcategory)
    ) {
      activeSubcategory = ALL_SUBCATEGORIES;
    }

    els.subrail.classList.remove('is-hidden');
    els.subrail.innerHTML = '';

    const totalCount = subs.reduce((sum, s) => sum + s.items.length, 0);
    const makeSubBtn = (value, label, count) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        activeSubcategory === value ? 'subrail-item is-active' : 'subrail-item';
      btn.dataset.subcategory = value;

      const nameEl = document.createElement('span');
      nameEl.className = 'rail-name';
      nameEl.textContent = label;

      const countEl = document.createElement('span');
      countEl.className = 'rail-count';
      countEl.textContent = String(count);

      btn.appendChild(nameEl);
      btn.appendChild(countEl);
      return btn;
    };

    const frag = document.createDocumentFragment();
    frag.appendChild(makeSubBtn(ALL_SUBCATEGORIES, '全部', totalCount));
    for (const sub of subs) {
      frag.appendChild(makeSubBtn(sub.name, sub.name, sub.items.length));
    }
    els.subrail.appendChild(frag);
  }

  function renderContent() {
    els.content.innerHTML = '';
    renderCustomToolbar();

    if (loading) {
      renderSubrail(null);
      const empty = document.createElement('div');
      empty.className = 'drawer-empty';
      empty.textContent = '正在加载 SixGod 标签库…';
      els.content.appendChild(empty);
      return;
    }

    if (loadError) {
      renderSubrail(null);
      const empty = document.createElement('div');
      empty.className = 'drawer-empty';
      empty.textContent = '标签预设库加载失败，请检查后端服务后重试';
      els.content.appendChild(empty);
      return;
    }

    const categories = store.tagCategories?.categories || [];
    const q = normalizeForMatch(searchQuery);
    const frag = document.createDocumentFragment();
    let totalMatches = 0;

    if (q) {
      renderSubrail(null);
      const seenNormTags = new Set();

      // 1. Search Custom Favorites Library first!
      for (const cCat of customData.categories || []) {
        const matched = (cCat.items || []).filter((item) => matchesItemFuzzy(item, q));
        if (!matched.length) continue;
        totalMatches += matched.length;
        matched.forEach((it) => seenNormTags.add(normalizeForMatch(it.tag)));
        const group = document.createElement('section');
        group.className = 'tag-group';
        const title = document.createElement('h3');
        title.className = 'tag-group-title';
        title.textContent = `★ 常用库 · ${cCat.name} (${matched.length})`;
        group.appendChild(title);
        renderChips(group, matched, { isCustom: true, customCatId: cCat.id });
        frag.appendChild(group);
      }

      // 2. Search SixGod Presets with Fuzzy + Pinyin matching
      for (const cat of categories) {
        for (const sub of cat.subcategories || []) {
          const catMatch = normalizeForMatch(cat.name).includes(q);
          const subMatch = normalizeForMatch(sub.name).includes(q);
          const matchedItems = (sub.items || []).filter((item) => {
            if (catMatch || subMatch) return true;
            return matchesItemFuzzy(item, q);
          });

          if (!matchedItems.length) continue;
          totalMatches += matchedItems.length;
          matchedItems.forEach((it) => seenNormTags.add(normalizeForMatch(it.tag)));

          const group = document.createElement('section');
          group.className = 'tag-group';
          const title = document.createElement('h3');
          title.className = 'tag-group-title';
          title.textContent = `${cat.name} · ${sub.name} (${matchedItems.length})`;
          group.appendChild(title);
          renderChips(group, matchedItems);
          frag.appendChild(group);
        }
      }

      // 3. Append 140k Danbooru + TagComplete-CN fuzzy/pinyin results
      if (danbooruLoading) {
        const statusEl = document.createElement('div');
        statusEl.className = 'drawer-search-status';
        statusEl.textContent = '正在检索 14 万 Danbooru 中英/拼音词库…';
        frag.appendChild(statusEl);
      } else if (danbooruQuery === q && danbooruResults.length) {
        const extraItems = [];
        for (const entry of danbooruResults) {
          const rawTag = String(entry.tag || '').trim();
          if (!rawTag) continue;
          const norm = normalizeForMatch(rawTag);
          if (seenNormTags.has(norm)) continue;
          seenNormTags.add(norm);
          const formatted = formatTagForInsert(rawTag, store.autocompleteSpaces);
          const postStr = formatPostCount(entry.post_count);
          const hasZh = Boolean(entry.zh && entry.zh.trim());
          extraItems.push({
            label: hasZh ? entry.zh.trim() : formatted,
            subLabel: hasZh ? formatted : (postStr ? `热度 ${postStr}` : ''),
            tag: rawTag,
            metaHint: postStr ? `热度 ${postStr}` : '',
          });
        }

        if (extraItems.length) {
          totalMatches += extraItems.length;
          const group = document.createElement('section');
          group.className = 'tag-group tag-group--danbooru';
          const title = document.createElement('h3');
          title.className = 'tag-group-title';
          title.textContent = `Danbooru 词库联想 (${extraItems.length})`;
          const badge = document.createElement('span');
          badge.className = 'tag-group-badge';
          badge.textContent = '14万扩展词库';
          title.appendChild(badge);
          group.appendChild(title);
          renderChips(group, extraItems);
          frag.appendChild(group);
        }
      }

      if (!totalMatches && !danbooruLoading) {
        const empty = document.createElement('div');
        empty.className = 'drawer-empty';
        empty.textContent = `未找到与 “${searchQuery.trim()}” 匹配的预设或词库标签`;
        els.content.appendChild(empty);
        return;
      }
    } else if (activeCategoryId === CUSTOM_CATEGORY_ID) {
      // Render Custom Favorites Library
      renderSubrail(null);
      const cats = customData.categories || [];
      const visibleCats =
        activeSubcategory === ALL_SUBCATEGORIES
          ? cats
          : cats.filter((c) => c.id === activeSubcategory);

      let anyCustom = false;
      for (const cCat of visibleCats) {
        const items = cCat.items || [];
        const group = document.createElement('section');
        group.className = 'tag-group tag-group--custom';
        group.dataset.customCatId = cCat.id;
        const title = document.createElement('h3');
        title.className = 'tag-group-title';
        title.textContent = `${cCat.name} (${items.length})`;
        group.appendChild(title);
        if (items.length) {
          anyCustom = true;
          renderChips(group, items, { isCustom: true, customCatId: cCat.id });
        } else {
          const emptySub = document.createElement('div');
          emptySub.className = 'drawer-empty';
          emptySub.textContent = '该分类暂无词条 · 直接从左侧标签胶囊拖到这里，或在上方手动添加';
          group.appendChild(emptySub);
        }
        frag.appendChild(group);
      }
      if (!anyCustom && !visibleCats.length) {
        const empty = document.createElement('div');
        empty.className = 'drawer-empty';
        empty.textContent = '常用库为空 · 拖动左侧标签胶囊即可自动收藏到这里';
        frag.appendChild(empty);
      }
    } else {
      if (!categories.length) {
        renderSubrail(null);
        const empty = document.createElement('div');
        empty.className = 'drawer-empty';
        empty.textContent = '未检测到标签预设数据';
        els.content.appendChild(empty);
        return;
      }

      const activeCat =
        categories.find((c) => c.id === activeCategoryId) || categories[0];
      activeCategoryId = activeCat.id;
      renderSubrail(activeCat);

      const visibleSubs = (activeCat.subcategories || []).filter((sub) => {
        if (!Array.isArray(sub.items) || !sub.items.length) return false;
        if (activeSubcategory === ALL_SUBCATEGORIES) return true;
        return sub.name === activeSubcategory;
      });

      for (const sub of visibleSubs) {
        const group = document.createElement('section');
        group.className = 'tag-group';
        const title = document.createElement('h3');
        title.className = 'tag-group-title';
        title.textContent = sub.name;
        group.appendChild(title);
        renderChips(group, sub.items);
        frag.appendChild(group);
      }
    }

    els.content.appendChild(frag);
    els.content.scrollTop = 0;
    syncChipStates();
  }

  function syncChipStates() {
    const modeState = store.modes[store.activeMode];
    const positive = modeState.positive || '';
    const negative = store.activeMode === 'wai' ? modeState.negative || '' : '';

    const chips = els.content.querySelectorAll('.tag-chip');
    chips.forEach((chip) => {
      const tag = chip.dataset.tag || '';
      chip.classList.toggle('is-active', promptHasTag(positive, tag));
      chip.classList.toggle(
        'is-negative',
        store.activeMode === 'wai' && promptHasTag(negative, tag)
      );
    });
  }

  async function addTagToCustomCategory(catId, { tag, label, weight = 1.0 }) {
    const cleanTag = String(tag || '').trim();
    if (!cleanTag) return false;
    const cats = customData.categories || [];
    const targetCat = cats.find((c) => c.id === catId) || cats[0];
    if (!targetCat) return false;

    const norm = normalizeForMatch(cleanTag);
    const existing = (targetCat.items || []).find((it) => normalizeForMatch(it.tag) === norm);
    const w = roundWeight(weight);
    if (existing) {
      existing.weight = w;
      if (label && label.trim()) existing.label = label.trim();
    } else {
      targetCat.items.push({
        id: `tag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        tag: cleanTag,
        label: (label && label.trim()) || cleanTag,
        weight: w,
      });
    }

    await persistCustomData();
    renderRail(store.tagCategories?.categories || []);
    if (activeCategoryId === CUSTOM_CATEGORY_ID) {
      renderContent();
    }
    showToast(`已收藏「${(label || cleanTag).trim()}」至 常用库 · ${targetCat.name}`, 'success', 2200);
    return true;
  }

  // --------------------------------------------------------------------------
  // Auto-Switch to ★ 常用库 when dragging a chip from Prompt Box & Auto-Return
  // --------------------------------------------------------------------------
  function clearCustomDropHighlights() {
    els.subrail?.querySelectorAll('.subrail-item.is-drop-hover').forEach((el) => {
      el.classList.remove('is-drop-hover');
    });
    els.content?.classList.remove('is-custom-drop-hover');
  }

  function enterCustomDropMode() {
    if (savedBeforeDrop) return;
    savedBeforeDrop = {
      activeCategoryId,
      activeSubcategory,
      searchQuery,
      scrollTop: els.content?.scrollTop || 0,
    };

    if (searchQuery) {
      searchQuery = '';
      if (els.searchInput) els.searchInput.value = '';
      cancelDanbooruSearch();
    }

    activeCategoryId = CUSTOM_CATEGORY_ID;
    if (
      activeSubcategory === ALL_SUBCATEGORIES ||
      !(customData.categories || []).some((c) => c.id === activeSubcategory)
    ) {
      activeSubcategory = customData.categories?.[0]?.id || ALL_SUBCATEGORIES;
    }

    els.drawer?.querySelector('.library-card')?.classList.add('is-custom-drop-active');
    els.customDropBanner?.classList.remove('is-hidden');
    renderRail(store.tagCategories?.categories || []);
    renderContent();
  }

  function updateCustomDropHover(clientX, clientY) {
    if (!els.drawer) return false;
    const rect = els.drawer.getBoundingClientRect();
    const insideLib =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;

    clearCustomDropHighlights();
    if (!insideLib) return false;

    const hitEl = document.elementFromPoint(clientX, clientY);
    const subBtn = hitEl?.closest?.('.subrail-item[data-custom-cat-id]');
    if (subBtn) {
      subBtn.classList.add('is-drop-hover');
    } else if (els.content) {
      els.content.classList.add('is-custom-drop-hover');
    }
    return true;
  }

  function exitCustomDropMode() {
    clearCustomDropHighlights();
    els.drawer?.querySelector('.library-card')?.classList.remove('is-custom-drop-active');
    els.customDropBanner?.classList.add('is-hidden');

    if (!savedBeforeDrop) return;
    const prev = savedBeforeDrop;
    savedBeforeDrop = null;

    activeCategoryId = prev.activeCategoryId;
    activeSubcategory = prev.activeSubcategory;
    searchQuery = prev.searchQuery;
    if (els.searchInput) els.searchInput.value = searchQuery;
    renderRail(store.tagCategories?.categories || []);
    renderContent();
    if (els.content) {
      els.content.scrollTop = prev.scrollTop;
    }
  }

  function handleCustomDrop(clientX, clientY, { tag, label, weight }) {
    if (!els.drawer) {
      exitCustomDropMode();
      return false;
    }
    const rect = els.drawer.getBoundingClientRect();
    const insideLib =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;

    let targetCatId = null;
    if (insideLib && tag) {
      const hitEl = document.elementFromPoint(clientX, clientY);
      const subBtn = hitEl?.closest?.('.subrail-item[data-custom-cat-id]');
      const grpEl = hitEl?.closest?.('.tag-group[data-custom-cat-id]');
      targetCatId =
        subBtn?.dataset.customCatId ||
        grpEl?.dataset.customCatId ||
        (activeSubcategory !== ALL_SUBCATEGORIES ? activeSubcategory : null) ||
        customData.categories?.[0]?.id ||
        null;
    }

    // Restore original right-hand tab immediately on drop completion
    exitCustomDropMode();

    if (insideLib && targetCatId && tag) {
      addTagToCustomCategory(targetCatId, { tag, label, weight });
      return true;
    }
    return false;
  }

  async function ensureLoaded() {
    if (store.tagCategories || loading) return;
    loading = true;
    loadError = false;
    renderContent();

    try {
      const [catData, customRes] = await Promise.all([
        fetchTagCategories(),
        fetchCustomTags().catch(() => null),
      ]);
      if (customRes && Array.isArray(customRes.categories) && customRes.categories.length) {
        customData = customRes;
      }
      store.tagCategories = catData;
      const cats = catData?.categories || [];
      if (cats.length && !activeCategoryId) {
        activeCategoryId = cats[0].id;
        activeSubcategory = ALL_SUBCATEGORIES;
      }
      if (els.totalBadge) {
        els.totalBadge.textContent = `SixGod · ${catData?.total_categories ?? cats.length} 分类 · ${catData?.total_items ?? 0} 词条`;
      }
      renderRail(cats);
      if (onCategoriesLoaded) {
        onCategoriesLoaded(catData);
      }
    } catch (err) {
      loadError = true;
      showToast(err?.message || '加载标签预设库失败', 'error');
    } finally {
      loading = false;
      renderContent();
    }
  }

  function adjustChipWeight(chipEl, delta) {
    const rawTag = chipEl?.dataset.tag;
    if (!rawTag) return;
    const isCustom = chipEl.classList.contains('tag-chip--custom');
    const current = parseFloat(chipEl.dataset.weight || '1.0') || 1.0;
    const next = roundWeight(current + delta);

    if (isCustom) {
      const catId = chipEl.dataset.customCatId;
      const itemId = chipEl.dataset.customItemId;
      const cat = (customData.categories || []).find((c) => c.id === catId);
      const item = cat?.items?.find((it) => it.id === itemId || it.tag === rawTag);
      if (item) {
        item.weight = next;
        persistCustomData();
      }
    } else if (Math.abs(next - 1.0) < 0.001) {
      stagedWeights.delete(rawTag);
    } else {
      stagedWeights.set(rawTag, next);
    }
    applyWeightToChipEl(chipEl, next);
  }

  function handleChipInsert(chipEl, isNegative, explicitSlot = null) {
    const rawTag = chipEl?.dataset.tag;
    const label = chipEl?.dataset.label || rawTag;
    if (!rawTag) return;

    const modeState = store.modes[store.activeMode];
    const useSpaces = store.autocompleteSpaces;
    const weight = roundWeight(parseFloat(chipEl.dataset.weight || '1.0') || 1.0);
    const weightNote = Math.abs(weight - 1.0) >= 0.001 ? ` (${weight.toFixed(1)})` : '';

    if (isNegative) {
      if (store.activeMode !== 'wai') {
        showToast('Krea 2 模式不使用负向排除词（已由 ConditioningZeroOut 清零）', 'info');
        return;
      }
      const sel = getNegativeSelection ? getNegativeSelection() : null;
      const insertIdx =
        explicitSlot !== null
          ? explicitSlot
          : getNegativeInsertIndex
            ? getNegativeInsertIndex()
            : null;
      const next = applyWeightedTagAtCursor(modeState.negative, rawTag, weight, {
        useSpaces,
        selectionStart: sel?.start,
        selectionEnd: sel?.end,
        insertIndex: insertIdx,
      });
      onNegativeUpdated(next.text, next.selectionStart, next.selectionEnd, next.insertIndex);
      syncChipStates();
      const msg =
        next.action === 'removed'
          ? `已从负向移除：${label}`
          : next.action === 'updated'
            ? `已更新负向权重：${label}${weightNote}`
            : `已加入负向：${label}${weightNote}`;
      showToast(msg, 'info', 1800);
      return;
    }

    const sel = getPositiveSelection ? getPositiveSelection() : null;
    const insertIdx =
      explicitSlot !== null
        ? explicitSlot
        : getPositiveInsertIndex
          ? getPositiveInsertIndex()
          : null;
    const next = applyWeightedTagAtCursor(modeState.positive, rawTag, weight, {
      useSpaces,
      selectionStart: sel?.start,
      selectionEnd: sel?.end,
      insertIndex: insertIdx,
    });
    onPositiveUpdated(next.text, next.selectionStart, next.selectionEnd, next.insertIndex);
    syncChipStates();
    const msg =
      next.action === 'removed'
        ? `已从正向移除：${label}`
        : next.action === 'updated'
          ? `已更新正向权重：${label}${weightNote}`
          : `已加入正向：${label}${weightNote}`;
    showToast(msg, 'success', 1800);
  }

  // --------------------------------------------------------------------------
  // Unified Pointer Drag on Library Chips:
  // - Drag from ANY library tab -> left Prompt Box (Chips FLIP slot or Textarea)
  // - Drag INSIDE ★ 常用库 grid -> FLIP custom reorder & persist!
  // --------------------------------------------------------------------------
  function moveCustomPlaceholder(gridEl, placeholder, clientX, clientY) {
    const siblings = Array.from(gridEl.querySelectorAll('.tag-chip--custom')).filter(
      (el) => !el.classList.contains('is-drag-source-hidden')
    );
    if (!siblings.length) return;

    let beforeEl = null;
    for (const el of siblings) {
      const r = el.getBoundingClientRect();
      if (clientY < r.top) {
        beforeEl = el;
        break;
      }
      if (clientY <= r.bottom && clientX < r.left + r.width / 2) {
        beforeEl = el;
        break;
      }
    }

    const already =
      beforeEl === null
        ? gridEl.lastElementChild === placeholder
        : placeholder.nextElementSibling === beforeEl;
    if (already) return;

    const beforeRects = new Map(siblings.map((el) => [el, el.getBoundingClientRect()]));
    if (beforeEl === null) gridEl.appendChild(placeholder);
    else gridEl.insertBefore(placeholder, beforeEl);

    const moved = [];
    for (const el of siblings) {
      const o = beforeRects.get(el);
      const n = el.getBoundingClientRect();
      const dx = o.left - n.left;
      const dy = o.top - n.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.transition = 'none';
        el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        moved.push(el);
      }
    }
    if (moved.length) {
      void gridEl.offsetHeight;
      for (const el of moved) {
        el.style.transition = 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = 'translate3d(0, 0, 0)';
      }
    }
  }

  function finishLibDrag(commit) {
    if (!libDrag) return;
    const st = libDrag;
    libDrag = null;
    window.removeEventListener('pointermove', onLibPointerMove);
    window.removeEventListener('pointerup', onLibPointerUp);
    window.removeEventListener('pointercancel', onLibPointerCancel);

    if (!st.active) return;

    st.ghost?.remove();
    document.body.classList.remove('is-dragging-chip');

    let droppedInPrompt = false;
    if (commit && onExternalDragDrop) {
      droppedInPrompt = Boolean(
        onExternalDragDrop({
          clientX: st.lastX,
          clientY: st.lastY,
          tag: st.tag,
          label: st.label,
          weight: st.weight,
        })
      );
    } else if (onExternalDragCancel) {
      onExternalDragCancel();
    }

    if (!droppedInPrompt && commit && st.isCustom && st.placeholder && st.customGrid) {
      // Check if placeholder is inside customGrid -> persist custom reorder!
      if (st.placeholder.parentElement === st.customGrid) {
        let newIdx = 0;
        for (const ch of st.customGrid.children) {
          if (ch === st.placeholder) break;
          if (
            ch.classList.contains('tag-chip--custom') &&
            !ch.classList.contains('is-drag-source-hidden')
          ) {
            newIdx += 1;
          }
        }
        const cat = (customData.categories || []).find((c) => c.id === st.customCatId);
        if (cat && Array.isArray(cat.items) && st.customIndex >= 0 && st.customIndex < cat.items.length) {
          if (newIdx !== st.customIndex) {
            const [moved] = cat.items.splice(st.customIndex, 1);
            cat.items.splice(Math.max(0, Math.min(newIdx, cat.items.length)), 0, moved);
            persistCustomData();
          }
        }
      }
    }

    st.placeholder?.remove();
    st.chipEl?.classList.remove('is-drag-source-hidden');
    if (st.isCustom) {
      renderContent();
    }

    setTimeout(() => {
      suppressClick = false;
    }, 0);
  }

  function onLibPointerMove(e) {
    if (!libDrag) return;
    if (!libDrag.active) {
      if (Math.hypot(e.clientX - libDrag.startX, e.clientY - libDrag.startY) < DRAG_THRESHOLD_PX) {
        return;
      }
      libDrag.active = true;
      suppressClick = true;
      const rect = libDrag.chipEl.getBoundingClientRect();
      libDrag.offsetX = libDrag.startX - rect.left;
      libDrag.offsetY = libDrag.startY - rect.top;
      libDrag.width = rect.width;

      const ghost = libDrag.chipEl.cloneNode(true);
      ghost.classList.add('tag-chip-ghost');
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      ghost.style.left = '0px';
      ghost.style.top = '0px';
      ghost.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0) scale(1.03)`;
      document.body.appendChild(ghost);
      libDrag.ghost = ghost;
      document.body.classList.add('is-dragging-chip');

      if (libDrag.isCustom && libDrag.customGrid) {
        const ph = document.createElement('div');
        ph.className = 'tag-chip-placeholder';
        libDrag.placeholder = ph;
        libDrag.customGrid.insertBefore(ph, libDrag.chipEl);
        libDrag.chipEl.classList.add('is-drag-source-hidden');
      }
    }

    e.preventDefault();
    libDrag.lastX = e.clientX;
    libDrag.lastY = e.clientY;
    const gx = e.clientX - libDrag.offsetX;
    const gy = e.clientY - libDrag.offsetY;
    libDrag.ghost.style.transform = `translate3d(${gx.toFixed(1)}px, ${gy.toFixed(1)}px, 0) scale(1.03)`;

    if (onExternalDragMove) {
      onExternalDragMove({ clientX: e.clientX, clientY: e.clientY, widthPx: libDrag.width });
    }

    if (libDrag.isCustom && libDrag.placeholder && libDrag.customGrid) {
      const gRect = libDrag.customGrid.getBoundingClientRect();
      if (
        e.clientX >= gRect.left &&
        e.clientX <= gRect.right &&
        e.clientY >= gRect.top &&
        e.clientY <= gRect.bottom
      ) {
        moveCustomPlaceholder(libDrag.customGrid, libDrag.placeholder, e.clientX, e.clientY);
      }
    }
  }

  function onLibPointerUp() {
    finishLibDrag(true);
  }

  function onLibPointerCancel() {
    finishLibDrag(false);
  }

  function cancelDanbooruSearch() {
    clearTimeout(danbooruTimer);
    if (danbooruAbort) {
      danbooruAbort.abort();
      danbooruAbort = null;
    }
    danbooruLoading = false;
    danbooruQuery = '';
    danbooruResults = [];
  }

  function scheduleDanbooruSearch(rawQuery) {
    clearTimeout(danbooruTimer);
    if (danbooruAbort) {
      danbooruAbort.abort();
      danbooruAbort = null;
    }

    const qNorm = normalizeForMatch(rawQuery);
    if (!qNorm) {
      danbooruLoading = false;
      danbooruQuery = '';
      danbooruResults = [];
      return;
    }

    danbooruLoading = true;
    danbooruQuery = qNorm;
    danbooruTimer = setTimeout(async () => {
      danbooruAbort = new AbortController();
      try {
        const data = await searchTags(
          rawQuery.trim(),
          DANBOORU_SEARCH_LIMIT,
          danbooruAbort.signal
        );
        if (normalizeForMatch(searchQuery) !== qNorm) return;
        danbooruResults = Array.isArray(data?.results) ? data.results : [];
        danbooruQuery = qNorm;
        danbooruLoading = false;
        renderContent();
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (normalizeForMatch(searchQuery) !== qNorm) return;
        danbooruResults = [];
        danbooruLoading = false;
        renderContent();
      }
    }, DANBOORU_SEARCH_DEBOUNCE_MS);
  }

  els.rail.addEventListener('click', (e) => {
    const btn = e.target.closest('.rail-item');
    if (!btn) return;
    activeCategoryId = btn.dataset.category;
    activeSubcategory =
      activeCategoryId === CUSTOM_CATEGORY_ID
        ? customData.categories?.[0]?.id || ALL_SUBCATEGORIES
        : ALL_SUBCATEGORIES;
    if (searchQuery) {
      searchQuery = '';
      els.searchInput.value = '';
      cancelDanbooruSearch();
    }
    renderRail(store.tagCategories?.categories || []);
    renderContent();
  });

  if (els.subrail) {
    els.subrail.addEventListener('click', async (e) => {
      const addBtn = e.target.closest('[data-action="new-custom-cat"]');
      if (addBtn) {
        const name = window.prompt('输入新的常用分类名称：', '');
        if (!name || !name.trim()) return;
        const newCat = {
          id: `cat_${Date.now().toString(36)}`,
          name: name.trim().slice(0, 32),
          items: [],
        };
        customData.categories.push(newCat);
        activeSubcategory = newCat.id;
        await persistCustomData();
        renderRail(store.tagCategories?.categories || []);
        renderContent();
        showToast(`已新建常用分类：${newCat.name}`, 'success', 2000);
        return;
      }

      const btn = e.target.closest('.subrail-item');
      if (!btn) return;
      activeSubcategory = btn.dataset.subcategory || ALL_SUBCATEGORIES;
      if (activeCategoryId === CUSTOM_CATEGORY_ID) {
        renderContent();
        return;
      }
      const categories = store.tagCategories?.categories || [];
      const activeCat = categories.find((c) => c.id === activeCategoryId) || categories[0];
      renderSubrail(activeCat);
      renderContent();
    });
  }

  els.searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value || '';
    scheduleDanbooruSearch(searchQuery);
    renderRail(store.tagCategories?.categories || []);
    renderContent();
  });

  els.content.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.tag-weight-btn') || e.target.closest('.tag-chip-del')) return;
    const chip = e.target.closest('.tag-chip');
    if (!chip) return;
    const isCustom = chip.classList.contains('tag-chip--custom');
    libDrag = {
      active: false,
      chipEl: chip,
      tag: chip.dataset.tag || '',
      label: chip.dataset.label || chip.dataset.tag || '',
      weight: roundWeight(parseFloat(chip.dataset.weight || '1.0') || 1.0),
      isCustom,
      customCatId: chip.dataset.customCatId || '',
      customIndex: Number(chip.dataset.customIndex ?? -1),
      customGrid: isCustom ? chip.closest('.tag-chip-grid--custom') : null,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      offsetX: 0,
      offsetY: 0,
      width: 112,
      ghost: null,
      placeholder: null,
    };
    window.addEventListener('pointermove', onLibPointerMove, { passive: false });
    window.addEventListener('pointerup', onLibPointerUp);
    window.addEventListener('pointercancel', onLibPointerCancel);
  });

  els.content.addEventListener('click', async (e) => {
    if (suppressClick) return;

    const delBtn = e.target.closest('.tag-chip-del');
    if (delBtn) {
      e.stopPropagation();
      const chip = delBtn.closest('.tag-chip--custom');
      if (!chip) return;
      const cat = (customData.categories || []).find((c) => c.id === chip.dataset.customCatId);
      if (cat) {
        const idx = Number(chip.dataset.customIndex);
        if (Number.isInteger(idx) && idx >= 0 && idx < cat.items.length) {
          cat.items.splice(idx, 1);
        } else {
          cat.items = cat.items.filter((it) => it.tag !== chip.dataset.tag);
        }
        await persistCustomData();
        renderRail(store.tagCategories?.categories || []);
        renderContent();
      }
      return;
    }

    const decBtn = e.target.closest('.tag-weight-dec');
    if (decBtn) {
      e.stopPropagation();
      adjustChipWeight(decBtn.closest('.tag-chip'), -WEIGHT_STEP);
      return;
    }

    const incBtn = e.target.closest('.tag-weight-inc');
    if (incBtn) {
      e.stopPropagation();
      adjustChipWeight(incBtn.closest('.tag-chip'), WEIGHT_STEP);
      return;
    }

    const bodyBtn = e.target.closest('.tag-chip-body');
    if (!bodyBtn) return;
    handleChipInsert(bodyBtn.closest('.tag-chip'), false);
  });

  els.content.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.tag-weight-btn') || e.target.closest('.tag-chip-del')) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const bodyBtn = e.target.closest('.tag-chip-body');
    const chip = bodyBtn ? bodyBtn.closest('.tag-chip') : e.target.closest('.tag-chip');
    if (!chip) return;
    e.preventDefault();
    handleChipInsert(chip, true);
  });

  // Load SixGod + Custom library immediately on startup
  ensureLoaded();

  return {
    syncChipStates,
    updateClickHint,
    enterCustomDropMode,
    updateCustomDropHover,
    handleCustomDrop,
    exitCustomDropMode,
    rerenderChips: () => {
      if (store.tagCategories) {
        renderContent();
      }
    },
  };
}
