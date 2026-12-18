/**
 * Asterism Studio — Main frontend application controller.
 * Two-page architecture:
 *   Page 1 (Compose): Left Prompt (Text/Chips toggle) + Settings | Right Tag Library
 *   Page 2 (Gallery): Left Stage Preview | Right Grid/List History Manager
 */

import {
  fetchStatus,
  interruptGeneration,
  parseImageMetadata,
  ProgressSocket,
  startComfy,
  stopComfy,
  submitGenerate,
} from './api.js';
import { createAutocomplete } from './autocomplete.js';
import { createGallery } from './gallery.js';
import {
  bindTrayResizeHandle,
  createPromptChips,
  seedTranslationsFromSixGod,
} from './promptChips.js';
import {
  applyHistoryItemParams,
  applyWeightedTagAtCursor,
  createStore,
  DEFAULT_WAI_NEGATIVE,
  getModeLoras,
  MODE_CONFIG,
  savePersistedState,
  savePersistedTheme,
  updateStatusFromApi,
} from './state.js';
import { createTagDrawer } from './tagDrawer.js';

const els = {
  html: document.documentElement,
  pageCompose: document.getElementById('page-compose'),
  pageGallery: document.getElementById('page-gallery'),
  navComposeBtn: document.getElementById('nav-compose-btn'),
  navGalleryBtn: document.getElementById('nav-gallery-btn'),
  galleryUnreadDot: document.getElementById('gallery-unread-dot'),
  jumpGalleryBtn: document.getElementById('jump-gallery-btn'),
  backToComposeBtn: document.getElementById('back-to-compose-btn'),

  modeButtons: Array.from(document.querySelectorAll('.mode-pill[data-mode]')),
  comfyStatusBtn: document.getElementById('comfy-status-btn'),
  comfyStatusLabel: document.getElementById('comfy-status-label'),
  comfyStatusMeta: document.getElementById('comfy-status-meta'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),

  promptCard: document.getElementById('prompt-card'),
  promptModeHint: document.getElementById('prompt-mode-hint'),
  promptUndoBtn: document.getElementById('prompt-undo-btn'),
  promptRedoBtn: document.getElementById('prompt-redo-btn'),
  promptViewButtons: Array.from(document.querySelectorAll('#prompt-view-switch .seg-mini-btn')),
  promptFooterHint: document.getElementById('prompt-footer-hint'),

  positiveWrap: document.getElementById('positive-wrap'),
  positiveChipsView: document.getElementById('positive-chips-view'),
  positiveChipsTray: document.getElementById('positive-chips-tray'),
  positiveChipsResize: document.getElementById('positive-chips-resize'),
  positiveChipCount: document.getElementById('positive-chip-count'),
  positiveChipInput: document.getElementById('positive-chip-input'),
  positivePrompt: document.getElementById('positive-prompt'),

  negativeWrap: document.getElementById('negative-wrap'),
  negativeChipsView: document.getElementById('negative-chips-view'),
  negativeChipsTray: document.getElementById('negative-chips-tray'),
  negativeChipsResize: document.getElementById('negative-chips-resize'),
  negativeChipCount: document.getElementById('negative-chip-count'),
  negativeChipInput: document.getElementById('negative-chip-input'),
  negativePrompt: document.getElementById('negative-prompt'),

  resetNegativeBtn: document.getElementById('reset-negative-btn'),
  autocompletePopup: document.getElementById('autocomplete-popup'),
  autocompleteSpacesToggle: document.getElementById('autocomplete-spaces-toggle'),

  paramsSummaryChip: document.getElementById('params-summary-chip'),
  aspectPills: document.getElementById('aspect-pills'),
  seedModeButtons: Array.from(document.querySelectorAll('#seed-mode-switch .seg-mini-btn')),
  seedInput: document.getElementById('seed-input'),
  seedRollBtn: document.getElementById('seed-roll-btn'),
  advancedDetails: document.getElementById('advanced-details'),
  advancedPreviewText: document.getElementById('advanced-preview-text'),
  paramWidth: document.getElementById('param-width'),
  paramHeight: document.getElementById('param-height'),
  paramSteps: document.getElementById('param-steps'),
  paramCfg: document.getElementById('param-cfg'),
  paramSampler: document.getElementById('param-sampler'),
  paramScheduler: document.getElementById('param-scheduler'),
  paramBatch: document.getElementById('param-batch'),
  paramCheckpoint: document.getElementById('param-checkpoint'),

  loraActiveCount: document.getElementById('lora-active-count'),
  loraList: document.getElementById('lora-list'),

  composeProgress: document.getElementById('compose-progress'),
  composeProgressFill: document.getElementById('compose-progress-fill'),
  composeProgressText: document.getElementById('compose-progress-text'),
  generateBtn: document.getElementById('generate-btn'),
  generateBtnText: document.getElementById('generate-btn-text'),
  interruptBtn: document.getElementById('interrupt-btn'),

  stageProgress: document.getElementById('stage-progress'),
  stageProgressFill: document.getElementById('stage-progress-fill'),
  stageProgressPill: document.getElementById('stage-progress-pill'),
  stageEmpty: document.getElementById('stage-empty'),
  stageEmptySub: document.getElementById('stage-empty-sub'),
  stageImage: document.getElementById('stage-image'),
  stageActions: document.getElementById('stage-actions'),
  stageMetaText: document.getElementById('stage-meta-text'),

  actionReuseBtn: document.getElementById('action-reuse-btn'),
  actionLockSeedBtn: document.getElementById('action-lock-seed-btn'),
  actionFlipBtn: document.getElementById('action-flip-btn'),
  actionArchiveBtn: document.getElementById('action-archive-btn'),
  actionDownloadBtn: document.getElementById('action-download-btn'),
  actionDeleteBtn: document.getElementById('action-delete-btn'),

  historyCount: document.getElementById('history-count'),
  historyViewButtons: Array.from(document.querySelectorAll('#history-view-switch .seg-mini-btn')),
  historyBatchToggle: document.getElementById('history-batch-toggle'),
  openOutputBtn: document.getElementById('open-output-btn'),
  historyBatchBar: document.getElementById('history-batch-bar'),
  batchSelectAllBtn: document.getElementById('batch-select-all-btn'),
  batchSelectedCount: document.getElementById('batch-selected-count'),
  batchArchiveBtn: document.getElementById('batch-archive-btn'),
  batchDeleteBtn: document.getElementById('batch-delete-btn'),
  batchCancelBtn: document.getElementById('batch-cancel-btn'),
  historyList: document.getElementById('history-list'),

  tagDrawer: document.getElementById('tag-drawer'),
  drawerSearchInput: document.getElementById('drawer-search-input'),
  drawerTotalBadge: document.getElementById('drawer-total-badge'),
  drawerClickHint: document.getElementById('drawer-click-hint'),
  customDropBanner: document.getElementById('custom-drop-banner'),
  drawerRail: document.getElementById('drawer-rail'),
  drawerSubrail: document.getElementById('drawer-subrail'),
  customToolbar: document.getElementById('custom-toolbar'),
  drawerContent: document.getElementById('drawer-content'),

  imageDropOverlay: document.getElementById('image-drop-overlay'),
  importMetaModal: document.getElementById('import-meta-modal'),
  importMetaThumb: document.getElementById('import-meta-thumb'),
  importMetaGrid: document.getElementById('import-meta-grid'),
  importMetaPositive: document.getElementById('import-meta-positive'),
  importMetaNegWrap: document.getElementById('import-meta-neg-wrap'),
  importMetaNegative: document.getElementById('import-meta-negative'),
  importMetaClose: document.getElementById('import-meta-close'),
  importMetaCancel: document.getElementById('import-meta-cancel'),
  importMetaConfirm: document.getElementById('import-meta-confirm'),

  toastContainer: document.getElementById('toast-container'),
};

const store = createStore();
let statusPollTimer = null;
let comfyActionPending = false;
let lastSubmissionParams = null;

// Mutually exclusive prompt view ('text' | 'chips') per mode
const promptViewByMode = {
  krea2: 'text',
  wai: 'text',
};

// Per-mode Prompt Undo / Redo Stack (works identically across Text & Tag Chips modes)
const MAX_UNDO_HISTORY = 80;
const promptHistoryByMode = {
  krea2: {
    past: [],
    future: [],
    current: {
      positive: store.modes.krea2.positive || '',
      negative: store.modes.krea2.negative || '',
    },
  },
  wai: {
    past: [],
    future: [],
    current: {
      positive: store.modes.wai.positive || '',
      negative: store.modes.wai.negative || '',
    },
  },
};
let typingSnapshotTimer = null;

function syncUndoRedoButtons() {
  const stack = promptHistoryByMode[store.activeMode];
  if (els.promptUndoBtn) {
    els.promptUndoBtn.disabled = !stack || stack.past.length === 0;
  }
  if (els.promptRedoBtn) {
    els.promptRedoBtn.disabled = !stack || stack.future.length === 0;
  }
}

function commitPromptHistorySnapshot(mode = store.activeMode) {
  clearTimeout(typingSnapshotTimer);
  const stack = promptHistoryByMode[mode];
  const modeState = store.modes[mode];
  if (!stack || !modeState) return;
  const nextSnap = {
    positive: modeState.positive || '',
    negative: modeState.negative || '',
  };
  if (
    stack.current.positive === nextSnap.positive &&
    stack.current.negative === nextSnap.negative
  ) {
    return;
  }
  stack.past.push({ ...stack.current });
  if (stack.past.length > MAX_UNDO_HISTORY) {
    stack.past.shift();
  }
  stack.current = nextSnap;
  stack.future = [];
  syncUndoRedoButtons();
}

function scheduleTypingHistorySnapshot(mode = store.activeMode) {
  clearTimeout(typingSnapshotTimer);
  typingSnapshotTimer = setTimeout(() => {
    commitPromptHistorySnapshot(mode);
  }, 320);
}

function applyPromptSnapshot(snap) {
  if (!snap) return;
  const mode = store.activeMode;
  const modeState = store.modes[mode];
  modeState.positive = snap.positive || '';
  modeState.negative = snap.negative || '';
  els.positivePrompt.value = modeState.positive;
  els.negativePrompt.value = modeState.negative;
  resetPromptSelections();
  savePersistedState(store);
  syncPromptChips();
  tagDrawer.syncChipStates();
  syncUndoRedoButtons();
}

function undoPrompt() {
  // Flush any pending unsaved typing delta first so Ctrl+Z undoes the latest typed burst
  commitPromptHistorySnapshot(store.activeMode);
  const stack = promptHistoryByMode[store.activeMode];
  if (!stack || !stack.past.length) return false;
  const prev = stack.past.pop();
  stack.future.push({ ...stack.current });
  stack.current = { ...prev };
  applyPromptSnapshot(prev);
  return true;
}

function redoPrompt() {
  const stack = promptHistoryByMode[store.activeMode];
  if (!stack || !stack.future.length) return false;
  const next = stack.future.pop();
  stack.past.push({ ...stack.current });
  stack.current = { ...next };
  applyPromptSnapshot(next);
  return true;
}

const promptSelection = {
  positive: {
    start: (store.modes[store.activeMode]?.positive || '').length,
    end: (store.modes[store.activeMode]?.positive || '').length,
  },
  negative: {
    start: (store.modes[store.activeMode]?.negative || '').length,
    end: (store.modes[store.activeMode]?.negative || '').length,
  },
};

function syncSelectionFromTextarea(key, textarea) {
  if (!textarea) return;
  const len = (textarea.value || '').length;
  const start = Number.isInteger(textarea.selectionStart) ? textarea.selectionStart : len;
  const end = Number.isInteger(textarea.selectionEnd) ? textarea.selectionEnd : start;
  promptSelection[key] = { start, end };
}

function resetPromptSelections() {
  const posLen = (els.positivePrompt.value || '').length;
  const negLen = (els.negativePrompt.value || '').length;
  promptSelection.positive = { start: posLen, end: posLen };
  promptSelection.negative = { start: negLen, end: negLen };
}

function showToast(message, type = 'info', duration = 3400) {
  if (!message) return;
  while (els.toastContainer.children.length >= 4) {
    els.toastContainer.firstElementChild?.remove();
  }

  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.setAttribute('role', 'status');

  const dot = document.createElement('span');
  dot.className = 'toast-dot';

  const msg = document.createElement('span');
  msg.className = 'toast-msg';
  msg.textContent = String(message);

  toast.appendChild(dot);
  toast.appendChild(msg);
  els.toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(6px)';
    toast.style.transition = 'opacity 180ms ease, transform 180ms ease';
    setTimeout(() => toast.remove(), 200);
  }, duration);
}

function setGalleryUnread(hasNew) {
  if (els.galleryUnreadDot) {
    els.galleryUnreadDot.classList.toggle('is-hidden', !hasNew);
  }
  if (els.jumpGalleryBtn) {
    els.jumpGalleryBtn.classList.toggle('has-new', hasNew);
  }
}

function scrollToPage(pageId) {
  const target = pageId === 'page-gallery' ? els.pageGallery : els.pageCompose;
  if (!target) return;
  if (pageId === 'page-gallery') {
    setGalleryUnread(false);
  }
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function generateRandomSeed() {
  return Math.floor(1000000000 + Math.random() * 8999999999);
}

function updateRangeFill(input) {
  const min = Number(input.min || 0);
  const max = Number(input.max || 1.5);
  const val = Number(input.value || 0);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  input.style.setProperty('--range-pct', `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
}

function applyTheme(theme) {
  store.theme = theme === 'dark' ? 'dark' : 'light';
  els.html.setAttribute('data-theme', store.theme);
  savePersistedTheme(store.theme);
}

function applyPromptView(view) {
  commitPromptHistorySnapshot(store.activeMode);
  const nextView = view === 'chips' ? 'chips' : 'text';
  promptViewByMode[store.activeMode] = nextView;
  const isChips = nextView === 'chips';

  if (els.promptCard) {
    els.promptCard.dataset.promptView = nextView;
  }
  els.promptViewButtons.forEach((btn) => {
    const active = btn.dataset.promptView === nextView;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  // Mutually exclusive: only show EITHER textarea OR tag chips view
  els.positiveWrap.classList.toggle('is-hidden', isChips);
  els.positiveChipsView.classList.toggle('is-hidden', !isChips);
  els.negativeWrap.classList.toggle('is-hidden', isChips);
  els.negativeChipsView.classList.toggle('is-hidden', !isChips);

  if (isChips) {
    autocomplete.close();
    syncPromptChips();
  }

  if (els.promptFooterHint) {
    els.promptFooterHint.textContent = isChips
      ? '点胶囊左/右或空白处定绿线插入点 · 拖拽自动避让排序 · 底部可拉高'
      : '输入词汇自动联想 · Ctrl + ↑/↓ 微调权重';
  }
}

function syncPromptChips() {
  const modeState = store.modes[store.activeMode];
  positiveChips.syncFromText(modeState.positive || '');
  negativeChips.syncFromText(store.activeMode === 'wai' ? modeState.negative || '' : '');
}

function renderSelectOptions(selectEl, options, currentValue) {
  const list = Array.isArray(options) ? [...options] : [];
  if (currentValue && !list.includes(currentValue)) {
    list.unshift(currentValue);
  }
  const sig = list.join('|');
  if (selectEl.dataset.optionsSig === sig) {
    if (currentValue && selectEl.value !== currentValue) {
      selectEl.value = currentValue;
    }
    return;
  }
  selectEl.dataset.optionsSig = sig;
  selectEl.innerHTML = '';
  for (const val of list) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val;
    selectEl.appendChild(opt);
  }
  if (currentValue) {
    selectEl.value = currentValue;
  }
}

function renderCheckpointOptions(modeState) {
  const checkpoints = store.status.models.checkpoints || [];
  const names = checkpoints.map((c) => c.name);
  if (names.length) {
    // If saved/imported checkpoint isn't installed locally, auto-select a real local checkpoint!
    if (!modeState.checkpoint || !names.includes(modeState.checkpoint)) {
      const preferred =
        checkpoints.find((c) => c.recommended)?.name ||
        checkpoints.find((c) => c.arch === 'sdxl_illustrious')?.name ||
        names[0];
      modeState.checkpoint = preferred;
      savePersistedState(store);
    }
  } else if (modeState.checkpoint) {
    names.unshift(modeState.checkpoint);
  }

  const sig = names.join('|');
  const targetVal = modeState.checkpoint || names[0] || '';
  if (els.paramCheckpoint.dataset.optionsSig === sig) {
    if (targetVal && els.paramCheckpoint.value !== targetVal) {
      els.paramCheckpoint.value = targetVal;
    }
    return;
  }
  els.paramCheckpoint.dataset.optionsSig = sig;
  els.paramCheckpoint.innerHTML = '';

  if (!names.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '未检测到 SDXL 底模';
    els.paramCheckpoint.appendChild(opt);
    return;
  }

  for (const name of names) {
    const meta = checkpoints.find((c) => c.name === name);
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = meta?.display_name || name.replace(/\.(safetensors|ckpt)$/i, '');
    els.paramCheckpoint.appendChild(opt);
  }
  els.paramCheckpoint.value = targetVal;
}

function updateSummaryChips() {
  const modeState = store.modes[store.activeMode];
  els.paramsSummaryChip.textContent = `${modeState.width} × ${modeState.height} · ${modeState.steps}步`;
  els.advancedPreviewText.textContent = `${modeState.sampler} · ${modeState.scheduler} · CFG ${Number(
    modeState.cfg
  ).toFixed(1)}`;
}

function renderAspectPills() {
  const cfg = MODE_CONFIG[store.activeMode];
  const modeState = store.modes[store.activeMode];
  els.aspectPills.innerHTML = '';

  const frag = document.createDocumentFragment();
  for (const preset of cfg.aspectPresets) {
    const isActive =
      Number(modeState.width) === preset.width &&
      Number(modeState.height) === preset.height;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = isActive ? 'aspect-pill is-active' : 'aspect-pill';
    btn.dataset.width = String(preset.width);
    btn.dataset.height = String(preset.height);

    const name = document.createElement('span');
    name.className = 'aspect-name';
    name.textContent = preset.label;

    const dim = document.createElement('span');
    dim.className = 'aspect-dim';
    dim.textContent = `${preset.width}×${preset.height}`;

    btn.appendChild(name);
    btn.appendChild(dim);
    frag.appendChild(btn);
  }
  els.aspectPills.appendChild(frag);
}

function renderSeedControls() {
  const modeState = store.modes[store.activeMode];
  const isFixed = modeState.seedMode === 'fixed';

  els.seedModeButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.seedMode === modeState.seedMode);
  });

  els.seedInput.disabled = !isFixed;
  els.seedInput.value = isFixed && modeState.seed > 0 ? String(modeState.seed) : '';
  els.seedInput.placeholder = isFixed ? '输入数字种子' : '随机';
}

function updateLoraActiveBadge(loras) {
  const enabledCount = loras.filter((l) => l.enabled && l.strength > 0).length;
  els.loraActiveCount.textContent = `已启用 ${enabledCount}`;
}

function renderLoraList() {
  const mode = store.activeMode;
  const loras = getModeLoras(store, mode);
  updateLoraActiveBadge(loras);
  els.loraList.innerHTML = '';

  if (!loras.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-hint';
    empty.textContent =
      mode === 'wai'
        ? '当前暂无已安装的 SDXL / Illustrious LoRA（不影响底模直出）'
        : '当前架构暂无已安装的 LoRA';
    els.loraList.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const lora of loras) {
    const row = document.createElement('div');
    row.className = lora.enabled ? 'lora-item is-enabled' : 'lora-item';
    row.dataset.loraName = lora.name;
    if (lora.description) {
      row.title = lora.description;
    }

    const top = document.createElement('div');
    top.className = 'lora-top';

    const switchLabel = document.createElement('label');
    switchLabel.className = 'aster-switch';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'lora-toggle';
    checkbox.checked = lora.enabled;
    const track = document.createElement('span');
    track.className = 'switch-track';
    const thumb = document.createElement('span');
    thumb.className = 'switch-thumb';
    track.appendChild(thumb);
    switchLabel.appendChild(checkbox);
    switchLabel.appendChild(track);

    const meta = document.createElement('div');
    meta.className = 'lora-meta';
    const nameEl = document.createElement('span');
    nameEl.className = 'lora-name';
    nameEl.textContent = lora.displayName;
    meta.appendChild(nameEl);

    if (lora.trigger) {
      const trigEl = document.createElement('span');
      trigEl.className = 'lora-trigger';
      trigEl.textContent = lora.trigger;
      meta.appendChild(trigEl);
    }

    const valPill = document.createElement('span');
    valPill.className = 'lora-val-pill';
    valPill.textContent = Number(lora.strength).toFixed(2);

    top.appendChild(switchLabel);
    top.appendChild(meta);
    top.appendChild(valPill);

    const sliderRow = document.createElement('div');
    sliderRow.className = 'lora-slider-row';
    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'aster-range lora-slider';
    range.min = '0';
    range.max = '1.5';
    range.step = '0.02';
    range.value = String(lora.strength);
    updateRangeFill(range);
    sliderRow.appendChild(range);

    row.appendChild(top);
    row.appendChild(sliderRow);
    frag.appendChild(row);
  }

  els.loraList.appendChild(frag);
}

function renderModeUI() {
  const mode = store.activeMode;
  const cfg = MODE_CONFIG[mode];
  const modeState = store.modes[mode];

  els.html.setAttribute('data-mode', mode);
  els.modeButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.mode === mode);
  });

  els.promptModeHint.textContent =
    mode === 'krea2' ? '自然语言叙事' : 'Danbooru 标签模式';
  els.positivePrompt.placeholder = cfg.placeholder;
  els.positivePrompt.value = modeState.positive || '';
  els.negativePrompt.placeholder = cfg.negativePlaceholder || '';
  els.negativePrompt.value = modeState.negative || '';
  resetPromptSelections();
  els.autocompleteSpacesToggle.checked = store.autocompleteSpaces;

  if (!store.stage.currentItem && !store.generation.isGenerating) {
    els.stageEmptySub.textContent =
      mode === 'krea2'
        ? 'Krea 2 电影叙事模式已就绪，在上方创作台输入描述后点击「开始生成」'
        : 'WAI 全能标签模式已就绪，在上方创作台输入标签后点击「开始生成」';
  }

  renderAspectPills();
  renderSeedControls();

  els.paramWidth.value = String(modeState.width);
  els.paramHeight.value = String(modeState.height);
  els.paramSteps.value = String(modeState.steps);
  els.paramCfg.value = String(modeState.cfg);
  els.paramBatch.value = String(modeState.batch_size);
  renderSelectOptions(els.paramSampler, store.status.models.samplers, modeState.sampler);
  renderSelectOptions(els.paramScheduler, store.status.models.schedulers, modeState.scheduler);
  renderCheckpointOptions(modeState);
  updateSummaryChips();

  renderLoraList();
  applyPromptView(promptViewByMode[mode] || 'text');
  syncPromptChips();
  syncUndoRedoButtons();
  tagDrawer.updateClickHint();
  tagDrawer.syncChipStates();
}

function updateComfyStatusUI() {
  const st = store.status;
  const busyCount = (st.queue?.running || 0) + (st.queue?.pending || 0);

  if (st.comfy_starting) {
    els.comfyStatusBtn.dataset.state = 'starting';
    els.comfyStatusLabel.textContent = 'ComfyUI 启动中…';
    els.comfyStatusMeta.textContent = '请稍候';
    els.comfyStatusBtn.title = 'ComfyUI 正在启动中';
    return;
  }

  if (st.comfy_online) {
    const isBusy = busyCount > 0 || store.generation.isGenerating;
    els.comfyStatusBtn.dataset.state = isBusy ? 'busy' : 'online';
    els.comfyStatusLabel.textContent = isBusy ? 'ComfyUI 运行中' : 'ComfyUI 就绪';

    if (st.system?.vram_total_mb) {
      const usedG = (st.system.vram_used_mb / 1024).toFixed(1);
      const totalG = (st.system.vram_total_mb / 1024).toFixed(1);
      els.comfyStatusMeta.textContent =
        busyCount > 0 ? `队列 ${busyCount} · VRAM ${usedG}/${totalG}G` : `VRAM ${usedG}/${totalG}G`;
    } else {
      els.comfyStatusMeta.textContent = busyCount > 0 ? `队列 ${busyCount}` : '点击关闭释放显存';
    }
    els.comfyStatusBtn.title = '点击关闭 ComfyUI 以释放显存';
    return;
  }

  els.comfyStatusBtn.dataset.state = 'offline';
  els.comfyStatusLabel.textContent = 'ComfyUI 未启动';
  els.comfyStatusMeta.textContent = '点击启动';
  els.comfyStatusBtn.title = '点击启动 ComfyUI 推理引擎';
}

function setGeneratingUI(active) {
  store.generation.isGenerating = active;
  els.generateBtn.disabled = active;
  els.generateBtn.classList.toggle('is-loading', active);
  els.generateBtnText.textContent = active ? '生成中…' : '开始生成';
  els.interruptBtn.classList.toggle('is-hidden', !active);
  els.interruptBtn.disabled = false;
  updateComfyStatusUI();
}

const gallery = createGallery({
  store,
  els: {
    progressWrap: els.stageProgress,
    progressFill: els.stageProgressFill,
    progressPill: els.stageProgressPill,
    composeProgress: els.composeProgress,
    composeProgressFill: els.composeProgressFill,
    composeProgressText: els.composeProgressText,
    stageEmpty: els.stageEmpty,
    stageImage: els.stageImage,
    stageActions: els.stageActions,
    metaText: els.stageMetaText,
    reuseBtn: els.actionReuseBtn,
    lockSeedBtn: els.actionLockSeedBtn,
    flipBtn: els.actionFlipBtn,
    archiveBtn: els.actionArchiveBtn,
    downloadBtn: els.actionDownloadBtn,
    deleteBtn: els.actionDeleteBtn,
    historyCount: els.historyCount,
    historyViewButtons: els.historyViewButtons,
    historyBatchToggle: els.historyBatchToggle,
    openOutputBtn: els.openOutputBtn,
    historyBatchBar: els.historyBatchBar,
    batchSelectAllBtn: els.batchSelectAllBtn,
    batchSelectedCount: els.batchSelectedCount,
    batchArchiveBtn: els.batchArchiveBtn,
    batchDeleteBtn: els.batchDeleteBtn,
    batchCancelBtn: els.batchCancelBtn,
    historyList: els.historyList,
  },
  onReuseParams(item) {
    const mode = applyHistoryItemParams(store, item);
    if (!mode) return;
    commitPromptHistorySnapshot(mode);
    renderModeUI();
    scrollToPage('page-compose');
    showToast(`已复用 ${MODE_CONFIG[mode].shortLabel} 生成参数`, 'success');
  },
  onLockSeed(seed) {
    const num = Number(seed);
    if (!Number.isFinite(num) || num <= 0) return;
    const modeState = store.modes[store.activeMode];
    modeState.seedMode = 'fixed';
    modeState.seed = num;
    savePersistedState(store);
    renderSeedControls();
    showToast(`已锁定种子：${num}`, 'success');
  },
  showToast,
});

const positiveChips = createPromptChips({
  containerEl: els.positiveChipsTray,
  countEl: els.positiveChipCount,
  variant: 'positive',
  getText: () => store.modes[store.activeMode].positive || '',
  onChange(nextText, selStart, selEnd) {
    commitPromptHistorySnapshot(store.activeMode);
    store.modes[store.activeMode].positive = nextText;
    els.positivePrompt.value = nextText;
    promptSelection.positive = { start: selStart, end: selEnd };
    commitPromptHistorySnapshot(store.activeMode);
    savePersistedState(store);
    tagDrawer.syncChipStates();
  },
  onSelectPosition(start, end) {
    promptSelection.positive = { start, end };
    try {
      els.positivePrompt.setSelectionRange(start, end);
    } catch {
      // Ignore if textarea hidden.
    }
  },
  onChipDragStart: () => tagDrawer.enterCustomDropMode(),
  onChipDragMove: ({ clientX, clientY }) => tagDrawer.updateCustomDropHover(clientX, clientY),
  onChipDragEnd: ({ clientX, clientY, tag, label, weight, committed }) => {
    if (!committed) {
      tagDrawer.exitCustomDropMode();
      return false;
    }
    return tagDrawer.handleCustomDrop(clientX, clientY, { tag, label, weight });
  },
});

const negativeChips = createPromptChips({
  containerEl: els.negativeChipsTray,
  countEl: els.negativeChipCount,
  variant: 'negative',
  getText: () => store.modes[store.activeMode].negative || '',
  onChange(nextText, selStart, selEnd) {
    commitPromptHistorySnapshot(store.activeMode);
    store.modes[store.activeMode].negative = nextText;
    els.negativePrompt.value = nextText;
    promptSelection.negative = { start: selStart, end: selEnd };
    commitPromptHistorySnapshot(store.activeMode);
    savePersistedState(store);
    tagDrawer.syncChipStates();
  },
  onSelectPosition(start, end) {
    promptSelection.negative = { start, end };
    try {
      els.negativePrompt.setSelectionRange(start, end);
    } catch {
      // Ignore if textarea hidden.
    }
  },
  onChipDragStart: () => tagDrawer.enterCustomDropMode(),
  onChipDragMove: ({ clientX, clientY }) => tagDrawer.updateCustomDropHover(clientX, clientY),
  onChipDragEnd: ({ clientX, clientY, tag, label, weight, committed }) => {
    if (!committed) {
      tagDrawer.exitCustomDropMode();
      return false;
    }
    return tagDrawer.handleCustomDrop(clientX, clientY, { tag, label, weight });
  },
});

function isPointInsideEl(el, x, y) {
  if (!el || el.classList.contains('is-hidden')) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

function clearLibraryExternalDropVisuals() {
  positiveChips.clearExternalDrop();
  negativeChips.clearExternalDrop();
  els.positivePrompt?.classList.remove('is-drop-target');
  els.negativePrompt?.classList.remove('is-drop-target');
}

const tagDrawer = createTagDrawer({
  store,
  els: {
    drawer: els.tagDrawer,
    searchInput: els.drawerSearchInput,
    totalBadge: els.drawerTotalBadge,
    clickHint: els.drawerClickHint,
    customDropBanner: els.customDropBanner,
    rail: els.drawerRail,
    subrail: els.drawerSubrail,
    customToolbar: els.customToolbar,
    content: els.drawerContent,
  },
  getPositiveSelection: () => promptSelection.positive,
  getNegativeSelection: () => promptSelection.negative,
  getPositiveInsertIndex: () =>
    promptViewByMode[store.activeMode] === 'chips' ? positiveChips.getInsertIndex() : null,
  getNegativeInsertIndex: () =>
    promptViewByMode[store.activeMode] === 'chips' ? negativeChips.getInsertIndex() : null,
  onPositiveUpdated(nextText, selStart, selEnd, nextInsertIndex = null) {
    commitPromptHistorySnapshot(store.activeMode);
    store.modes[store.activeMode].positive = nextText;
    els.positivePrompt.value = nextText;
    if (Number.isInteger(selStart) && Number.isInteger(selEnd)) {
      promptSelection.positive = { start: selStart, end: selEnd };
      try {
        els.positivePrompt.setSelectionRange(selStart, selEnd);
      } catch {
        // Ignore if textarea hidden.
      }
    }
    commitPromptHistorySnapshot(store.activeMode);
    savePersistedState(store);
    positiveChips.syncFromText(nextText, { explicitInsertIndex: nextInsertIndex });
  },
  onNegativeUpdated(nextText, selStart, selEnd, nextInsertIndex = null) {
    commitPromptHistorySnapshot(store.activeMode);
    store.modes[store.activeMode].negative = nextText;
    els.negativePrompt.value = nextText;
    if (Number.isInteger(selStart) && Number.isInteger(selEnd)) {
      promptSelection.negative = { start: selStart, end: selEnd };
      try {
        els.negativePrompt.setSelectionRange(selStart, selEnd);
      } catch {
        // Ignore if textarea hidden.
      }
    }
    commitPromptHistorySnapshot(store.activeMode);
    savePersistedState(store);
    negativeChips.syncFromText(nextText, { explicitInsertIndex: nextInsertIndex });
  },
  onCategoriesLoaded: seedTranslationsFromSixGod,
  onExternalDragMove({ clientX, clientY, widthPx }) {
    const isChips = promptViewByMode[store.activeMode] === 'chips';
    if (isChips) {
      els.positivePrompt?.classList.remove('is-drop-target');
      els.negativePrompt?.classList.remove('is-drop-target');
      positiveChips.previewExternalDrop(clientX, clientY, widthPx);
      if (store.activeMode === 'wai') {
        negativeChips.previewExternalDrop(clientX, clientY, widthPx);
      }
    } else {
      positiveChips.clearExternalDrop();
      negativeChips.clearExternalDrop();
      els.positivePrompt?.classList.toggle(
        'is-drop-target',
        isPointInsideEl(els.positivePrompt, clientX, clientY)
      );
      els.negativePrompt?.classList.toggle(
        'is-drop-target',
        store.activeMode === 'wai' && isPointInsideEl(els.negativePrompt, clientX, clientY)
      );
    }
  },
  onExternalDragDrop({ clientX, clientY, tag, label, weight }) {
    const isChips = promptViewByMode[store.activeMode] === 'chips';
    const modeState = store.modes[store.activeMode];
    const useSpaces = store.autocompleteSpaces;
    const weightNote = Math.abs((weight || 1.0) - 1.0) >= 0.001 ? ` (${Number(weight).toFixed(1)})` : '';

    if (isChips) {
      const posSlot = positiveChips.previewExternalDrop(clientX, clientY);
      const negSlot =
        store.activeMode === 'wai' ? negativeChips.previewExternalDrop(clientX, clientY) : null;
      clearLibraryExternalDropVisuals();

      if (posSlot !== null) {
        commitPromptHistorySnapshot(store.activeMode);
        const next = applyWeightedTagAtCursor(modeState.positive, tag, weight, {
          useSpaces,
          insertIndex: posSlot,
        });
        modeState.positive = next.text;
        els.positivePrompt.value = next.text;
        promptSelection.positive = { start: next.selectionStart, end: next.selectionEnd };
        commitPromptHistorySnapshot(store.activeMode);
        savePersistedState(store);
        positiveChips.syncFromText(next.text, { explicitInsertIndex: next.insertIndex });
        tagDrawer.syncChipStates();
        showToast(`已拖入正向：${label}${weightNote}`, 'success', 1800);
        return true;
      }

      if (negSlot !== null) {
        commitPromptHistorySnapshot(store.activeMode);
        const next = applyWeightedTagAtCursor(modeState.negative, tag, weight, {
          useSpaces,
          insertIndex: negSlot,
        });
        modeState.negative = next.text;
        els.negativePrompt.value = next.text;
        promptSelection.negative = { start: next.selectionStart, end: next.selectionEnd };
        commitPromptHistorySnapshot(store.activeMode);
        savePersistedState(store);
        negativeChips.syncFromText(next.text, { explicitInsertIndex: next.insertIndex });
        tagDrawer.syncChipStates();
        showToast(`已拖入负向：${label}${weightNote}`, 'info', 1800);
        return true;
      }
      return false;
    }

    const overPos = isPointInsideEl(els.positivePrompt, clientX, clientY);
    const overNeg =
      store.activeMode === 'wai' && isPointInsideEl(els.negativePrompt, clientX, clientY);
    clearLibraryExternalDropVisuals();

    if (overPos) {
      commitPromptHistorySnapshot(store.activeMode);
      const sel = promptSelection.positive;
      const next = applyWeightedTagAtCursor(modeState.positive, tag, weight, {
        useSpaces,
        selectionStart: sel?.start,
        selectionEnd: sel?.end,
      });
      modeState.positive = next.text;
      els.positivePrompt.value = next.text;
      promptSelection.positive = { start: next.selectionStart, end: next.selectionEnd };
      commitPromptHistorySnapshot(store.activeMode);
      savePersistedState(store);
      positiveChips.syncFromText(next.text);
      tagDrawer.syncChipStates();
      showToast(`已拖入正向：${label}${weightNote}`, 'success', 1800);
      return true;
    }

    if (overNeg) {
      commitPromptHistorySnapshot(store.activeMode);
      const sel = promptSelection.negative;
      const next = applyWeightedTagAtCursor(modeState.negative, tag, weight, {
        useSpaces,
        selectionStart: sel?.start,
        selectionEnd: sel?.end,
      });
      modeState.negative = next.text;
      els.negativePrompt.value = next.text;
      promptSelection.negative = { start: next.selectionStart, end: next.selectionEnd };
      commitPromptHistorySnapshot(store.activeMode);
      savePersistedState(store);
      negativeChips.syncFromText(next.text);
      tagDrawer.syncChipStates();
      showToast(`已拖入负向：${label}${weightNote}`, 'info', 1800);
      return true;
    }

    return false;
  },
  onExternalDragCancel: clearLibraryExternalDropVisuals,
  showToast,
});

const autocomplete = createAutocomplete({
  textareas: [els.positivePrompt, els.negativePrompt],
  popupEl: els.autocompletePopup,
  getMode: () => store.activeMode,
  getUseSpaces: () => store.autocompleteSpaces,
  onValueChange(textarea) {
    const modeState = store.modes[store.activeMode];
    if (textarea === els.positivePrompt) {
      modeState.positive = textarea.value;
      syncSelectionFromTextarea('positive', textarea);
      positiveChips.syncFromText(textarea.value);
    } else if (textarea === els.negativePrompt) {
      modeState.negative = textarea.value;
      syncSelectionFromTextarea('negative', textarea);
      negativeChips.syncFromText(textarea.value);
    }
    commitPromptHistorySnapshot(store.activeMode);
    savePersistedState(store);
    tagDrawer.syncChipStates();
  },
});

async function refreshStatus() {
  try {
    const prevLoraSig = getModeLoras(store)
      .map((l) => `${l.name}:${l.trigger || ''}`)
      .join('|');
    const data = await fetchStatus();
    const prevOnline = store.status.comfy_online;
    updateStatusFromApi(store, data);
    updateComfyStatusUI();

    renderSelectOptions(
      els.paramSampler,
      store.status.models.samplers,
      store.modes[store.activeMode].sampler
    );
    renderSelectOptions(
      els.paramScheduler,
      store.status.models.schedulers,
      store.modes[store.activeMode].scheduler
    );
    renderCheckpointOptions(store.modes[store.activeMode]);

    const nextLoraSig = getModeLoras(store)
      .map((l) => `${l.name}:${l.trigger || ''}`)
      .join('|');
    if (nextLoraSig !== prevLoraSig || !els.loraList.children.length) {
      renderLoraList();
    }

    if (!prevOnline && store.status.comfy_online) {
      showToast('ComfyUI 已连接就绪', 'success', 2200);
    }
  } catch {
    // Keep existing status quietly if transient poll fails.
  } finally {
    scheduleStatusPoll();
  }
}

function scheduleStatusPoll() {
  clearTimeout(statusPollTimer);
  const delay = store.status.comfy_starting ? 2000 : 6000;
  statusPollTimer = setTimeout(refreshStatus, delay);
}

async function handleGenerate() {
  if (store.generation.isGenerating) return;
  autocomplete.close();

  const mode = store.activeMode;
  const modeState = store.modes[mode];
  const loras = getModeLoras(store, mode);
  const hasTriggerLora = loras.some((l) => l.enabled && l.strength > 0 && l.trigger);

  if (!modeState.positive.trim() && !hasTriggerLora) {
    showToast('请输入提示词后再开始生成', 'warning');
    if (promptViewByMode[mode] === 'chips' && els.positiveChipInput) {
      els.positiveChipInput.focus();
    } else {
      els.positivePrompt.focus();
    }
    return;
  }

  if (!store.status.comfy_online) {
    showToast('ComfyUI 尚未启动，请先点击右上角「ComfyUI 未启动」启动引擎', 'warning', 4200);
    return;
  }

  const resolvedSeed =
    modeState.seedMode === 'fixed' && Number(modeState.seed) > 0
      ? Math.round(Number(modeState.seed))
      : -1;

  const payload = {
    mode,
    positive: modeState.positive,
    negative: mode === 'wai' ? modeState.negative : '',
    width: Number(modeState.width),
    height: Number(modeState.height),
    steps: Number(modeState.steps),
    cfg: Number(modeState.cfg),
    sampler: modeState.sampler,
    scheduler: modeState.scheduler,
    seed: resolvedSeed,
    batch_size: Number(modeState.batch_size) || 1,
    checkpoint: mode === 'wai' ? modeState.checkpoint || null : null,
    loras: loras.map((l) => ({
      name: l.name,
      strength: Number(l.strength),
      trigger: l.trigger || '',
      active: Boolean(l.enabled),
    })),
  };

  store.generation.promptId = null;
  store.generation.maxSteps = payload.steps;
  setGalleryUnread(false);
  setGeneratingUI(true);
  gallery.setProgress({ visible: true, percent: 3, text: '提交生成任务…' });

  try {
    const res = await submitGenerate(payload);
    store.generation.promptId = res.prompt_id;
    lastSubmissionParams = res.params || { ...payload, seed: res.seed };
    els.stageMetaText.textContent = `${MODE_CONFIG[mode].shortLabel} · ${payload.width}×${payload.height} · Seed ${res.seed} · 队列执行中`;
    gallery.setProgress({
      visible: true,
      percent: 6,
      text: `准备采样 (${payload.steps} 步)…`,
    });
  } catch (err) {
    setGeneratingUI(false);
    gallery.setProgress({ visible: false });
    showToast(err?.message || '提交生成任务失败', 'error', 4500);
  }
}

function handleWsEvent(type, data) {
  const activePromptId = store.generation.promptId;
  const matchesCurrent =
    !data.prompt_id || !activePromptId || data.prompt_id === activePromptId;

  if (type === 'bridge_status') {
    const online = Boolean(data.comfy_online);
    const becameOnline = !store.status.comfy_online && online;
    const lostWhileGenerating = store.generation.isGenerating && !online;
    store.status.comfy_online = online;
    if (online) {
      store.status.comfy_starting = false;
    }
    store.status.queue = {
      running: Number(data.queue_running || 0),
      pending: Number(data.queue_pending || 0),
    };
    if (lostWhileGenerating) {
      setGeneratingUI(false);
      gallery.setProgress({ visible: false });
      gallery.restoreAfterAbort();
      showToast('ComfyUI 连接已断开，生成已终止', 'warning', 4000);
    } else {
      updateComfyStatusUI();
    }
    if (becameOnline) {
      refreshStatus();
    }
    return;
  }

  if (type === 'status') {
    store.status.queue = {
      running: Number(data.queue_running ?? store.status.queue.running ?? 0),
      pending: Number(data.queue_pending ?? store.status.queue.pending ?? 0),
    };
    updateComfyStatusUI();
    return;
  }

  if (type === 'execution_start' && matchesCurrent && store.generation.isGenerating) {
    gallery.setProgress({ visible: true, percent: 8, text: '加载模型与编码提示词…' });
    return;
  }

  if (type === 'executing' && matchesCurrent && store.generation.isGenerating) {
    if (data.node === null && activePromptId && data.prompt_id === activePromptId) {
      setGeneratingUI(false);
      gallery.setProgress({ visible: false });
      gallery.loadHistory();
    } else if (data.node) {
      gallery.setProgress({
        visible: true,
        percent: Math.max(10, parseFloat(els.stageProgressFill.style.width) || 10),
        text: `执行节点 #${data.node}…`,
      });
    }
    return;
  }

  if (type === 'progress' && matchesCurrent && store.generation.isGenerating) {
    const val = Number(data.value || 0);
    const max = Number(data.max || store.generation.maxSteps || 1);
    const pct = typeof data.percent === 'number' ? data.percent : (val / Math.max(1, max)) * 100;
    gallery.setProgress({
      visible: true,
      percent: pct,
      text: `Step ${val} / ${max}`,
    });
    return;
  }

  if (type === 'preview' && matchesCurrent && store.generation.isGenerating) {
    gallery.showLivePreview(data.data_url);
    return;
  }

  if (type === 'executed' && matchesCurrent && Array.isArray(data.images) && data.images.length) {
    const syntheticItem = {
      prompt_id: data.prompt_id || activePromptId,
      mode: lastSubmissionParams?.mode || store.activeMode,
      params: lastSubmissionParams || store.modes[store.activeMode],
      images: data.images,
      archived: false,
    };
    gallery.showStageItem(syntheticItem, data.images[0]);
    gallery.loadHistory();
    return;
  }

  if (type === 'execution_success' && matchesCurrent && store.generation.isGenerating) {
    setGeneratingUI(false);
    gallery.setProgress({ visible: false });
    gallery.loadHistory();
    const galleryTop = els.pageGallery?.getBoundingClientRect().top ?? 9999;
    if (galleryTop > window.innerHeight * 0.5) {
      setGalleryUnread(true);
    }
    showToast('图像生成完成 · 下滑即可查看', 'success', 2600);
    return;
  }

  if (type === 'execution_interrupted' && matchesCurrent && store.generation.isGenerating) {
    setGeneratingUI(false);
    gallery.setProgress({ visible: false });
    gallery.restoreAfterAbort();
    showToast('已中断当前生成', 'warning', 2500);
    return;
  }

  if (type === 'execution_error' && matchesCurrent && store.generation.isGenerating) {
    setGeneratingUI(false);
    gallery.setProgress({ visible: false });
    gallery.restoreAfterAbort();
    showToast(`生成失败：${data.message || '执行节点出错'}`, 'error', 5200);
  }
}

function setupScrollSpy() {
  if (!els.pageCompose || !els.pageGallery || !('IntersectionObserver' in window)) return;
  const setActiveNav = (activeId) => {
    els.navComposeBtn?.classList.toggle('is-active', activeId === 'page-compose');
    els.navGalleryBtn?.classList.toggle('is-active', activeId === 'page-gallery');
    if (activeId === 'page-gallery') {
      setGalleryUnread(false);
    }
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.45) {
          setActiveNav(entry.target.id);
        }
      }
    },
    { threshold: [0.45, 0.7] }
  );
  observer.observe(els.pageCompose);
  observer.observe(els.pageGallery);
}

function bindChipQuickAdd(inputEl, targetKey) {
  if (!inputEl) return;
  inputEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const raw = inputEl.value.trim();
    if (!raw) return;

    const modeState = store.modes[store.activeMode];
    const currentText = targetKey === 'negative' ? modeState.negative : modeState.positive;
    const sel = promptSelection[targetKey];
    const insertIdx =
      targetKey === 'negative' ? negativeChips.getInsertIndex() : positiveChips.getInsertIndex();
    const next = applyWeightedTagAtCursor(currentText, raw, 1.0, {
      useSpaces: store.autocompleteSpaces,
      selectionStart: sel?.start,
      selectionEnd: sel?.end,
      insertIndex: insertIdx,
    });

    if (targetKey === 'negative') {
      modeState.negative = next.text;
      els.negativePrompt.value = next.text;
      promptSelection.negative = { start: next.selectionStart, end: next.selectionEnd };
      negativeChips.syncFromText(next.text, { explicitInsertIndex: next.insertIndex });
    } else {
      modeState.positive = next.text;
      els.positivePrompt.value = next.text;
      promptSelection.positive = { start: next.selectionStart, end: next.selectionEnd };
      positiveChips.syncFromText(next.text, { explicitInsertIndex: next.insertIndex });
    }
    inputEl.value = '';
    commitPromptHistorySnapshot(store.activeMode);
    savePersistedState(store);
    tagDrawer.syncChipStates();
  });
}

// --------------------------------------------------------------------------
// Global Drag-and-Drop ComfyUI PNG -> Confirmation Modal -> Reuse Parameters
// --------------------------------------------------------------------------
let pendingImportParams = null;
let pendingImportThumbUrl = null;
let fileDragCounter = 0;

function closeImportModal() {
  pendingImportParams = null;
  if (pendingImportThumbUrl) {
    URL.revokeObjectURL(pendingImportThumbUrl);
    pendingImportThumbUrl = null;
  }
  els.importMetaModal?.classList.add('is-hidden');
}

function openImportModal(file, parsedParams) {
  closeImportModal();
  pendingImportParams = parsedParams;
  if (file) {
    pendingImportThumbUrl = URL.createObjectURL(file);
    if (els.importMetaThumb) {
      els.importMetaThumb.src = pendingImportThumbUrl;
      els.importMetaThumb.classList.remove('is-hidden');
    }
  } else if (els.importMetaThumb) {
    els.importMetaThumb.classList.add('is-hidden');
  }

  const p = parsedParams || {};
  const modeLabel = MODE_CONFIG[p.mode]?.label || p.mode || 'WAI';
  const loraList = Array.isArray(p.loras) && p.loras.length
    ? p.loras.map((l) => `${String(l.name).replace(/\.(safetensors|ckpt)$/i, '')}(${l.strength})`).join(', ')
    : '无';

  const kvPairs = [
    ['模式', modeLabel],
    ['尺寸', p.width && p.height ? `${p.width} × ${p.height}` : '保持当前'],
    ['Seed', p.seed ? String(p.seed) : '随机'],
    ['步数 / CFG', `${p.steps ?? '-'} 步 / CFG ${p.cfg ?? '-'}`],
    ['采样 / 调度', `${p.sampler || '-'} · ${p.scheduler || '-'}`],
    ['LoRA', loraList],
  ];

  if (els.importMetaGrid) {
    els.importMetaGrid.innerHTML = '';
    for (const [k, v] of kvPairs) {
      const box = document.createElement('div');
      box.className = 'import-meta-kv';
      const kEl = document.createElement('span');
      kEl.className = 'import-meta-k';
      kEl.textContent = k;
      const vEl = document.createElement('span');
      vEl.className = 'import-meta-v';
      vEl.textContent = v;
      vEl.title = v;
      box.appendChild(kEl);
      box.appendChild(vEl);
      els.importMetaGrid.appendChild(box);
    }
  }

  if (els.importMetaPositive) {
    els.importMetaPositive.textContent = p.positive || '（空）';
  }
  if (els.importMetaNegWrap && els.importMetaNegative) {
    const hasNeg = Boolean(p.negative && p.negative.trim());
    els.importMetaNegWrap.classList.toggle('is-hidden', !hasNeg);
    els.importMetaNegative.textContent = p.negative || '';
  }

  els.importMetaModal?.classList.remove('is-hidden');
}

function setupImageDropImport() {
  const isFileDrag = (e) => {
    const types = e.dataTransfer?.types;
    return Boolean(types && Array.from(types).includes('Files'));
  };

  window.addEventListener('dragenter', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    fileDragCounter += 1;
    els.imageDropOverlay?.classList.remove('is-hidden');
  });

  window.addEventListener('dragover', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (e) => {
    if (!isFileDrag(e)) return;
    fileDragCounter = Math.max(0, fileDragCounter - 1);
    if (fileDragCounter === 0) {
      els.imageDropOverlay?.classList.add('is-hidden');
    }
  });

  window.addEventListener('drop', async (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    fileDragCounter = 0;
    els.imageDropOverlay?.classList.add('is-hidden');

    const files = Array.from(e.dataTransfer?.files || []);
    const imgFile = files.find(
      (f) =>
        (f.type && f.type.startsWith('image/')) ||
        /\.(png|webp|jpg|jpeg)$/i.test(f.name || '')
    );
    if (!imgFile) {
      showToast('请拖入 ComfyUI 生成的 PNG / WebP 图片文件', 'warning');
      return;
    }

    try {
      const res = await parseImageMetadata(imgFile);
      if (res?.params) {
        openImportModal(imgFile, res.params);
      } else {
        showToast('未在图片中找到可用的生成参数', 'warning');
      }
    } catch (err) {
      showToast(err?.message || '解析图片元数据失败', 'error', 4200);
    }
  });

  els.importMetaClose?.addEventListener('click', closeImportModal);
  els.importMetaCancel?.addEventListener('click', closeImportModal);
  els.importMetaModal?.addEventListener('click', (e) => {
    if (e.target === els.importMetaModal) closeImportModal();
  });
  els.importMetaConfirm?.addEventListener('click', () => {
    if (!pendingImportParams) return;
    const params = pendingImportParams;
    closeImportModal();
    const mode = applyHistoryItemParams(store, { params });
    if (mode) {
      commitPromptHistorySnapshot(mode);
      renderModeUI();
      scrollToPage('page-compose');
      showToast(`已从图片复用 ${MODE_CONFIG[mode].shortLabel} 生成参数`, 'success', 2600);
    }
  });
}

function bindEvents() {
  els.themeToggleBtn.addEventListener('click', () => {
    applyTheme(store.theme === 'dark' ? 'light' : 'dark');
  });

  els.navComposeBtn?.addEventListener('click', () => scrollToPage('page-compose'));
  els.navGalleryBtn?.addEventListener('click', () => scrollToPage('page-gallery'));
  els.jumpGalleryBtn?.addEventListener('click', () => scrollToPage('page-gallery'));
  els.backToComposeBtn?.addEventListener('click', () => scrollToPage('page-compose'));

  els.promptUndoBtn?.addEventListener('click', () => {
    if (undoPrompt()) showToast('已撤销提示词改动', 'info', 1400);
  });
  els.promptRedoBtn?.addEventListener('click', () => {
    if (redoPrompt()) showToast('已重做提示词改动', 'info', 1400);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.importMetaModal && !els.importMetaModal.classList.contains('is-hidden')) {
      closeImportModal();
      return;
    }

    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const active = document.activeElement;
    // Allow normal browser undo inside unrelated search/number/custom inputs
    const isForeignInput =
      active &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
      active !== els.positivePrompt &&
      active !== els.negativePrompt &&
      active !== els.positiveChipInput &&
      active !== els.negativeChipInput;
    if (isForeignInput) return;

    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undoPrompt();
    } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
      e.preventDefault();
      redoPrompt();
    }
  });

  els.promptViewButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyPromptView(btn.dataset.promptView);
    });
  });

  bindChipQuickAdd(els.positiveChipInput, 'positive');
  bindChipQuickAdd(els.negativeChipInput, 'negative');

  els.modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = btn.dataset.mode;
      if (nextMode !== 'krea2' && nextMode !== 'wai') return;
      if (nextMode === store.activeMode) return;
      autocomplete.close();
      store.activeMode = nextMode;
      savePersistedState(store);
      renderModeUI();
    });
  });

  els.comfyStatusBtn.addEventListener('click', async () => {
    if (comfyActionPending) return;
    if (store.status.comfy_starting) {
      showToast('ComfyUI 正在启动中，请稍候…', 'info');
      return;
    }

    comfyActionPending = true;
    try {
      if (store.status.comfy_online) {
        const res = await stopComfy();
        showToast(res?.message || 'ComfyUI 已停止', 'info');
        await refreshStatus();
      } else {
        store.status.comfy_starting = true;
        updateComfyStatusUI();
        const res = await startComfy();
        showToast(res?.message || '正在启动 ComfyUI…', 'info');
        scheduleStatusPoll();
      }
    } catch (err) {
      store.status.comfy_starting = false;
      updateComfyStatusUI();
      showToast(err?.message || '操作 ComfyUI 失败', 'error');
    } finally {
      comfyActionPending = false;
    }
  });

  els.positivePrompt.addEventListener('input', (e) => {
    store.modes[store.activeMode].positive = e.target.value;
    syncSelectionFromTextarea('positive', els.positivePrompt);
    scheduleTypingHistorySnapshot(store.activeMode);
    savePersistedState(store);
    positiveChips.syncFromText(e.target.value);
    tagDrawer.syncChipStates();
  });

  els.negativePrompt.addEventListener('input', (e) => {
    store.modes[store.activeMode].negative = e.target.value;
    syncSelectionFromTextarea('negative', els.negativePrompt);
    scheduleTypingHistorySnapshot(store.activeMode);
    savePersistedState(store);
    negativeChips.syncFromText(e.target.value);
    tagDrawer.syncChipStates();
  });

  els.positivePrompt.addEventListener('blur', () => commitPromptHistorySnapshot(store.activeMode));
  els.negativePrompt.addEventListener('blur', () => commitPromptHistorySnapshot(store.activeMode));

  ['keyup', 'mouseup', 'click', 'select', 'blur'].forEach((evtName) => {
    els.positivePrompt.addEventListener(evtName, () =>
      syncSelectionFromTextarea('positive', els.positivePrompt)
    );
    els.negativePrompt.addEventListener(evtName, () =>
      syncSelectionFromTextarea('negative', els.negativePrompt)
    );
  });

  [els.positivePrompt, els.negativePrompt].forEach((ta) => {
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleGenerate();
      }
    });
  });

  els.resetNegativeBtn.addEventListener('click', () => {
    store.modes.wai.negative = DEFAULT_WAI_NEGATIVE;
    if (store.activeMode === 'wai') {
      els.negativePrompt.value = DEFAULT_WAI_NEGATIVE;
      promptSelection.negative = {
        start: DEFAULT_WAI_NEGATIVE.length,
        end: DEFAULT_WAI_NEGATIVE.length,
      };
      negativeChips.syncFromText(DEFAULT_WAI_NEGATIVE);
      tagDrawer.syncChipStates();
    }
    commitPromptHistorySnapshot('wai');
    savePersistedState(store);
    showToast('已恢复默认质量负向标签', 'info', 2000);
  });

  els.autocompleteSpacesToggle.addEventListener('change', (e) => {
    store.autocompleteSpaces = Boolean(e.target.checked);
    savePersistedState(store);
    tagDrawer.rerenderChips();
  });

  els.aspectPills.addEventListener('click', (e) => {
    const pill = e.target.closest('.aspect-pill');
    if (!pill) return;
    const width = Number(pill.dataset.width);
    const height = Number(pill.dataset.height);
    if (!width || !height) return;

    const modeState = store.modes[store.activeMode];
    modeState.width = width;
    modeState.height = height;
    els.paramWidth.value = String(width);
    els.paramHeight.value = String(height);
    savePersistedState(store);
    renderAspectPills();
    updateSummaryChips();
  });

  els.seedModeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextSeedMode = btn.dataset.seedMode;
      const modeState = store.modes[store.activeMode];
      modeState.seedMode = nextSeedMode === 'fixed' ? 'fixed' : 'random';
      if (modeState.seedMode === 'fixed' && (!modeState.seed || modeState.seed <= 0)) {
        modeState.seed = generateRandomSeed();
      }
      savePersistedState(store);
      renderSeedControls();
    });
  });

  els.seedInput.addEventListener('change', (e) => {
    const val = Math.round(Number(e.target.value));
    const modeState = store.modes[store.activeMode];
    if (Number.isFinite(val) && val > 0) {
      modeState.seed = val;
      modeState.seedMode = 'fixed';
    } else {
      modeState.seed = generateRandomSeed();
    }
    savePersistedState(store);
    renderSeedControls();
  });

  els.seedRollBtn.addEventListener('click', () => {
    const modeState = store.modes[store.activeMode];
    modeState.seed = generateRandomSeed();
    modeState.seedMode = 'fixed';
    savePersistedState(store);
    renderSeedControls();
  });

  const bindNumericParam = (inputEl, key, { min, max, isFloat = false, syncAspect = false }) => {
    inputEl.addEventListener('change', () => {
      const modeState = store.modes[store.activeMode];
      let val = isFloat ? parseFloat(inputEl.value) : Math.round(Number(inputEl.value));
      if (!Number.isFinite(val)) {
        val = modeState[key];
      }
      val = Math.max(min, Math.min(max, val));
      modeState[key] = val;
      inputEl.value = String(val);
      savePersistedState(store);
      updateSummaryChips();
      if (syncAspect) renderAspectPills();
    });
  };

  bindNumericParam(els.paramWidth, 'width', { min: 256, max: 4096, syncAspect: true });
  bindNumericParam(els.paramHeight, 'height', { min: 256, max: 4096, syncAspect: true });
  bindNumericParam(els.paramSteps, 'steps', { min: 1, max: 150 });
  bindNumericParam(els.paramCfg, 'cfg', { min: 0, max: 30, isFloat: true });
  bindNumericParam(els.paramBatch, 'batch_size', { min: 1, max: 8 });

  els.paramSampler.addEventListener('change', (e) => {
    store.modes[store.activeMode].sampler = e.target.value;
    savePersistedState(store);
    updateSummaryChips();
  });

  els.paramScheduler.addEventListener('change', (e) => {
    store.modes[store.activeMode].scheduler = e.target.value;
    savePersistedState(store);
    updateSummaryChips();
  });

  els.paramCheckpoint.addEventListener('change', (e) => {
    store.modes[store.activeMode].checkpoint = e.target.value;
    savePersistedState(store);
  });

  els.loraList.addEventListener('change', (e) => {
    const toggle = e.target.closest('.lora-toggle');
    if (!toggle) return;
    const row = toggle.closest('.lora-item');
    const loraName = row?.dataset.loraName;
    if (!loraName) return;

    const modeState = store.modes[store.activeMode];
    const slider = row.querySelector('.lora-slider');
    const strength = Number(slider?.value || 0.7);
    const enabled = Boolean(toggle.checked);

    modeState.loras[loraName] = { enabled, strength };
    row.classList.toggle('is-enabled', enabled);
    savePersistedState(store);
    updateLoraActiveBadge(getModeLoras(store));
  });

  els.loraList.addEventListener('input', (e) => {
    const slider = e.target.closest('.lora-slider');
    if (!slider) return;
    const row = slider.closest('.lora-item');
    const loraName = row?.dataset.loraName;
    if (!loraName) return;

    const strength = parseFloat(slider.value);
    updateRangeFill(slider);
    const pill = row.querySelector('.lora-val-pill');
    if (pill) {
      pill.textContent = strength.toFixed(2);
    }

    const modeState = store.modes[store.activeMode];
    const enabled = Boolean(row.querySelector('.lora-toggle')?.checked);
    modeState.loras[loraName] = { enabled, strength };
    savePersistedState(store);
    updateLoraActiveBadge(getModeLoras(store));
  });

  els.generateBtn.addEventListener('click', handleGenerate);

  els.interruptBtn.addEventListener('click', async () => {
    els.interruptBtn.disabled = true;
    try {
      await interruptGeneration(store.generation.promptId);
      showToast('已发送中断请求', 'info', 2000);
    } catch (err) {
      els.interruptBtn.disabled = false;
      showToast(err?.message || '中断请求失败', 'error');
    }
  });
}

function init() {
  applyTheme(store.theme);
  bindTrayResizeHandle(els.positiveChipsTray, els.positiveChipsResize, 'asterism_pos_tray_h', {
    minHeight: 96,
    maxHeight: 560,
    defaultHeight: 156,
  });
  bindTrayResizeHandle(els.negativeChipsTray, els.negativeChipsResize, 'asterism_neg_tray_h', {
    minHeight: 76,
    maxHeight: 420,
    defaultHeight: 108,
  });
  renderModeUI();
  updateComfyStatusUI();
  bindEvents();
  setupScrollSpy();
  setupImageDropImport();

  const socket = new ProgressSocket(handleWsEvent);
  socket.connect();

  refreshStatus();
  gallery.loadHistory({ selectLatest: true });
}

init();
