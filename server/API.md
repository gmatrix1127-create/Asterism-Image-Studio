# Asterism Studio Backend API Contract

- **Base URL**: `http://127.0.0.1:8765`
- **WebSocket**: `ws://127.0.0.1:8765/ws/progress`
- **Static Web Root**: `GET /` serves `<studio_root>/web/index.html` (and static assets under `/styles/*`, `/js/*`, `/assets/*`).
- **Error Format**: All 4xx/5xx API errors return JSON `{ "error": "<human-readable message>", ... }`.

---

## 1. System & Model Status

### `GET /api/status`
Returns ComfyUI online state, system VRAM/RAM stats (when online), queue counts, and available checkpoints/LoRAs categorized by architecture (`krea2`, `sdxl_illustrious`, `other`).

**Response `200 OK`:**
```json
{
  "comfy_online": true,
  "comfy_starting": false,
  "comfy_managed": false,
  "comfy_url": "http://127.0.0.1:8188",
  "system": {
    "os": "win32",
    "comfyui_version": "0.46.0",
    "gpu_name": "NVIDIA GeForce RTX 4060 Laptop GPU",
    "vram_total_bytes": 8585216000,
    "vram_free_bytes": 6178446074,
    "vram_used_bytes": 2406769926,
    "vram_total_mb": 8187,
    "vram_used_mb": 2295,
    "vram_free_mb": 5892,
    "ram_total_bytes": 68319526912,
    "ram_free_bytes": 38289629184,
    "ram_used_bytes": 30029897728,
    "ram_total_gb": 63.6,
    "ram_used_gb": 28.0,
    "ram_free_gb": 35.7
  },
  "queue": {
    "running": 0,
    "pending": 0
  },
  "models": {
    "checkpoints": [
      {
        "name": "waiIllustriousSDXL_v160.safetensors",
        "display_name": "waiIllustriousSDXL_v160",
        "arch": "sdxl_illustrious",
        "recommended": true
      }
    ],
    "diffusion_models": ["krea2_turbo_fp8_scaled.safetensors"],
    "text_encoders": ["qwen3vl_4b_fp8_scaled.safetensors"],
    "vaes": ["qwen_image_vae.safetensors"],
    "samplers": ["er_sde", "euler_ancestral", "euler", "dpmpp_2m", "dpmpp_2m_sde"],
    "schedulers": ["simple", "normal", "karras", "exponential", "sgm_uniform", "beta"],
    "loras": [
      {
        "name": "kieed_v1_epoch20.safetensors",
        "display_name": "kieed_v1_epoch20",
        "arch": "krea2",
        "trigger": "kieed style",
        "default_active": true,
        "default_strength": 0.62,
        "description": "主力电影级光影与利落线稿"
      },
      {
        "name": "kazutake-hazano_k2_v1.safetensors",
        "display_name": "kazutake-hazano_k2_v1",
        "arch": "krea2",
        "trigger": "4x0style",
        "default_active": true,
        "default_strength": 0.20,
        "description": "柔和少女面部与叙事氛围"
      },
      {
        "name": "krea2-masterpieces-v51.safetensors",
        "display_name": "krea2-masterpieces-v51",
        "arch": "krea2",
        "trigger": "masterpiece, very aesthetic",
        "default_active": true,
        "default_strength": 0.40,
        "description": "降权保留细节、避免大众脸"
      }
    ],
    "loras_by_arch": {
      "krea2": ["..."],
      "sdxl_illustrious": ["..."],
      "other": ["..."]
    }
  }
}
```
*(When `comfy_online` is `false`, `system` is `null` and `queue` is `{"running": 0, "pending": 0}`; `models` is still populated from local disk scan.)*

---

## 2. ComfyUI Lifecycle Control

### `POST /api/comfy/start`
Safely launches ComfyUI Portable (`127.0.0.1:8188`) if not already running or starting. Never launches a duplicate process.

**Response `200 OK`:**
```json
{
  "ok": true,
  "status": "starting",
  "pid": 12345,
  "message": "正在启动 ComfyUI..."
}
```
Possible `status` values: `"starting"`, `"already_running"`.

### `POST /api/comfy/stop`
Terminates the managed ComfyUI child process to free VRAM. If ComfyUI was started externally (not spawned by Studio), triggers `/free` (`unload_models=true, free_memory=true`) and reports `status: "external_freed"`.

**Response `200 OK`:**
```json
{
  "ok": true,
  "status": "stopped",
  "managed": true,
  "message": "ComfyUI 已关闭，显存已释放"
}
```
Possible `status` values: `"stopped"`, `"already_stopped"`, `"external_freed"`.

---

## 3. Tag Preset Library & Bilingual Autocomplete

### `GET /api/tags/categories`
Returns all 13 SixGod JSON preset files loaded in order, preserving subcategories and items.

**Response `200 OK`:**
```json
{
  "total_categories": 13,
  "total_items": 2213,
  "categories": [
    {
      "id": "01起手式",
      "name": "起手式",
      "filename": "01起手式.json",
      "item_count": 137,
      "subcategories": [
        {
          "name": "正面起手",
          "items": [
            { "label": "简单起手", "tag": "best quality,masterpiece" }
          ]
        }
      ]
    }
  ]
}
```

### `GET /api/tags/search?q=<query>&limit=30`
Searches merged `danbooru.csv` (140,782 tags) + `Tags-zh-full-pack.csv` (Chinese translations, including alias-linked translations) in memory. Matches Chinese translation, English tag (space or underscore), or aliases, ranked by match quality (exact > prefix > alias exact > substring > alias substring) then Danbooru post frequency.

- `q`: search text (empty string returns top popular tags)
- `limit`: integer `1..100` (default `30`)

**Response `200 OK`:**
```json
{
  "query": "银发",
  "count": 2,
  "results": [
    {
      "tag": "silver_hair",
      "display": "silver hair",
      "zh": "银发",
      "category": 0,
      "category_name": "general",
      "post_count": 325410,
      "aliases": ["grey_hair"]
    }
  ]
}
```
Category codes (`category` -> `category_name`):
- `0`: `"general"`
- `1`: `"artist"`
- `3`: `"copyright"`
- `4`: `"character"`
- `5`: `"meta"`
- other: `"other"`

---

## 4. Generation & Cancellation

### `POST /api/generate`
Builds a native ComfyUI API prompt graph for `"krea2"` or `"wai"` mode, prepends active LoRA trigger words to `positive` without mutating stored user prompt text, submits to ComfyUI `/prompt`, and records metadata in `Studio/server/history.json`.

**Request Body:**
```json
{
  "mode": "krea2",
  "positive": "Cinematic anime illustration...",
  "negative": "",
  "width": 1600,
  "height": 900,
  "steps": 10,
  "cfg": 1.0,
  "sampler": "er_sde",
  "scheduler": "simple",
  "seed": -1,
  "batch_size": 1,
  "checkpoint": "waiIllustriousSDXL_v160.safetensors",
  "loras": [
    {
      "name": "kieed_v1_epoch20.safetensors",
      "strength": 0.62,
      "trigger": "kieed style",
      "active": true
    }
  ]
}
```
Notes:
- `seed`: `-1` (or `null`) generates a random JS-safe integer (`1 .. 2^48-1`).
- `loras`: items with `active: false` / `enabled: false` / `strength == 0` are ignored. `trigger` falls back to known default trigger if omitted.
- In `krea2` mode: `UNETLoader` (`krea2_turbo_fp8_scaled.safetensors`) + `CLIPLoader` (`qwen3vl_4b_fp8_scaled.safetensors`, `type="krea2"`) + `VAELoader` (`qwen_image_vae.safetensors`) + chained `LoraLoaderModelOnly` + `ConditioningZeroOut` negative + `EmptyLatentImage` + `KSampler` + `VAEDecode` + `SaveImage` (`filename_prefix="Novel_Studio_Krea2"`).
- In `wai` mode: `CheckpointLoaderSimple` (`checkpoint` or `waiIllustriousSDXL_v160.safetensors`) + `CLIPSetLastLayer(-2)` + chained `LoraLoader` + `CLIPTextEncode` (positive & negative) + `EmptyLatentImage` + `KSampler` + `VAEDecode` + `SaveImage` (`filename_prefix="Novel_Studio_WAI"`).

**Response `200 OK`:**
```json
{
  "prompt_id": "8f2a9c40-...",
  "seed": 482910384712,
  "mode": "krea2",
  "number": 1,
  "params": {
    "mode": "krea2",
    "positive": "Cinematic anime illustration...",
    "negative": "",
    "resolved_positive": "kieed style, Cinematic anime illustration...",
    "width": 1600,
    "height": 900,
    "steps": 10,
    "cfg": 1.0,
    "sampler": "er_sde",
    "scheduler": "simple",
    "seed": 482910384712,
    "batch_size": 1,
    "checkpoint": null,
    "loras": [
      { "name": "kieed_v1_epoch20.safetensors", "strength": 0.62, "trigger": "kieed style", "active": true }
    ]
  }
}
```
Errors: `400` on invalid params or ComfyUI prompt validation failure; `503` if ComfyUI is offline.

### `POST /api/interrupt`
Proxies ComfyUI `POST /interrupt` to cancel active generation. Optional JSON body `{ "prompt_id": "..." }`.

**Response `200 OK`:**
```json
{ "ok": true }
```

---

## 5. Live Progress WebSocket

### `WS /ws/progress`
Persistent WebSocket bridge to ComfyUI `ws://127.0.0.1:8188/ws` with automatic reconnection when ComfyUI starts or stops. All messages sent to browser clients are JSON text frames with `{ "type": "<event>", "data": { ... } }`:

- `bridge_status`: `{ "type": "bridge_status", "data": { "comfy_online": true, "queue_running": 0, "queue_pending": 0 } }` (emitted immediately on connect and whenever ComfyUI WS connects/disconnects)
- `status`: `{ "type": "status", "data": { "queue_running": 1, "queue_pending": 0 } }`
- `execution_start`: `{ "type": "execution_start", "data": { "prompt_id": "..." } }`
- `executing`: `{ "type": "executing", "data": { "prompt_id": "...", "node": "23" } }` (`node` is `null` when prompt execution completes)
- `progress`: `{ "type": "progress", "data": { "value": 4, "max": 10, "percent": 40.0, "prompt_id": "...", "node": "23" } }`
- `preview`: `{ "type": "preview", "data": { "data_url": "data:image/jpeg;base64,...", "prompt_id": "..." } }`
- `executed`: `{ "type": "executed", "data": { "prompt_id": "...", "node": "25", "images": [ { "filename": "...", "subfolder": "", "type": "output", "url": "/api/image?filename=...&subfolder=&type=output" } ] } }`
- `execution_success`: `{ "type": "execution_success", "data": { "prompt_id": "..." } }`
- `execution_interrupted`: `{ "type": "execution_interrupted", "data": { "prompt_id": "...", "node_type": "KSampler" } }`
- `execution_error`: `{ "type": "execution_error", "data": { "prompt_id": "...", "node_id": "...", "node_type": "...", "message": "..." } }`

---

## 6. History, Image Serving & Archival

### `GET /api/history?limit=50&mode=`
Returns persisted generation history newest-first. Optional `mode` (`krea2` | `wai`) and `limit` (`1..200`, default `50`).

**Response `200 OK`:**
```json
{
  "total": 1,
  "items": [
    {
      "prompt_id": "8f2a9c40-...",
      "mode": "krea2",
      "created_at": "2026-12-15T15:30:00Z",
      "timestamp_ms": 1797348600000,
      "status": "completed",
      "params": {
        "mode": "krea2",
        "positive": "...",
        "negative": "",
        "resolved_positive": "...",
        "width": 1600,
        "height": 900,
        "steps": 10,
        "cfg": 1.0,
        "sampler": "er_sde",
        "scheduler": "simple",
        "seed": 482910384712,
        "batch_size": 1,
        "checkpoint": null,
        "loras": []
      },
      "images": [
        {
          "filename": "Novel_Studio_Krea2_00001_.png",
          "subfolder": "",
          "type": "output",
          "url": "/api/image?filename=Novel_Studio_Krea2_00001_.png&subfolder=&type=output",
          "exists": true
        }
      ],
      "archived": false,
      "archived_files": []
    }
  ]
}
```

### `GET /api/image?filename=<name>&subfolder=<sub >&type=<output|temp|input|archive>&download=0`
Serves generated or archived images cleanly:
- Proxies ComfyUI `/view` when online, with automatic local disk fallback (`<comfy_dir>/ComfyUI/{type}/...`) so history images remain viewable even when ComfyUI is stopped!
- When `type=archive`, serves directly from `<archive_dir>/`.
- When `download=1`, adds `Content-Disposition: attachment; filename="..."`.

### `POST /api/archive`
Copies a generated image into `<archive_dir>/` with a clean unique filename. Supports optional horizontal mirror flip (`flip_h: true`).

**Request Body:**
```json
{
  "filename": "Novel_Studio_Krea2_00001_.png",
  "subfolder": "",
  "type": "output",
  "flip_h": false,
  "custom_name": "",
  "prompt_id": "8f2a9c40-..."
}
```

**Response `200 OK`:**
```json
{
  "ok": true,
  "filename": "Novel_Studio_Krea2_00001_.png",
  "saved_path": "<archive_dir>/Novel_Studio_Krea2_00001_.png",
  "url": "/api/image?type=archive&filename=Novel_Studio_Krea2_00001_.png",
  "flip_h": false
}
```

### `DELETE /api/history/{prompt_id}?filename=<name>&subfolder=<sub >&delete_file=1`
Deletes a single generated image from a history entry (removing the entry itself if `images` becomes empty), or deletes the entire history entry if `filename` is omitted.

- `prompt_id` (path): History record ID. Returns `404` if not found.
- `filename` (query, optional): Specific image filename to remove from `item.images`. Returns `404` if not present in the record.
- `subfolder` (query, optional): Subfolder of the target image when `filename` is specified.
- `delete_file` (query, optional, default `"1"`): When truthy (`1`, `true`, `yes`), safely deletes the corresponding output PNG file(s) inside ComfyUI's `output` folder (strictly path-traversal guarded; never touches `Novel\测试图\` archive files; ignores already-missing files on disk).

**Response `200 OK`:**
```json
{
  "ok": true,
  "prompt_id": "8f2a9c40-...",
  "deleted_images": ["Novel_Studio_Krea2_00001_.png"],
  "deleted_files": ["<comfy_dir>/ComfyUI/output/Novel_Studio_Krea2_00001_.png"],
  "item_removed": true
}
```
Errors: `400` on invalid/unsafe `filename` or `subfolder` query parameters; `404` if `prompt_id` or `filename` is not found.
