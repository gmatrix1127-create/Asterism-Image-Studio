/**
 * Asterism Studio — Backend REST & WebSocket API client.
 */

export class ApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

function getFriendlyHttpError(status) {
  if (status === 400) return '请求参数有误，请检查设置';
  if (status === 404) return '未找到请求的资源';
  if (status === 503) return 'ComfyUI 服务未就绪，请先启动引擎';
  if (status >= 500) return '本地服务处理异常，请稍后重试';
  return '网络请求失败，请检查 Studio 服务是否运行';
}

async function requestJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError('无法连接到 Asterism Studio 本地服务', 0, null);
  }

  let data = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const msg =
      (data && typeof data.error === 'string' && data.error.trim()) ||
      getFriendlyHttpError(response.status);
    throw new ApiError(msg, response.status, data);
  }

  return data;
}

export function fetchStatus() {
  return requestJson('/api/status');
}

export function startComfy() {
  return requestJson('/api/comfy/start', { method: 'POST' });
}

export function stopComfy() {
  return requestJson('/api/comfy/stop', { method: 'POST' });
}

export function fetchTagCategories() {
  return requestJson('/api/tags/categories');
}

export function searchTags(query, limit = 25, signal = undefined) {
  const params = new URLSearchParams({
    q: query ?? '',
    limit: String(limit),
  });
  return requestJson(`/api/tags/search?${params.toString()}`, { signal });
}

export function lookupTagTranslations(tags, signal = undefined) {
  return requestJson('/api/tags/lookup', {
    method: 'POST',
    body: JSON.stringify({ tags }),
    signal,
  });
}

export function fetchCustomTags() {
  return requestJson('/api/tags/custom');
}

export function saveCustomTags(payload) {
  return requestJson('/api/tags/custom', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function parseImageMetadata(file) {
  const form = new FormData();
  form.append('file', file, file?.name || 'image.png');
  let response;
  try {
    response = await fetch('/api/parse-image-meta', {
      method: 'POST',
      body: form,
    });
  } catch {
    throw new ApiError('无法连接到 Asterism Studio 本地服务', 0, null);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new ApiError(
      (data && data.error) || getFriendlyHttpError(response.status),
      response.status,
      data
    );
  }
  return data;
}

export function submitGenerate(payload) {
  return requestJson('/api/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function interruptGeneration(promptId = null) {
  return requestJson('/api/interrupt', {
    method: 'POST',
    body: JSON.stringify(promptId ? { prompt_id: promptId } : {}),
  });
}

export function fetchHistory(limit = 50, mode = '') {
  const params = new URLSearchParams({ limit: String(limit) });
  if (mode) params.set('mode', mode);
  return requestJson(`/api/history?${params.toString()}`);
}

export function archiveImage(payload) {
  return requestJson('/api/archive', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteHistoryImage(
  promptId,
  filename = '',
  subfolder = '',
  deleteFile = true
) {
  const params = new URLSearchParams({
    delete_file: deleteFile ? '1' : '0',
  });
  if (filename) params.set('filename', filename);
  if (subfolder) params.set('subfolder', subfolder);
  return requestJson(
    `/api/history/${encodeURIComponent(promptId)}?${params.toString()}`,
    { method: 'DELETE' }
  );
}

export function batchDeleteHistoryImages(items, deleteFile = true) {
  return requestJson('/api/history/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ items, delete_file: deleteFile }),
  });
}

export function openOutputFolder() {
  return requestJson('/api/open-output', { method: 'POST' });
}

export function buildImageUrl({ filename, subfolder = '', type = 'output', download = false }) {
  const params = new URLSearchParams({
    filename: filename || '',
    subfolder: subfolder || '',
    type: type || 'output',
  });
  if (download) {
    params.set('download', '1');
  }
  return `/api/image?${params.toString()}`;
}

/**
 * Reconnecting WebSocket client for `/ws/progress`.
 */
export class ProgressSocket {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.ws = null;
    this.reconnectDelay = 1000;
    this.reconnectTimer = null;
    this.closedManually = false;
  }

  connect() {
    this.closedManually = false;
    this._clearTimer();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/progress`;

    try {
      this.ws = new WebSocket(url);
    } catch {
      this._scheduleReconnect();
      return;
    }

    this.ws.addEventListener('open', () => {
      this.reconnectDelay = 1000;
    });

    this.ws.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      try {
        const msg = JSON.parse(event.data);
        if (msg && msg.type && typeof this.onEvent === 'function') {
          this.onEvent(msg.type, msg.data || {});
        }
      } catch {
        // Ignore non-JSON frames safely.
      }
    });

    this.ws.addEventListener('close', () => {
      this.ws = null;
      if (!this.closedManually) {
        this._scheduleReconnect();
      }
    });

    this.ws.addEventListener('error', () => {
      // Close event handles clean backoff reconnect.
    });
  }

  close() {
    this.closedManually = true;
    this._clearTimer();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  _clearTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _scheduleReconnect() {
    this._clearTimer();
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(5000, Math.round(this.reconnectDelay * 1.6));
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }
}
