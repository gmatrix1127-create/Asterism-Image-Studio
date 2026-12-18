/**
 * Asterism Studio — Application state, mode smart defaults, persistence,
 * and prompt/tag manipulation utilities.
 */

const STORAGE_KEY = 'asterism_studio_state_v1';
const THEME_STORAGE_KEY = 'asterism_studio_theme';
const HISTORY_VIEW_STORAGE_KEY = 'asterism_studio_history_view';

export const DEFAULT_WAI_NEGATIVE =
  'bad quality, worst quality, worst detail, sketch, censor, lowres, bad anatomy, bad hands, missing fingers, extra digits, fewer digits, cropped, jpeg artifacts, signature, watermark, username, text, blurry, artist name, 3d, realistic';

export const MODE_CONFIG = {
  krea2: {
    id: 'krea2',
    label: 'Krea 2 · 电影叙事',
    shortLabel: 'Krea 2',
    showNegative: false,
    placeholder:
      '用自然语言描述画面：主体构图、服饰造型、光影材质与镜头氛围……\n提示：输入逗号词段支持中英标签联想；按 Ctrl + ↑/↓ 可调整选中词权重 (±0.05)。',
    negativePlaceholder: '',
    aspectPresets: [
      { id: '1600x900', label: '16:9 电影', width: 1600, height: 900 },
      { id: '1920x1080', label: '2K 宽屏', width: 1920, height: 1080 },
      { id: '1280x720', label: '快速', width: 1280, height: 720 },
      { id: '1024x1536', label: '竖版立绘', width: 1024, height: 1536 },
    ],
    defaults: {
      positive: '',
      negative: '',
      width: 1600,
      height: 900,
      steps: 10,
      cfg: 1.0,
      sampler: 'er_sde',
      scheduler: 'simple',
      batch_size: 1,
      seedMode: 'random',
      seed: 2026121411,
      checkpoint: '',
      loras: {
        kieed_v1_epoch20: { enabled: true, strength: 0.62 },
        'kazutake-hazano_k2_v1': { enabled: true, strength: 0.2 },
        'krea2-masterpieces-v51': { enabled: true, strength: 0.4 },
      },
    },
  },
  wai: {
    id: 'wai',
    label: 'WAI · 全能标签',
    shortLabel: 'WAI',
    showNegative: true,
    placeholder:
      '输入英文 Danbooru 标签（逗号分隔，支持中英实时联想，例如：masterpiece, best quality, 1girl, silver hair...）\n提示：Ctrl + ↑/↓ 微调权重 (tag:1.1)；右侧「标签预设库」左键加正向，右键加负向。',
    negativePlaceholder: '输入负向排除标签（逗号分隔）…',
    aspectPresets: [
      { id: '1216x832', label: '横版插画', width: 1216, height: 832 },
      { id: '1344x768', label: '16:9 宽屏', width: 1344, height: 768 },
      { id: '832x1216', label: '竖版立绘', width: 832, height: 1216 },
      { id: '1024x1024', label: '方图', width: 1024, height: 1024 },
    ],
    defaults: {
      positive: '',
      negative: DEFAULT_WAI_NEGATIVE,
      width: 1216,
      height: 832,
      steps: 28,
      cfg: 5.5,
      sampler: 'euler_ancestral',
      scheduler: 'normal',
      batch_size: 1,
      seedMode: 'random',
      seed: 2026121501,
      checkpoint: 'waiIllustriousSDXL_v160.safetensors',
      loras: {},
    },
  },
};

export const SAMPLER_OPTIONS = [
  'er_sde',
  'euler_ancestral',
  'euler',
  'dpmpp_2m',
  'dpmpp_2m_sde',
  'dpmpp_3m_sde',
  'res_multistep',
  'uni_pc',
];

export const SCHEDULER_OPTIONS = [
  'simple',
  'normal',
  'karras',
  'exponential',
  'sgm_uniform',
  'beta',
];

function cloneModeDefaults(mode) {
  const cfg = MODE_CONFIG[mode] || MODE_CONFIG.krea2;
  return {
    ...cfg.defaults,
    loras: Object.fromEntries(
      Object.entries(cfg.defaults.loras).map(([k, v]) => [k, { ...v }])
    ),
  };
}

/**
 * Normalize a LoRA filename to its stem key (strips directory & .safetensors/.ckpt/.pt).
 */
export function getLoraStem(name) {
  if (!name) return '';
  const base = String(name).split(/[/\\]/).pop() || '';
  return base.replace(/\.(safetensors|ckpt|pt|bin)$/i, '');
}

/**
 * Load persisted UI state from localStorage with safe fallbacks.
 */
export function loadPersistedState() {
  const base = {
    theme: loadPersistedTheme(),
    activeMode: 'krea2',
    modes: {
      krea2: cloneModeDefaults('krea2'),
      wai: cloneModeDefaults('wai'),
    },
    autocompleteSpaces: true,
    advancedOpen: false,
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (parsed.activeMode === 'krea2' || parsed.activeMode === 'wai') {
        base.activeMode = parsed.activeMode;
      }
      if (typeof parsed.autocompleteSpaces === 'boolean') {
        base.autocompleteSpaces = parsed.autocompleteSpaces;
      }
      if (typeof parsed.advancedOpen === 'boolean') {
        base.advancedOpen = parsed.advancedOpen;
      }
      for (const mode of ['krea2', 'wai']) {
        const savedMode = parsed.modes?.[mode];
        if (savedMode && typeof savedMode === 'object') {
          const def = cloneModeDefaults(mode);
          base.modes[mode] = {
            ...def,
            ...savedMode,
            loras: {
              ...def.loras,
              ...(savedMode.loras && typeof savedMode.loras === 'object' ? savedMode.loras : {}),
            },
          };
        }
      }
    }
  } catch {
    // Ignore corrupted storage and return clean defaults.
  }

  return base;
}

export function savePersistedState(state) {
  try {
    const payload = {
      activeMode: state.activeMode,
      autocompleteSpaces: state.autocompleteSpaces,
      advancedOpen: state.advancedOpen,
      modes: state.modes,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors in private/restricted browsers.
  }
}

export function loadPersistedTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage errors.
  }
  return 'light';
}

export function savePersistedTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme === 'dark' ? 'dark' : 'light');
  } catch {
    // Ignore storage errors.
  }
}

export function loadPersistedHistoryView() {
  try {
    const saved = localStorage.getItem(HISTORY_VIEW_STORAGE_KEY);
    if (saved === 'list' || saved === 'grid') return saved;
  } catch {
    // Ignore storage errors.
  }
  return 'grid';
}

export function savePersistedHistoryView(view) {
  try {
    localStorage.setItem(HISTORY_VIEW_STORAGE_KEY, view === 'list' ? 'list' : 'grid');
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Create the mutable runtime store shared across UI modules.
 */
export function createStore() {
  const persisted = loadPersistedState();
  return {
    ...persisted,
    status: {
      comfy_online: false,
      comfy_starting: false,
      comfy_managed: false,
      system: null,
      queue: {
        running: 0,
        pending: 0,
      },
      models: {
        checkpoints: [],
        samplers: [...SAMPLER_OPTIONS],
        schedulers: [...SCHEDULER_OPTIONS],
        loras: [],
      },
    },
    generation: {
      isGenerating: false,
      promptId: null,
      statusText: '',
      step: 0,
      maxSteps: 0,
      previewUrl: null,
    },
    stage: {
      currentItem: null,
      imageUrl: null,
      imageMeta: null,
      flipH: false,
      isLivePreview: false,
    },
    historyView: loadPersistedHistoryView(),
    history: [],
    tagCategories: null,
  };
}

/**
 * Merge `/api/status` payload into store.status safely without clobbering defaults.
 */
export function updateStatusFromApi(store, apiStatus) {
  if (!apiStatus || typeof apiStatus !== 'object') return;
  const models = apiStatus.models || {};
  store.status = {
    comfy_online: Boolean(apiStatus.comfy_online),
    comfy_starting: Boolean(apiStatus.comfy_starting),
    comfy_managed: Boolean(apiStatus.comfy_managed),
    system: apiStatus.system || null,
    queue: {
      running: Number(apiStatus.queue?.running || 0),
      pending: Number(apiStatus.queue?.pending || 0),
    },
    models: {
      checkpoints: Array.isArray(models.checkpoints) ? models.checkpoints : [],
      samplers:
        Array.isArray(models.samplers) && models.samplers.length
          ? models.samplers
          : [...SAMPLER_OPTIONS],
      schedulers:
        Array.isArray(models.schedulers) && models.schedulers.length
          ? models.schedulers
          : [...SCHEDULER_OPTIONS],
      loras: Array.isArray(models.loras) ? models.loras : [],
    },
  };
}

/**
 * Filter server-provided LoRAs for the active mode architecture and merge
 * user-persisted enabled/strength overrides with backend defaults.
 */
export function getModeLoras(store, mode = store.activeMode) {
  const allLoras = Array.isArray(store.status?.models?.loras)
    ? store.status.models.loras
    : [];
  const modeState = store.modes[mode];

  const compatible = allLoras.filter((item) => {
    const arch = String(item.arch || item.architecture || '').toLowerCase();
    if (mode === 'krea2') {
      return arch === 'krea2' || arch === 'krea' || arch === 'flux_krea';
    }
    return arch === 'sdxl' || arch === 'sdxl_illustrious' || arch === 'illustrious' || arch === 'wai';
  });

  return compatible.map((item) => {
    const stem = getLoraStem(item.name);
    const saved =
      modeState.loras[item.name] ||
      modeState.loras[stem] ||
      null;
    const presetDefault = MODE_CONFIG[mode]?.defaults?.loras?.[stem] || null;

    const defaultStrength =
      typeof item.default_strength === 'number'
        ? item.default_strength
        : presetDefault?.strength ?? 0.7;

    const defaultEnabled =
      typeof item.default_active === 'boolean'
        ? item.default_active
        : presetDefault?.enabled ?? false;

    return {
      ...item,
      stem,
      displayName: item.display_name || stem,
      enabled: saved ? Boolean(saved.enabled) : defaultEnabled,
      strength:
        saved && typeof saved.strength === 'number'
          ? saved.strength
          : defaultStrength,
    };
  });
}

/**
 * Restore all generation parameters from a history item into store.
 */
export function applyHistoryItemParams(store, item) {
  if (!item || !item.params) return null;
  const params = item.params;
  const targetMode = params.mode === 'wai' ? 'wai' : 'krea2';
  store.activeMode = targetMode;
  const modeState = store.modes[targetMode];

  if (typeof params.positive === 'string') {
    modeState.positive = params.positive;
  }
  if (targetMode === 'wai' && typeof params.negative === 'string') {
    modeState.negative = params.negative;
  }
  if (Number.isFinite(Number(params.width))) {
    modeState.width = Number(params.width);
  }
  if (Number.isFinite(Number(params.height))) {
    modeState.height = Number(params.height);
  }
  if (Number.isFinite(Number(params.steps))) {
    modeState.steps = Number(params.steps);
  }
  if (Number.isFinite(Number(params.cfg))) {
    modeState.cfg = Number(params.cfg);
  }
  if (typeof params.sampler === 'string' && params.sampler) {
    modeState.sampler = params.sampler;
  }
  if (typeof params.scheduler === 'string' && params.scheduler) {
    modeState.scheduler = params.scheduler;
  }
  if (Number.isFinite(Number(params.batch_size))) {
    modeState.batch_size = Number(params.batch_size);
  }
  if (targetMode === 'wai' && typeof params.checkpoint === 'string' && params.checkpoint) {
    modeState.checkpoint = params.checkpoint;
  }
  if (Number.isFinite(Number(params.seed)) && Number(params.seed) > 0) {
    modeState.seed = Number(params.seed);
    modeState.seedMode = 'fixed';
  }

  // Reset mode LoRAs to all-disabled for known LoRAs, then enable those from history
  const compatible = getModeLoras(store, targetMode);
  const nextLoras = {};
  for (const lora of compatible) {
    nextLoras[lora.name] = { enabled: false, strength: lora.strength };
  }
  if (Array.isArray(params.loras)) {
    for (const used of params.loras) {
      if (!used || !used.name) continue;
      const isEnabled = used.active !== false && used.enabled !== false && Number(used.strength) > 0;
      const str = Number.isFinite(Number(used.strength)) ? Number(used.strength) : 0.7;
      nextLoras[used.name] = { enabled: isEnabled, strength: str };
      const stem = getLoraStem(used.name);
      if (stem && stem !== used.name) {
        delete nextLoras[stem];
      }
    }
  }
  modeState.loras = nextLoras;
  savePersistedState(store);
  return targetMode;
}

/**
 * Cleanly format Danbooru tag or multi-tag preset text
 * (normalizes NBSP, comma spacing, and optional underscores -> spaces).
 */
export function formatTagForInsert(rawTag, useSpaces = true) {
  const normalized = String(rawTag || '')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!normalized) return '';

  const parts = normalized
    .split(',')
    .map((segment) => segment.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const formattedParts = parts.map((part) => {
    if (!useSpaces) return part;
    // Keep emoticons like ^_^ or o_o intact
    if (/^[^a-zA-Z0-9]+$/.test(part) || /^[a-z0-9]?_[a-z0-9]?$/i.test(part)) {
      return part;
    }
    return part.replace(/_/g, ' ');
  });

  return formattedParts.join(', ');
}

/**
 * Append or toggle a single tag or multi-tag preset inside a prompt string.
 * Returns { text, added: boolean }.
 */
export function toggleOrAppendTag(promptText, rawTag, { toggle = true, useSpaces = true } = {}) {
  const formatted = formatTagForInsert(rawTag, useSpaces);
  if (!formatted) return { text: promptText || '', added: false };

  const targetParts = formatted
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const normTargets = targetParts.map((p) => p.toLowerCase().replace(/_/g, ' '));

  const current = String(promptText || '');
  const existingParts = current
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  const normExisting = existingParts.map((part) =>
    part
      .replace(/^\((.+?)(?::[\d.]+)?\)$/, '$1')
      .trim()
      .toLowerCase()
      .replace(/_/g, ' ')
  );

  const allPresent = normTargets.every((t) => normExisting.includes(t));

  if (toggle && allPresent) {
    const remaining = existingParts.filter((_, idx) => !normTargets.includes(normExisting[idx]));
    return {
      text: remaining.length ? `${remaining.join(', ')}, ` : '',
      added: false,
    };
  }

  if (allPresent && !toggle) {
    return { text: current, added: false };
  }

  const missingFormatted = targetParts.filter((_, idx) => !normExisting.includes(normTargets[idx]));
  const toAppend = missingFormatted.length ? missingFormatted.join(', ') : formatted;

  const trimmed = current.trimEnd();
  if (!trimmed) {
    return { text: `${toAppend}, `, added: true };
  }
  if (trimmed.endsWith(',') || trimmed.endsWith('\n')) {
    const sep = trimmed.endsWith('\n') ? '' : ' ';
    return { text: `${trimmed}${sep}${toAppend}, `, added: true };
  }
  return { text: `${trimmed}, ${toAppend}, `, added: true };
}

/**
 * Extract the comma/newline-delimited token around cursorPos for autocomplete.
 * Returns { token, start, end }.
 */
export function extractTokenAtCursor(text, cursorPos) {
  const str = String(text || '');
  const pos = Math.max(0, Math.min(cursorPos ?? str.length, str.length));

  let start = pos;
  while (start > 0) {
    const ch = str[start - 1];
    if (ch === ',' || ch === '\n' || ch === '，') break;
    start -= 1;
  }

  let end = pos;
  while (end < str.length) {
    const ch = str[end];
    if (ch === ',' || ch === '\n' || ch === '，') break;
    end += 1;
  }

  const rawSlice = str.slice(start, pos);
  const leadingSpaces = rawSlice.match(/^\s*/)?.[0]?.length || 0;
  const tokenStart = start + leadingSpaces;
  // Strip leading '(' or weight prefix when querying autocomplete
  let queryToken = str.slice(tokenStart, pos).replace(/^\(+/, '').trim();
  const colonIdx = queryToken.indexOf(':');
  if (colonIdx > 0) {
    queryToken = queryToken.slice(0, colonIdx).trim();
  }

  return {
    query: queryToken,
    replaceStart: tokenStart,
    replaceEnd: end,
  };
}

/**
 * Adjust or wrap weight (e.g., `(flat chest:1.1)`) on the selected text or
 * comma-delimited token under the caret.
 * Returns { text, selectionStart, selectionEnd }.
 */
export function adjustWeightAtSelection(text, selStart, selEnd, delta) {
  const str = String(text || '');
  let start = Math.max(0, Math.min(selStart ?? 0, str.length));
  let end = Math.max(start, Math.min(selEnd ?? start, str.length));

  if (start === end) {
    // Expand to current comma/newline token at paren depth 0
    let depth = 0;
    let left = start;
    while (left > 0) {
      const ch = str[left - 1];
      if (ch === ')') depth += 1;
      else if (ch === '(') depth = Math.max(0, depth - 1);
      else if (depth === 0 && (ch === ',' || ch === '\n')) break;
      left -= 1;
    }
    depth = 0;
    let right = end;
    while (right < str.length) {
      const ch = str[right];
      if (ch === '(') depth += 1;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && (ch === ',' || ch === '\n')) break;
      right += 1;
    }
    start = left;
    end = right;
  }

  // Trim surrounding whitespace & trailing comma inside the target span
  const rawSpan = str.slice(start, end);
  const leadMatch = rawSpan.match(/^\s*/);
  const trailMatch = rawSpan.match(/[\s,]*$/);
  start += leadMatch ? leadMatch[0].length : 0;
  end -= trailMatch ? trailMatch[0].length : 0;

  if (start >= end) {
    return { text: str, selectionStart: selStart, selectionEnd: selEnd };
  }

  const target = str.slice(start, end);
  let inner = target;
  let weight = 1.0;

  const weightedMatch = target.match(/^\((.+):([+-]?\d+(?:\.\d+)?)\)$/);
  if (weightedMatch) {
    inner = weightedMatch[1];
    weight = parseFloat(weightedMatch[2]);
  } else {
    const bareParenMatch = target.match(/^\(([^()]+)\)$/);
    if (bareParenMatch) {
      inner = bareParenMatch[1];
      weight = 1.1;
    }
  }

  const nextWeight = Math.max(
    0.1,
    Math.min(2.5, Math.round((weight + delta) * 100) / 100)
  );

  const replacement =
    Math.abs(nextWeight - 1.0) < 0.001
      ? inner
      : `(${inner}:${Number(nextWeight.toFixed(2))})`;

  const nextText = str.slice(0, start) + replacement + str.slice(end);
  return {
    text: nextText,
    selectionStart: start,
    selectionEnd: start + replacement.length,
  };
}

/**
 * Split a prompt into top-level comma-delimited tokens (only splitting on `,`
 * at parenthesis depth 0 so `(a, b:1.2)` stays intact).
 */
export function splitTopLevelTokens(text) {
  const str = String(text || '');
  const tokens = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      const piece = str.slice(start, i).trim();
      if (piece) tokens.push(piece);
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail) tokens.push(tail);
  return tokens;
}

/**
 * Unwrap `(inner:weight)` or `(inner)` into `{ inner, weight, isWeighted }`.
 */
export function unwrapPromptToken(token) {
  const trimmed = String(token || '').trim();
  const weightedMatch = trimmed.match(/^\((.+):([+-]?\d+(?:\.\d+)?)\)$/);
  if (weightedMatch) {
    return {
      inner: weightedMatch[1].trim(),
      weight: parseFloat(weightedMatch[2]),
      isWeighted: true,
    };
  }
  const bareParenMatch = trimmed.match(/^\(([^()]+)\)$/);
  if (bareParenMatch) {
    return {
      inner: bareParenMatch[1].trim(),
      weight: 1.1,
      isWeighted: true,
    };
  }
  return {
    inner: trimmed,
    weight: 1.0,
    isWeighted: false,
  };
}

function normalizeTagKey(value) {
  return String(value || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/_/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Check whether a prompt already contains `rawTag` (either plain or weighted).
 */
export function promptHasTag(promptText, rawTag) {
  const formatted = formatTagForInsert(rawTag, true);
  if (!formatted) return false;
  const normWhole = normalizeTagKey(formatted);
  const subTargets = formatted
    .split(',')
    .map(normalizeTagKey)
    .filter(Boolean);

  const tokens = splitTopLevelTokens(promptText);
  const unwrappedNorms = tokens.map((tok) => normalizeTagKey(unwrapPromptToken(tok).inner));

  if (unwrappedNorms.includes(normWhole)) return true;
  if (subTargets.length > 1) {
    return subTargets.every((sub) => unwrappedNorms.includes(sub));
  }
  return false;
}

/**
 * Find exact character spans `[start, end)` of top-level comma/newline tokens
 * (never splitting inside `(...)` or `[...]`).
 */
export function findTopLevelTokenSpans(text) {
  const str = String(text || '');
  const spans = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let segStart = 0;

  const pushSegment = (startIdx, endIdx) => {
    const slice = str.slice(startIdx, endIdx);
    const trimmed = slice.trim();
    if (!trimmed) return;
    const leadWs = slice.match(/^\s*/)?.[0]?.length || 0;
    const trailWs = slice.match(/\s*$/)?.[0]?.length || 0;
    spans.push({
      start: startIdx + leadWs,
      end: endIdx - trailWs,
      raw: trimmed,
    });
  };

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (parenDepth === 0 && bracketDepth === 0 && (ch === ',' || ch === '，' || ch === '\n')) {
      pushSegment(segStart, i);
      segStart = i + 1;
    }
  }
  pushSegment(segStart, str.length);
  return spans;
}

/**
 * Snap a caret position that falls strictly inside a token or weighted group
 * cleanly to the token's end boundary so inserting a new tag never splits a tag.
 */
export function snapCursorToTokenBoundary(text, pos) {
  const str = String(text || '');
  const clamped = Math.max(0, Math.min(pos, str.length));
  const spans = findTopLevelTokenSpans(str);
  for (const span of spans) {
    if (clamped > span.start && clamped < span.end) {
      return span.end;
    }
  }
  return clamped;
}

function insertEntryAtRange(current, start, end, formattedEntry) {
  const before = current.slice(0, start);
  const after = current.slice(end);

  let leftPart = '';
  if (before.trim()) {
    if (before.endsWith('\n') && before.trimEnd().endsWith(',')) {
      leftPart = before;
    } else if (before.trimEnd().endsWith(',')) {
      leftPart = `${before.trimEnd()} `;
    } else {
      leftPart = `${before.trimEnd()}, `;
    }
  }

  const afterTrimmed = after.trimStart();
  const rightClean = afterTrimmed.replace(/^[,，]\s*/, '');
  const text = rightClean
    ? `${leftPart}${formattedEntry}, ${rightClean}`
    : `${leftPart}${formattedEntry}, `;
  const caret = leftPart.length + formattedEntry.length + 2;
  return {
    text,
    selectionStart: caret,
    selectionEnd: caret,
  };
}

/**
 * Insert at cursor/selection (or exact chip slot `insertIndex`), update weight in-place,
 * or toggle a tag/preset with a staged weight (0.5..2.0).
 * Always snaps cursor positions to safe top-level token boundaries so existing tags
 * are never split mid-word or mid-weight.
 */
export function applyWeightedTagAtCursor(
  promptText,
  rawTag,
  stagedWeight = 1.0,
  { useSpaces = true, selectionStart = null, selectionEnd = null, insertIndex = null } = {}
) {
  const formatted = formatTagForInsert(rawTag, useSpaces);
  const current = String(promptText || '');
  const len = current.length;
  const rawStart =
    selectionStart === null || selectionStart === undefined
      ? len
      : Math.max(0, Math.min(Number(selectionStart), len));
  const rawEnd =
    selectionEnd === null || selectionEnd === undefined
      ? rawStart
      : Math.max(rawStart, Math.min(Number(selectionEnd), len));

  if (!formatted) {
    return {
      text: current,
      action: 'none',
      selectionStart: rawStart,
      selectionEnd: rawEnd,
      insertIndex,
    };
  }

  const roundedWeight = Math.round(Number(stagedWeight || 1.0) * 10) / 10;
  const isDefaultWeight = Math.abs(roundedWeight - 1.0) < 0.001;
  const formattedEntry = isDefaultWeight
    ? formatted
    : `(${formatted}:${roundedWeight.toFixed(1)})`;

  const normWhole = normalizeTagKey(formatted);
  const subTargets = formatted
    .split(',')
    .map(normalizeTagKey)
    .filter(Boolean);

  const spans = findTopLevelTokenSpans(current);
  const tokens = spans.map((s) => s.raw);
  const parsedTokens = tokens.map((tok) => {
    const info = unwrapPromptToken(tok);
    return {
      raw: tok,
      normInner: normalizeTagKey(info.inner),
      isWeighted: info.isWeighted,
    };
  });

  const hadTrailingComma = /,\s*$/.test(current);
  const joinTokens = (list) =>
    list.length ? `${list.join(', ')}${hadTrailingComma ? ', ' : ''}` : '';

  const exactIdx = parsedTokens.findIndex((t) => t.normInner === normWhole);

  if (exactIdx !== -1) {
    if (isDefaultWeight && !parsedTokens[exactIdx].isWeighted) {
      tokens.splice(exactIdx, 1);
      const nextText = joinTokens(tokens);
      const nextIdx =
        insertIndex !== null
          ? Math.max(0, Math.min(exactIdx < insertIndex ? insertIndex - 1 : insertIndex, tokens.length))
          : null;
      const clamped = Math.min(rawStart, nextText.length);
      return {
        text: nextText,
        action: 'removed',
        selectionStart: clamped,
        selectionEnd: clamped,
        insertIndex: nextIdx,
      };
    }
    tokens[exactIdx] = formattedEntry;
    const prefixLen =
      exactIdx === 0 ? 0 : `${tokens.slice(0, exactIdx).join(', ')}, `.length;
    const nextText = joinTokens(tokens);
    const caret = Math.min(prefixLen + formattedEntry.length, nextText.length);
    return {
      text: nextText,
      action: 'updated',
      selectionStart: caret,
      selectionEnd: caret,
      insertIndex: insertIndex !== null ? insertIndex : exactIdx + 1,
    };
  }

  if (subTargets.length > 1) {
    const allSubsPresent = subTargets.every((sub) =>
      parsedTokens.some((t) => t.normInner === sub)
    );
    if (allSubsPresent) {
      if (isDefaultWeight) {
        const remaining = tokens.filter(
          (_, idx) => !subTargets.includes(parsedTokens[idx].normInner)
        );
        const nextText = joinTokens(remaining);
        const clamped = Math.min(rawStart, nextText.length);
        return {
          text: nextText,
          action: 'removed',
          selectionStart: clamped,
          selectionEnd: clamped,
          insertIndex: insertIndex !== null ? Math.min(insertIndex, remaining.length) : null,
        };
      }
      let replacedFirst = false;
      let firstIdx = 0;
      const nextTokens = [];
      tokens.forEach((tok, idx) => {
        if (subTargets.includes(parsedTokens[idx].normInner)) {
          if (!replacedFirst) {
            firstIdx = nextTokens.length;
            nextTokens.push(formattedEntry);
            replacedFirst = true;
          }
        } else {
          nextTokens.push(tok);
        }
      });
      const prefixLen =
        firstIdx === 0 ? 0 : `${nextTokens.slice(0, firstIdx).join(', ')}, `.length;
      const nextText = joinTokens(nextTokens);
      const caret = Math.min(prefixLen + formattedEntry.length, nextText.length);
      return {
        text: nextText,
        action: 'updated',
        selectionStart: caret,
        selectionEnd: caret,
        insertIndex: insertIndex !== null ? Math.min(insertIndex, nextTokens.length) : firstIdx + 1,
      };
    }
  }

  // Exact chip-slot insertion (when Tag Chips mode has an explicit insertion cursor)
  if (Number.isInteger(insertIndex)) {
    const clampedIdx = Math.max(0, Math.min(insertIndex, spans.length));
    let safePos = current.length;
    if (clampedIdx === 0) {
      safePos = 0;
    } else if (clampedIdx < spans.length) {
      safePos = spans[clampedIdx - 1].end;
    } else {
      safePos = current.length;
    }
    const inserted = insertEntryAtRange(current, safePos, safePos, formattedEntry);
    return {
      ...inserted,
      action: 'added',
      insertIndex: clampedIdx + 1,
    };
  }

  // In text mode: never tear an existing token in half.
  // If user made a non-empty selection that starts or ends strictly inside a token,
  // snap cleanly after the end token instead of splitting the word.
  if (rawStart < rawEnd) {
    const startInside = spans.some((s) => rawStart > s.start && rawStart < s.end);
    const endInside = spans.some((s) => rawEnd > s.start && rawEnd < s.end);
    if (!startInside && !endInside) {
      const inserted = insertEntryAtRange(current, rawStart, rawEnd, formattedEntry);
      return { ...inserted, action: 'added' };
    }
  }

  const safePos = snapCursorToTokenBoundary(current, rawEnd);
  const inserted = insertEntryAtRange(current, safePos, safePos, formattedEntry);
  return { ...inserted, action: 'added' };
}

/**
 * Backward-compatible wrapper when no cursor position is provided.
 */
export function applyWeightedTagToPrompt(
  promptText,
  rawTag,
  stagedWeight = 1.0,
  { useSpaces = true } = {}
) {
  return applyWeightedTagAtCursor(promptText, rawTag, stagedWeight, { useSpaces });
}

/**
 * Format large post counts cleanly (e.g. 6042000 -> "6.0M", 12500 -> "12.5k").
 */
export function formatPostCount(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(n);
}
