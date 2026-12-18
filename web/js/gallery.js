/**
 * Asterism Studio — Page 2 Preview Stage & Right-Column History Manager.
 * Supports Grid (thumbnail) & List (detailed) views, batch multi-select
 * archive/delete, one-click open output folder, and auto-pruning of deleted files.
 */

import {
  archiveImage,
  batchDeleteHistoryImages,
  buildImageUrl,
  deleteHistoryImage,
  fetchHistory,
  openOutputFolder,
} from './api.js';
import { getLoraStem, MODE_CONFIG, savePersistedHistoryView } from './state.js';

function formatStageMeta(item) {
  if (!item || !item.params) return '等待生成';
  const p = item.params;
  const modeLabel = MODE_CONFIG[p.mode]?.shortLabel || p.mode || 'Krea 2';
  const parts = [
    modeLabel,
    `${p.width || '?'}×${p.height || '?'}`,
    `Seed ${p.seed ?? '-'}`,
  ];

  if (Array.isArray(p.loras) && p.loras.length > 0) {
    const activeLoras = p.loras
      .filter((l) => l && l.active !== false && l.enabled !== false && Number(l.strength) > 0)
      .map((l) => `${getLoraStem(l.name)}(${Number(l.strength).toFixed(2)})`);
    if (activeLoras.length > 0) {
      parts.push(`LoRA: ${activeLoras.join(', ')}`);
    }
  }
  return parts.join(' · ');
}

function formatShortTime(item) {
  const ts = item?.timestamp_ms || (item?.created_at ? Date.parse(item.created_at) : 0);
  if (!ts || !Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isImageAvailable(imgInfo) {
  return Boolean(imgInfo) && imgInfo.exists !== false;
}

function findFirstExistingImage(item) {
  return (item?.images || []).find(isImageAvailable) || null;
}

function pruneUnavailableHistory(items) {
  const result = [];
  for (const item of items || []) {
    const validImgs = (item?.images || []).filter(isImageAvailable);
    if (validImgs.length > 0) {
      result.push({ ...item, images: validImgs });
    }
  }
  return result;
}

function makeEntryKey(promptId, filename) {
  return `${promptId}::${filename}`;
}

function flattenHistoryEntries(historyItems) {
  const entries = [];
  for (const item of historyItems || []) {
    for (const img of item.images || []) {
      if (!isImageAvailable(img)) continue;
      entries.push({
        key: makeEntryKey(item.prompt_id, img.filename),
        item,
        img,
      });
    }
  }
  return entries;
}

export function createGallery({
  store,
  els,
  onReuseParams,
  onLockSeed,
  showToast,
}) {
  let archiving = false;
  let deleting = false;
  let batchBusy = false;
  let batchMode = false;
  const selectedKeys = new Set();

  function setFileActionsVisible(visible) {
    els.flipBtn.classList.toggle('is-hidden', !visible);
    els.archiveBtn.classList.toggle('is-hidden', !visible);
    els.downloadBtn.classList.toggle('is-hidden', !visible);
  }

  function syncBatchUI() {
    const entries = flattenHistoryEntries(store.history);
    const validKeySet = new Set(entries.map((e) => e.key));
    for (const k of Array.from(selectedKeys)) {
      if (!validKeySet.has(k)) selectedKeys.delete(k);
    }

    const showBar = batchMode || selectedKeys.size > 0;
    if (els.historyBatchBar) {
      els.historyBatchBar.classList.toggle('is-hidden', !showBar);
    }
    if (els.historyBatchToggle) {
      els.historyBatchToggle.classList.toggle('is-active', showBar);
    }
    if (els.historyList) {
      els.historyList.classList.toggle('is-batch-mode', showBar);
    }
    if (els.batchSelectedCount) {
      els.batchSelectedCount.textContent = `已选 ${selectedKeys.size} 项`;
    }
    if (els.batchSelectAllBtn) {
      const allSelected = entries.length > 0 && selectedKeys.size === entries.length;
      els.batchSelectAllBtn.textContent = allSelected ? '取消全选' : '全选';
    }
    if (els.batchArchiveBtn) {
      els.batchArchiveBtn.disabled = batchBusy || selectedKeys.size === 0;
    }
    if (els.batchDeleteBtn) {
      els.batchDeleteBtn.disabled = batchBusy || selectedKeys.size === 0;
    }
  }

  function syncSelectionClasses() {
    els.historyList
      .querySelectorAll('.history-grid-item, .history-row-item')
      .forEach((node) => {
        const checked = selectedKeys.has(node.dataset.entryKey);
        node.classList.toggle('is-selected', checked);
        const box = node.querySelector('.history-select-box');
        if (box) {
          box.classList.toggle('is-checked', checked);
          box.setAttribute('aria-label', checked ? '取消选择' : '选择此图');
        }
      });
    syncBatchUI();
  }

  function setHistoryView(view) {
    const nextView = view === 'list' ? 'list' : 'grid';
    store.historyView = nextView;
    savePersistedHistoryView(nextView);
    if (els.historyList) {
      els.historyList.dataset.view = nextView;
    }
    if (els.historyViewButtons) {
      els.historyViewButtons.forEach((btn) => {
        const active = btn.dataset.historyView === nextView;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
    renderHistory();
  }

  function removeMissingImageFromState(promptId, filename) {
    selectedKeys.delete(makeEntryKey(promptId, filename));
    store.history = store.history
      .map((it) => {
        if (it.prompt_id !== promptId) return it;
        const remaining = (it.images || []).filter(
          (img) => img.filename !== filename && isImageAvailable(img)
        );
        return { ...it, images: remaining };
      })
      .filter((it) => Array.isArray(it.images) && it.images.length > 0);

    const viewingRemoved =
      store.stage.currentItem?.prompt_id === promptId &&
      (!filename || store.stage.imageMeta?.filename === filename);

    if (viewingRemoved) {
      const nextExisting = store.history.find((it) => findFirstExistingImage(it) !== null);
      if (nextExisting) {
        showStageItem(nextExisting, findFirstExistingImage(nextExisting));
      } else {
        resetStageToEmpty();
      }
    } else {
      renderHistory();
    }
  }

  function resetStageToEmpty() {
    store.stage.currentItem = null;
    store.stage.imageMeta = null;
    store.stage.imageUrl = null;
    store.stage.flipH = false;
    store.stage.isLivePreview = false;

    els.stageImage.classList.add('is-hidden');
    els.stageImage.classList.remove('is-live-preview', 'is-flipped');
    els.stageImage.removeAttribute('src');
    els.stageActions.classList.add('is-hidden');
    setFileActionsVisible(true);
    els.stageEmpty.classList.remove('is-hidden');
    els.metaText.textContent = '等待生成';
    els.downloadBtn.removeAttribute('href');
    els.downloadBtn.removeAttribute('download');
    syncFlipState();
  }

  function setProgress({ visible, percent = 0, text = '' }) {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    if (!visible) {
      els.progressWrap.classList.add('is-hidden');
      els.progressFill.style.width = '0%';
      if (els.composeProgress) {
        els.composeProgress.classList.add('is-hidden');
        els.composeProgressFill.style.width = '0%';
      }
      return;
    }
    els.progressWrap.classList.remove('is-hidden');
    els.progressFill.style.width = `${clamped}%`;
    if (text) {
      els.progressPill.textContent = text;
    }
    if (els.composeProgress) {
      els.composeProgress.classList.remove('is-hidden');
      els.composeProgressFill.style.width = `${clamped}%`;
      if (text && els.composeProgressText) {
        els.composeProgressText.textContent = text;
      }
    }
  }

  function showLivePreview(dataUrl) {
    if (!dataUrl) return;
    store.stage.isLivePreview = true;
    els.stageEmpty.classList.add('is-hidden');
    els.stageActions.classList.add('is-hidden');
    els.stageImage.classList.remove('is-hidden', 'is-flipped');
    els.stageImage.classList.add('is-live-preview');
    els.stageImage.src = dataUrl;
  }

  function restoreAfterAbort() {
    if (!store.stage.isLivePreview) return;
    store.stage.isLivePreview = false;
    if (store.stage.currentItem && store.stage.imageMeta) {
      showStageItem(store.stage.currentItem, store.stage.imageMeta);
    } else {
      resetStageToEmpty();
    }
  }

  function syncFlipState() {
    els.stageImage.classList.toggle('is-flipped', store.stage.flipH);
    els.flipBtn.classList.toggle('is-active', store.stage.flipH);
  }

  function createGridCard(entry, activeKey) {
    const { key, item, img } = entry;
    const isSelected = selectedKeys.has(key);
    const isActive = key === activeKey;

    const card = document.createElement('div');
    card.className = 'history-grid-item';
    if (isActive) card.classList.add('is-active');
    if (isSelected) card.classList.add('is-selected');
    card.dataset.entryKey = key;
    card.dataset.promptId = item.prompt_id;
    card.dataset.filename = img.filename;
    card.title = formatStageMeta(item);

    const media = document.createElement('div');
    media.className = 'history-grid-media';

    const thumb = document.createElement('img');
    thumb.className = 'history-grid-thumb';
    thumb.src = img.url || buildImageUrl(img);
    thumb.alt = img.filename || '生成缩略图';
    thumb.loading = 'lazy';
    thumb.addEventListener('error', () => {
      img.exists = false;
      removeMissingImageFromState(item.prompt_id, img.filename);
    });
    media.appendChild(thumb);

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = isSelected ? 'history-select-box is-checked' : 'history-select-box';
    checkBtn.setAttribute('aria-label', isSelected ? '取消选择' : '选择此图');
    checkBtn.textContent = '✓';
    media.appendChild(checkBtn);

    if (item.archived) {
      const archBadge = document.createElement('span');
      archBadge.className = 'history-archived-dot';
      archBadge.textContent = '已归档';
      media.appendChild(archBadge);
    }

    const actions = document.createElement('div');
    actions.className = 'history-grid-actions';

    const reuseBtn = document.createElement('button');
    reuseBtn.type = 'button';
    reuseBtn.className = 'history-mini-btn history-action-reuse';
    reuseBtn.title = '复用此图参数';
    reuseBtn.textContent = '↺';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'history-mini-btn is-danger history-action-delete';
    delBtn.title = '删除此图';
    delBtn.textContent = '×';

    actions.appendChild(reuseBtn);
    actions.appendChild(delBtn);
    media.appendChild(actions);

    const caption = document.createElement('div');
    caption.className = 'history-grid-caption';

    const modeSpan = document.createElement('span');
    modeSpan.className = 'history-grid-mode';
    modeSpan.textContent = MODE_CONFIG[item.params?.mode]?.shortLabel || item.mode || 'Studio';

    const dimSpan = document.createElement('span');
    dimSpan.textContent = `${item.params?.width || '?'}×${item.params?.height || '?'}`;

    caption.appendChild(modeSpan);
    caption.appendChild(dimSpan);

    card.appendChild(media);
    card.appendChild(caption);
    return card;
  }

  function createListRow(entry, activeKey) {
    const { key, item, img } = entry;
    const isSelected = selectedKeys.has(key);
    const isActive = key === activeKey;

    const row = document.createElement('div');
    row.className = 'history-row-item';
    if (isActive) row.classList.add('is-active');
    if (isSelected) row.classList.add('is-selected');
    row.dataset.entryKey = key;
    row.dataset.promptId = item.prompt_id;
    row.dataset.filename = img.filename;

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = isSelected ? 'history-select-box is-checked' : 'history-select-box';
    checkBtn.setAttribute('aria-label', isSelected ? '取消选择' : '选择此图');
    checkBtn.textContent = '✓';

    const thumb = document.createElement('img');
    thumb.className = 'history-row-thumb';
    thumb.src = img.url || buildImageUrl(img);
    thumb.alt = img.filename || '生成缩略图';
    thumb.loading = 'lazy';
    thumb.addEventListener('error', () => {
      img.exists = false;
      removeMissingImageFromState(item.prompt_id, img.filename);
    });

    const info = document.createElement('div');
    info.className = 'history-row-info';

    const top = document.createElement('div');
    top.className = 'history-row-top';

    const modeBadge = document.createElement('span');
    modeBadge.className = 'history-row-badge';
    modeBadge.textContent = MODE_CONFIG[item.params?.mode]?.shortLabel || item.mode || 'Studio';
    top.appendChild(modeBadge);

    if (item.archived) {
      const archBadge = document.createElement('span');
      archBadge.className = 'history-row-badge is-archived';
      archBadge.textContent = '已归档';
      top.appendChild(archBadge);
    }

    const metaSpan = document.createElement('span');
    metaSpan.className = 'history-row-meta';
    const timeStr = formatShortTime(item);
    metaSpan.textContent = [
      `${item.params?.width || '?'}×${item.params?.height || '?'}`,
      `Seed ${item.params?.seed ?? '-'}`,
      timeStr,
    ]
      .filter(Boolean)
      .join(' · ');
    top.appendChild(metaSpan);

    const promptLine = document.createElement('div');
    promptLine.className = 'history-row-prompt';
    promptLine.textContent = (item.params?.positive || img.filename || '').trim() || img.filename;
    promptLine.title = item.params?.positive || img.filename || '';

    info.appendChild(top);
    info.appendChild(promptLine);

    const actions = document.createElement('div');
    actions.className = 'history-row-actions';

    const reuseBtn = document.createElement('button');
    reuseBtn.type = 'button';
    reuseBtn.className = 'history-row-btn history-action-reuse';
    reuseBtn.textContent = '复用';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'history-row-btn is-danger history-action-delete';
    delBtn.textContent = '删除';

    actions.appendChild(reuseBtn);
    actions.appendChild(delBtn);

    row.appendChild(checkBtn);
    row.appendChild(thumb);
    row.appendChild(info);
    row.appendChild(actions);
    return row;
  }

  function renderHistory() {
    const entries = flattenHistoryEntries(store.history);
    if (els.historyCount) {
      els.historyCount.textContent = String(entries.length);
    }
    els.historyList.dataset.view = store.historyView === 'list' ? 'list' : 'grid';
    els.historyList.innerHTML = '';

    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'filmstrip-empty';
      empty.id = 'history-empty';
      empty.textContent = '暂无历史记录';
      els.historyList.appendChild(empty);
      syncBatchUI();
      return;
    }

    const activeKey =
      store.stage.currentItem && store.stage.imageMeta
        ? makeEntryKey(store.stage.currentItem.prompt_id, store.stage.imageMeta.filename)
        : '';

    const frag = document.createDocumentFragment();
    const isList = store.historyView === 'list';
    for (const entry of entries) {
      frag.appendChild(isList ? createListRow(entry, activeKey) : createGridCard(entry, activeKey));
    }
    els.historyList.appendChild(frag);
    syncBatchUI();
  }

  function showStageItem(item, imageObj = null) {
    const targetImg = imageObj || findFirstExistingImage(item);
    if (!item || !targetImg || !isImageAvailable(targetImg)) {
      resetStageToEmpty();
      renderHistory();
      return;
    }

    store.stage.currentItem = item;
    store.stage.imageMeta = targetImg;
    store.stage.flipH = false;
    store.stage.isLivePreview = false;

    const url = targetImg.url || buildImageUrl(targetImg);
    store.stage.imageUrl = url;

    els.stageEmpty.classList.add('is-hidden');
    els.stageImage.classList.remove('is-hidden', 'is-live-preview', 'is-flipped');
    els.stageImage.src = url;

    els.stageActions.classList.remove('is-hidden');
    setFileActionsVisible(true);
    syncFlipState();

    els.downloadBtn.href = buildImageUrl({
      filename: targetImg.filename,
      subfolder: targetImg.subfolder || '',
      type: targetImg.type || 'output',
      download: true,
    });
    els.downloadBtn.setAttribute('download', targetImg.filename || 'asterism_output.png');

    els.metaText.textContent = formatStageMeta(item);
    renderHistory();
  }

  async function loadHistory({ selectLatest = false } = {}) {
    try {
      const data = await fetchHistory(80);
      store.history = pruneUnavailableHistory(Array.isArray(data?.items) ? data.items : []);
      renderHistory();

      if (selectLatest && !store.generation.isGenerating) {
        const firstExisting = store.history.find((it) => findFirstExistingImage(it) !== null);
        if (firstExisting) {
          showStageItem(firstExisting, findFirstExistingImage(firstExisting));
        } else {
          resetStageToEmpty();
        }
      } else if (store.stage.currentItem) {
        const refreshed = store.history.find(
          (it) => it.prompt_id === store.stage.currentItem.prompt_id
        );
        if (refreshed) {
          store.stage.currentItem = refreshed;
          renderHistory();
        } else if (!store.generation.isGenerating) {
          const nextExisting = store.history.find((it) => findFirstExistingImage(it) !== null);
          if (nextExisting) {
            showStageItem(nextExisting, findFirstExistingImage(nextExisting));
          } else {
            resetStageToEmpty();
          }
        }
      }
    } catch {
      // Keep UI quiet on initial offline/transient load.
    }
  }

  async function handleDeleteTarget(item, imageObj = null) {
    if (deleting || !item || !item.prompt_id) return;
    const confirmed = window.confirm(
      '确定删除这张已生成的图片吗？\n（仅删除生成图和历史记录，不影响已归档到测试图的文件）'
    );
    if (!confirmed) return;

    deleting = true;
    if (els.deleteBtn) els.deleteBtn.disabled = true;

    try {
      const targetFilename = imageObj?.filename || '';
      const targetSubfolder = imageObj?.subfolder || '';
      const res = await deleteHistoryImage(
        item.prompt_id,
        targetFilename,
        targetSubfolder,
        true
      );

      if (targetFilename) {
        selectedKeys.delete(makeEntryKey(item.prompt_id, targetFilename));
      }

      const wasViewingItem = store.stage.currentItem?.prompt_id === item.prompt_id;
      const wasViewingImage =
        wasViewingItem &&
        (!targetFilename || store.stage.imageMeta?.filename === targetFilename);

      if (res?.item_removed || !targetFilename) {
        store.history = store.history.filter((it) => it.prompt_id !== item.prompt_id);
      } else {
        const deletedSet = new Set(res?.deleted_images || [targetFilename]);
        store.history = store.history
          .map((it) => {
            if (it.prompt_id !== item.prompt_id) return it;
            const remaining = (it.images || []).filter(
              (img) => !deletedSet.has(img.filename)
            );
            return { ...it, images: remaining };
          })
          .filter((it) => Array.isArray(it.images) && it.images.length > 0);
      }

      if (wasViewingImage) {
        const sameItemStill = store.history.find((it) => it.prompt_id === item.prompt_id);
        const sameItemImg = sameItemStill ? findFirstExistingImage(sameItemStill) : null;
        if (sameItemStill && sameItemImg) {
          showStageItem(sameItemStill, sameItemImg);
        } else {
          const nextExisting = store.history.find(
            (it) => findFirstExistingImage(it) !== null
          );
          if (nextExisting) {
            showStageItem(nextExisting, findFirstExistingImage(nextExisting));
          } else {
            resetStageToEmpty();
          }
        }
      }

      renderHistory();
      showToast('已删除图片', 'success', 2200);
      loadHistory();
    } catch (err) {
      showToast(err?.message || '删除图片失败', 'error');
    } finally {
      deleting = false;
      if (els.deleteBtn) els.deleteBtn.disabled = false;
    }
  }

  async function handleBatchArchive() {
    if (batchBusy || selectedKeys.size === 0) return;
    const entries = flattenHistoryEntries(store.history).filter((e) => selectedKeys.has(e.key));
    if (!entries.length) return;

    batchBusy = true;
    syncBatchUI();
    let okCount = 0;

    try {
      for (const { item, img } of entries) {
        try {
          await archiveImage({
            filename: img.filename,
            subfolder: img.subfolder || '',
            type: img.type || 'output',
            flip_h: false,
            prompt_id: item.prompt_id || '',
          });
          item.archived = true;
          okCount += 1;
        } catch {
          // Continue archiving remaining selections.
        }
      }
      selectedKeys.clear();
      batchMode = false;
      renderHistory();
      showToast(`已批量归档 ${okCount} 张图片至测试图`, 'success', 2800);
    } finally {
      batchBusy = false;
      syncBatchUI();
    }
  }

  async function handleBatchDelete() {
    if (batchBusy || selectedKeys.size === 0) return;
    const entries = flattenHistoryEntries(store.history).filter((e) => selectedKeys.has(e.key));
    if (!entries.length) return;

    const confirmed = window.confirm(
      `确定批量删除选中的 ${entries.length} 张图片吗？\n（仅删除生成图和历史记录，不影响已归档到测试图的文件）`
    );
    if (!confirmed) return;

    batchBusy = true;
    syncBatchUI();
    try {
      const payload = entries.map(({ item, img }) => ({
        prompt_id: item.prompt_id,
        filename: img.filename,
        subfolder: img.subfolder || '',
      }));
      const res = await batchDeleteHistoryImages(payload, true);
      selectedKeys.clear();
      batchMode = false;
      await loadHistory({ selectLatest: true });
      showToast(`已批量删除 ${res?.removed_count ?? entries.length} 张图片`, 'success', 2400);
    } catch (err) {
      showToast(err?.message || '批量删除失败', 'error');
    } finally {
      batchBusy = false;
      syncBatchUI();
    }
  }

  // Stage image load error cleanup
  els.stageImage.addEventListener('error', () => {
    if (store.stage.isLivePreview || !store.stage.currentItem || !store.stage.imageMeta) {
      return;
    }
    store.stage.imageMeta.exists = false;
    removeMissingImageFromState(
      store.stage.currentItem.prompt_id,
      store.stage.imageMeta.filename
    );
  });

  // History view switcher (Grid / List)
  if (els.historyViewButtons) {
    els.historyViewButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        setHistoryView(btn.dataset.historyView);
      });
    });
  }

  // Batch toolbar events
  if (els.historyBatchToggle) {
    els.historyBatchToggle.addEventListener('click', () => {
      batchMode = !batchMode;
      if (!batchMode) {
        selectedKeys.clear();
      }
      syncSelectionClasses();
    });
  }

  if (els.batchCancelBtn) {
    els.batchCancelBtn.addEventListener('click', () => {
      batchMode = false;
      selectedKeys.clear();
      syncSelectionClasses();
    });
  }

  if (els.batchSelectAllBtn) {
    els.batchSelectAllBtn.addEventListener('click', () => {
      const entries = flattenHistoryEntries(store.history);
      if (selectedKeys.size === entries.length && entries.length > 0) {
        selectedKeys.clear();
      } else {
        entries.forEach((e) => selectedKeys.add(e.key));
      }
      syncSelectionClasses();
    });
  }

  if (els.batchArchiveBtn) {
    els.batchArchiveBtn.addEventListener('click', handleBatchArchive);
  }
  if (els.batchDeleteBtn) {
    els.batchDeleteBtn.addEventListener('click', handleBatchDelete);
  }

  // Open output directory button
  if (els.openOutputBtn) {
    els.openOutputBtn.addEventListener('click', async () => {
      try {
        await openOutputFolder();
        showToast('已打开 ComfyUI output 输出目录', 'info', 2200);
      } catch (err) {
        showToast(err?.message || '打开输出目录失败', 'error');
      }
    });
  }

  // History Grid / List click delegation
  els.historyList.addEventListener('click', (e) => {
    const card = e.target.closest('.history-grid-item, .history-row-item');
    if (!card) return;
    const key = card.dataset.entryKey;
    const promptId = card.dataset.promptId;
    const filename = card.dataset.filename;
    const item = store.history.find((it) => it.prompt_id === promptId);
    if (!item) return;
    const imgObj =
      (item.images || []).find((im) => im.filename === filename) || findFirstExistingImage(item);

    // Checkbox click
    if (e.target.closest('.history-select-box')) {
      e.stopPropagation();
      if (selectedKeys.has(key)) {
        selectedKeys.delete(key);
      } else {
        selectedKeys.add(key);
        batchMode = true;
      }
      syncSelectionClasses();
      return;
    }

    if (e.target.closest('.history-action-delete')) {
      e.stopPropagation();
      handleDeleteTarget(item, imgObj);
      return;
    }

    if (e.target.closest('.history-action-reuse')) {
      e.stopPropagation();
      onReuseParams(item);
      return;
    }

    // In batch mode, clicking card body toggles checkbox for super-fast multi-select
    if (batchMode) {
      if (selectedKeys.has(key)) {
        selectedKeys.delete(key);
      } else {
        selectedKeys.add(key);
      }
      syncSelectionClasses();
      return;
    }

    showStageItem(item, imgObj);
  });

  // Stage actions
  if (els.deleteBtn) {
    els.deleteBtn.addEventListener('click', () => {
      if (!store.stage.currentItem) return;
      handleDeleteTarget(store.stage.currentItem, store.stage.imageMeta);
    });
  }

  els.reuseBtn.addEventListener('click', () => {
    if (!store.stage.currentItem) return;
    onReuseParams(store.stage.currentItem);
  });

  els.lockSeedBtn.addEventListener('click', () => {
    const seed = store.stage.currentItem?.params?.seed;
    if (seed === undefined || seed === null) return;
    onLockSeed(seed);
  });

  els.flipBtn.addEventListener('click', () => {
    if (!store.stage.currentItem) return;
    store.stage.flipH = !store.stage.flipH;
    syncFlipState();
  });

  els.archiveBtn.addEventListener('click', async () => {
    if (archiving || !store.stage.imageMeta) return;
    archiving = true;
    els.archiveBtn.disabled = true;

    try {
      const meta = store.stage.imageMeta;
      const res = await archiveImage({
        filename: meta.filename,
        subfolder: meta.subfolder || '',
        type: meta.type || 'output',
        flip_h: store.stage.flipH,
        prompt_id: store.stage.currentItem?.prompt_id || '',
      });

      if (store.stage.currentItem) {
        store.stage.currentItem.archived = true;
      }
      renderHistory();
      const flipNote = res.flip_h ? '（已水平镜像）' : '';
      showToast(`已归档至 测试图\\${res.filename}${flipNote}`, 'success');
    } catch (err) {
      showToast(err?.message || '归档图片失败', 'error');
    } finally {
      archiving = false;
      els.archiveBtn.disabled = false;
    }
  });

  // Apply initial view state
  setHistoryView(store.historyView || 'grid');

  return {
    loadHistory,
    renderHistory,
    showStageItem,
    showLivePreview,
    restoreAfterAbort,
    setProgress,
    setHistoryView,
  };
}
