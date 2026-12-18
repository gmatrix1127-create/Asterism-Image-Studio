# Asterism Studio — Visual Design & DOM Contract (`DESIGN_SPEC.md`)

> Aesthetic lineage: **Asterism / 符星** — Layered matte moonlight white (`#F8FAF5`), subtle sage-mist tint (`#E8EEE7`), deep charcoal-pine contrast (`#1B2B22` / `#263A2E`), and restrained brand emerald piping (`#22B07A` light / `#3CCB8E` dark). Minimal, calm, architectural, zero visual clutter.

---

## 1. Brand Logo & Asset Rules (Mandatory)

1. **NEVER use the A+M one-stroke graphic logo anywhere in Studio.**
2. **Wordmark (`AgibotDisplay`)**:
   - Font files live in `web/assets/fonts/` (`AgibotDisplay-Light.ttf`, `AgibotDisplay-Regular.ttf`, `AgibotDisplay-Bold.ttf`) and are declared via `@font-face` in `web/styles/tokens.css`.
   - Because `AgibotDisplay` ink occupies only the bottom ~30% of its em-box (`15.1:1` aspect ratio), **do NOT render the header wordmark as raw HTML text with `align-items: center`**.
   - Instead, render the tight ink-bounding-box SVG wordmark extracted from `AgibotDisplay-Regular.ttf` (`web/assets/asterism-wordmark.svg`, `viewBox="0 0 9118 603.75"`) **inline** inside `.brand-lockup` with `class="brand-wordmark"` and `fill="currentColor"` so it automatically picks up `color: var(--accent)` (`#22B07A` in light theme, `#3CCB8E` in dark theme) and centers on its true ink midpoint with zero vertical sink:

```html
<a class="brand-lockup" href="/" aria-label="Asterism Studio">
  <svg class="brand-wordmark" viewBox="0 0 9118 603.75" width="196.33" height="13" role="img" aria-label="Asterism">
    <path fill="currentColor" d="M476 56.75 0 603.75H148L560 129.75Q599 94.75 639 129.75L1050 603.75H1199L723 56.75Q690 18.75 644.5 6.25Q599 -6.25 554.0 6.25Q509 18.75 476 56.75ZM2374 19.75H1502Q1432 19.75 1383.0 68.75Q1334 117.75 1334 187.75V199.75Q1334 269.75 1383.0 318.75Q1432 367.75 1502 367.75H2222Q2245 367.75 2261.5 384.25Q2278 400.75 2278 423.75V435.75Q2278 458.75 2261.5 475.25Q2245 491.75 2222 491.75H1350V603.75H2222Q2292 603.75 2341.0 554.75Q2390 505.75 2390 435.75V423.75Q2390 353.75 2341.0 304.75Q2292 255.75 2222 255.75H1502Q1479 255.75 1462.5 239.25Q1446 222.75 1446 199.75V187.75Q1446 164.75 1462.5 148.25Q1479 131.75 1502 131.75H2374ZM3626 19.75H2570V131.75H3042V603.75H3154V131.75H3626ZM4862 131.75V19.75H4006Q3923 19.75 3864.5 78.25Q3806 136.75 3806 219.75V403.75Q3806 486.75 3864.5 545.25Q3923 603.75 4006 603.75H4862V491.75H4006Q3970 491.75 3944.0 465.75Q3918 439.75 3918 403.75V219.75Q3918 183.75 3944.0 157.75Q3970 131.75 4006 131.75ZM4782 367.75V255.75H4042V367.75ZM5950 19.75H5062V131.75H5950Q5973 131.75 5989.5 148.25Q6006 164.75 6006 187.75V199.75Q6006 222.75 5989.5 239.25Q5973 255.75 5950 255.75H5062V603.75H5174V367.75H5695L5931 603.75H6089L5853 367.75H5950Q6020 367.75 6069.0 318.75Q6118 269.75 6118 199.75V187.75Q6118 117.75 6069.0 68.75Q6020 19.75 5950 19.75ZM6430 603.75V19.75H6318V603.75ZM7670 19.75H6798Q6728 19.75 6679.0 68.75Q6630 117.75 6630 187.75V199.75Q6630 269.75 6679.0 318.75Q6728 367.75 6798 367.75H7518Q7541 367.75 7557.5 384.25Q7574 400.75 7574 423.75V435.75Q7574 458.75 7557.5 475.25Q7541 491.75 7518 491.75H6646V603.75H7518Q7588 603.75 7637.0 554.75Q7686 505.75 7686 435.75V423.75Q7686 353.75 7637.0 304.75Q7588 255.75 7518 255.75H6798Q6775 255.75 6758.5 239.25Q6742 222.75 6742 199.75V187.75Q6742 164.75 6758.5 148.25Q6775 131.75 6798 131.75H7670ZM9118 603.75V75.75Q9118 52.75 9101.5 36.25Q9085 19.75 9062 19.75H8975Q8958 19.75 8943 29.75L8525 317.75Q8502 331.75 8479 317.75L8061 29.75Q8046 19.75 8029 19.75H7942Q7919 19.75 7902.5 36.25Q7886 52.75 7886 75.75V603.75H7998V122.75L8416 410.75Q8502 463.75 8588 410.75L9006 122.75V603.75Z"/>
  </svg>
  <span class="brand-divider" aria-hidden="true"></span>
  <span class="brand-sub">STUDIO</span>
</a>
```

3. **Favicon**:
   - Include `<link rel="icon" type="image/svg+xml" href="/assets/favicon.svg" />` in `<head>`.

4. **Stylesheet Load Order (`index.html`)**:
```html
<link rel="stylesheet" href="/styles/tokens.css" />
<link rel="stylesheet" href="/styles/layout.css" />
<link rel="stylesheet" href="/styles/components.css" />
<link rel="stylesheet" href="/styles/drawer.css" />
```

---

## 2. Theme & Root Attributes

Set on `<html>`:
- `data-theme="light"` (default) or `data-theme="dark"`
- `data-mode="krea2"` (default) or `data-mode="wai"`

Important CSS hook: `.negative-section` is automatically hidden when `html[data-mode="krea2"]` and visible when `html[data-mode="wai"]`, and `[data-wai-only]` elements follow the same rule cleanly.

---

## 3. Complete Page DOM Architecture

### 3.1 Top Header (`<header class="app-header">`)

Height: `56px`, sticky top, translucent frosted moonlight/obsidian glass with `1px` bottom hairline. Three-slot layout (`left` / `center` / `right`):

```html
<header class="app-header">
  <div class="header-left">
    <!-- .brand-lockup (inline SVG wordmark + divider + STUDIO) -->
  </div>

  <nav class="mode-switcher" id="mode-switcher" aria-label="生成模式切换">
    <button type="button" class="mode-pill is-active" data-mode="krea2" id="mode-krea2-btn">
      <span class="mode-dot"></span>
      <span>Krea 2 · 电影叙事</span>
    </button>
    <button type="button" class="mode-pill" data-mode="wai" id="mode-wai-btn">
      <span class="mode-dot"></span>
      <span>WAI · 全能标签</span>
    </button>
  </nav>

  <div class="header-right">
    <button type="button" class="status-pill" id="comfy-status-btn" data-state="offline" title="点击启动或停止 ComfyUI">
      <span class="status-dot"></span>
      <span class="status-label" id="comfy-status-label">ComfyUI 未启动</span>
      <span class="status-meta" id="comfy-status-meta"></span>
    </button>

    <button type="button" class="icon-btn theme-toggle" id="theme-toggle-btn" aria-label="切换明暗主题" title="切换明暗主题">
      <!-- Crisp inline sun / moon SVG icons toggled via [data-theme] -->
    </button>
  </div>
</header>
```

Status pill `[data-state]` visual states:
- `data-state="offline"` — muted grey dot, calm outline
- `data-state="starting"` — amber dot (`--warning`) with gentle pulse
- `data-state="online"` — crisp emerald dot (`--accent`) + `--accent-soft` tint
- `data-state="busy"` — emerald pulse + queue/VRAM meta text

---

### 3.2 Top Push-Down Horizontal Tag Shelf (`<section class="tag-shelf" id="tag-drawer">`)

Placed **directly between `.app-header` and `.workspace` in normal document flow** (NO modal overlay, NO blurred backdrop, NO dimming). Inside `.tag-shelf-inner`, `.tag-shelf-container` is centered at **~2/3 viewport width** (`width: min(68vw, 1140px); min-width: min(760px, calc(100% - 24px)); margin: 0 auto;`) in an elevated Asterism architectural card frame so tags are effortless to scan without neck-turning. When opened, `.tag-shelf.is-open` expands smoothly downward and pushes `.workspace` below it with **strict 0.00px horizontal shift**.

```html
<section class="tag-shelf" id="tag-drawer" aria-hidden="true" aria-label="标签预设库">
  <div class="tag-shelf-inner">
    <div class="tag-shelf-container">
      <div class="shelf-toolbar">
        <div class="drawer-title-group">
          <h2 class="drawer-title">标签预设库</h2>
          <span class="drawer-subtitle" id="drawer-total-badge">SixGod · 13 分类</span>
        </div>

        <div class="drawer-search-wrap">
          <input
            type="search"
            id="drawer-search-input"
            class="drawer-search-input"
            placeholder="搜索中文含义或英文标签…"
          />
        </div>

        <div class="shelf-toolbar-actions">
          <span class="drawer-hint-pill" id="drawer-click-hint">左键 +正向 · 右键 +负向 · 悬停调权重</span>
          <button type="button" class="icon-btn icon-btn--sm" id="drawer-close-btn" aria-label="关闭预设库" title="收起预设库 (Esc)">✕</button>
        </div>
      </div>

      <!-- Row 1: Horizontal 13-category pill strip -->
      <nav class="drawer-rail" id="drawer-rail" aria-label="预设主分类">
        <button type="button" class="rail-item is-active" data-category="01起手式">
          <span class="rail-name">起手式</span>
          <span class="rail-count">120</span>
        </button>
      </nav>

      <!-- Row 2: Horizontal subcategory pill strip for active category -->
      <nav class="drawer-subrail" id="drawer-subrail" aria-label="预设子分类">
        <button type="button" class="subrail-item is-active" data-subcategory="__all__">
          <span class="rail-name">全部</span>
          <span class="rail-count">120</span>
        </button>
      </nav>

      <!-- User-resizable scrollable multi-column tag grid (default --shelf-body-height: 300px) -->
      <div class="drawer-content" id="drawer-content">
        <section class="tag-group">
          <h3 class="tag-group-title">正面起手</h3>
          <div class="tag-chip-grid">
            <div class="tag-chip" data-tag="best quality,masterpiece" data-label="简单起手" data-weight="1.0">
              <button type="button" class="tag-weight-btn tag-weight-dec" aria-label="权重减 0.1" title="权重 -0.1">−</button>
              <button type="button" class="tag-chip-body" title="简单起手 — best quality, masterpiece">
                <span class="tag-chip-top">
                  <span class="tag-chip-zh">简单起手</span>
                  <span class="tag-weight-badge">1.0</span>
                </span>
                <span class="tag-chip-en">best quality, masterpiece</span>
              </button>
              <button type="button" class="tag-weight-btn tag-weight-inc" aria-label="权重加 0.1" title="权重 +0.1">+</button>
            </div>
          </div>
        </section>
      </div>

      <!-- Bottom drag-to-resize handle -->
      <div
        class="shelf-resize-handle"
        id="shelf-resize-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="拖拽调整标签库高度"
        title="上下拖拽调整预设库高度"
      >
        <span class="shelf-resize-grip" aria-hidden="true"></span>
      </div>
    </div>
  </div>
</section>
```

Shelf & chip state hooks for `frontend`:
- Toggle `.is-open` on `#tag-drawer` (and `aria-hidden="false"` / `"true"`), plus `.is-active` on `#open-drawer-btn` when open.
- **No `.drawer-backdrop`**: do not render or show any scrim/blur over `.workspace`.
- **Subcategory bar (`.drawer-subrail` / `#drawer-subrail`)**: render `全部` (`data-subcategory="__all__"`) plus each subcategory pill (`.subrail-item` with `.is-active` state). Hide `#drawer-subrail` via `.is-hidden` while a search query is active if filtering globally.
- **Drag-to-resize height (`#shelf-resize-handle`)**: update `--shelf-body-height` on `#tag-drawer` (or `document.documentElement`) in px (clamped `180px`–`620px`) while dragging, toggle `.is-resizing` on `#tag-drawer` during drag so transitions stay crisp/instantaneous, and persist in `localStorage` (`asterism_studio_shelf_height`).
- **Per-tag staged weight (`±0.1`, range `0.5`–`2.0`, default `1.0`)**:
  - Use `<div class="tag-chip">` wrapping three sibling `<button>` elements (`.tag-weight-dec`, `.tag-chip-body`, `.tag-weight-inc`) — valid HTML5, zero nested `<button>`, and zero layout shift on hover!
  - Left `−` (`.tag-weight-dec`) and right `+` (`.tag-weight-inc`) buttons are revealed on `.tag-chip:hover`, `:focus-within`, and whenever `.tag-chip.has-weight` is active (i.e., `weight !== 1.0`).
  - Toggle `.has-weight` on `.tag-chip` and update `.tag-weight-badge` text (e.g., `1.2`) whenever staged weight `!== 1.0`. When returned to `1.0`, remove `.has-weight` (CSS automatically hides `.tag-weight-badge`).
  - Toggle `.is-active` on `.tag-chip` when present (plain or weighted) in positive prompt, and `.is-negative` when present in negative prompt.

---

### 3.3 Main Two-Column Workspace (`<main class="workspace">`)

Desktop (`>= 1024px`): `grid-template-columns: minmax(410px, 42%) minmax(0, 1fr)`, `gap: 24px`, `padding: 20px 24px 22px`, `max-width: 1800px`, `height: calc(100vh - 56px)`, `min-height: 620px`. Root `html` uses `overflow-y: scroll; scrollbar-gutter: stable;` while `body` scrolls naturally (`min-height: 100vh`) so expanding `.tag-shelf.is-open` pushes `.workspace` downward with **strictly 0.00px horizontal shift** and never clips `.control-footer` or `.stage-pane`.

#### Left Column: Controls (`<section class="control-pane">`)

Contains `.control-scroll` (scrollable column of **only 3 calm cards**) + sticky `.control-footer`.

##### Card 1: Prompt Card (`<section class="panel-card prompt-card">`)

```html
<section class="panel-card prompt-card">
  <div class="card-header">
    <div class="card-title-group">
      <h2 class="card-title">提示词</h2>
      <span class="card-badge" id="prompt-mode-hint">自然语言叙事</span>
    </div>
    <button type="button" class="ghost-pill-btn" id="open-drawer-btn">
      <!-- SVG tag icon -->
      <span>标签预设库</span>
    </button>
  </div>

  <div class="prompt-field-wrap" id="positive-wrap">
    <textarea
      id="positive-prompt"
      class="prompt-textarea"
      rows="5"
      spellcheck="false"
      placeholder="..."
    ></textarea>
    <!-- Floating Autocomplete mounted inside .prompt-field-wrap (or positioned cleanly by autocomplete.js) -->
    <div class="autocomplete-popup is-hidden" id="autocomplete-popup" role="listbox"></div>
  </div>

  <!-- Smoothly hidden in Krea 2 mode, shown in WAI mode -->
  <div class="negative-section" id="negative-section">
    <div class="field-subhead">
      <label class="field-label" for="negative-prompt">负向排除词</label>
      <button type="button" class="micro-text-btn" id="reset-negative-btn">恢复默认</button>
    </div>
    <div class="prompt-field-wrap" id="negative-wrap">
      <textarea
        id="negative-prompt"
        class="prompt-textarea prompt-textarea--compact"
        rows="3"
        spellcheck="false"
        placeholder="..."
      ></textarea>
    </div>
  </div>

  <div class="prompt-footer-bar">
    <span class="micro-hint">输入逗号自动联想 · Ctrl + ↑/↓ 微调权重</span>
    <label class="micro-toggle" title="插入标签时自动将下划线替换为空格">
      <input type="checkbox" id="autocomplete-spaces-toggle" checked />
      <span>空格分词</span>
    </label>
  </div>
</section>
```

**Autocomplete Dropdown Item Markup** (inside `.autocomplete-popup`):
```html
<button type="button" class="ac-item is-selected" role="option" data-tag="silver_hair">
  <span class="ac-cat-dot" data-category="0"></span>
  <span class="ac-main">
    <span class="ac-en">silver hair</span>
    <span class="ac-zh">银发</span>
  </span>
  <span class="ac-count">1.4M</span>
</button>
```
`data-category` supports Danbooru category numbers: `0` (General), `1` (Artist), `3` (Copyright), `4` (Character), `5` (Meta).

##### Card 2: Format & Essentials Card (`<section class="panel-card params-card">`)

```html
<section class="panel-card params-card">
  <div class="card-header">
    <h2 class="card-title">画幅与参数</h2>
    <span class="summary-chip" id="params-summary-chip">1600 × 900 · 10步</span>
  </div>

  <!-- 4 quick aspect ratio pill buttons -->
  <div class="aspect-pills" id="aspect-pills">
    <button type="button" class="aspect-pill is-active" data-width="1600" data-height="900">
      <span class="aspect-name">16:9 电影</span>
      <span class="aspect-dim">1600×900</span>
    </button>
    <!-- ... -->
  </div>

  <!-- Clean Seed Row -->
  <div class="seed-row">
    <span class="field-label">随机种子</span>
    <div class="seed-controls">
      <div class="segmented-mini" id="seed-mode-switch">
        <button type="button" class="seg-mini-btn is-active" data-seed-mode="random">随机</button>
        <button type="button" class="seg-mini-btn" data-seed-mode="fixed">固定</button>
      </div>
      <input type="number" id="seed-input" class="compact-input mono-input" placeholder="随机" />
      <button type="button" class="icon-btn icon-btn--sm" id="seed-roll-btn" title="随机生成种子">
        <!-- Dice / refresh SVG -->
      </button>
    </div>
  </div>

  <!-- COLLAPSED BY DEFAULT (<details> without open attribute) -->
  <details class="advanced-accordion" id="advanced-details">
    <summary class="advanced-summary">
      <span class="advanced-summary-left">
        <svg class="advanced-chevron" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M6 4l4 4-4 4"/>
        </svg>
        <span>高级参数</span>
      </span>
      <span class="advanced-preview" id="advanced-preview-text">er_sde · simple · CFG 1.0</span>
    </summary>

    <div class="advanced-grid">
      <label class="form-field">
        <span class="field-label">宽 Width</span>
        <input type="number" id="param-width" class="compact-input mono-input" min="256" max="4096" step="8" />
      </label>
      <label class="form-field">
        <span class="field-label">高 Height</span>
        <input type="number" id="param-height" class="compact-input mono-input" min="256" max="4096" step="8" />
      </label>
      <label class="form-field">
        <span class="field-label">步数 Steps</span>
        <input type="number" id="param-steps" class="compact-input mono-input" min="1" max="150" step="1" />
      </label>
      <label class="form-field">
        <span class="field-label">引导 CFG</span>
        <input type="number" id="param-cfg" class="compact-input mono-input" min="0" max="30" step="0.5" />
      </label>
      <label class="form-field">
        <span class="field-label">采样器 Sampler</span>
        <select id="param-sampler" class="compact-select"></select>
      </label>
      <label class="form-field">
        <span class="field-label">调度器 Scheduler</span>
        <select id="param-scheduler" class="compact-select"></select>
      </label>
      <label class="form-field">
        <span class="field-label">批次 Batch</span>
        <input type="number" id="param-batch" class="compact-input mono-input" min="1" max="8" step="1" />
      </label>
      <label class="form-field" data-wai-only>
        <span class="field-label">底模 Checkpoint</span>
        <select id="param-checkpoint" class="compact-select"></select>
      </label>
    </div>
  </details>
</section>
```

##### Card 3: LoRA Card (`<section class="panel-card lora-card">`)

```html
<section class="panel-card lora-card">
  <div class="card-header">
    <h2 class="card-title">风格微调 · LoRA</h2>
    <span class="summary-chip" id="lora-active-count">已启用 0</span>
  </div>

  <div class="lora-list" id="lora-list">
    <!-- Each compatible LoRA row -->
    <div class="lora-item is-enabled" data-lora-name="kieed_v1_epoch20.safetensors">
      <div class="lora-top">
        <label class="aster-switch">
          <input type="checkbox" class="lora-toggle" checked />
          <span class="switch-track"><span class="switch-thumb"></span></span>
        </label>
        <div class="lora-meta">
          <span class="lora-name">kieed_v1_epoch20</span>
          <span class="lora-trigger">kieed style</span>
        </div>
        <span class="lora-val-pill">0.62</span>
      </div>
      <div class="lora-slider-row">
        <input
          type="range"
          class="aster-range lora-slider"
          min="0"
          max="1.5"
          step="0.02"
          value="0.62"
          style="--range-pct: 41.3%;"
        />
      </div>
    </div>
    <!-- Or when empty -->
    <div class="empty-hint">当前架构暂无已安装的 LoRA</div>
  </div>
</section>
```
> **Note for `frontend`**: Toggle `.is-enabled` on `.lora-item` when active, and update `input.style.setProperty('--range-pct', `${((val - min) / (max - min)) * 100}%`)` on slider `input` events so the left emerald fill tracks the thumb precisely.

##### Sticky Footer (`<footer class="control-footer">`)

```html
<footer class="control-footer">
  <button type="button" class="primary-btn" id="generate-btn">
    <span class="btn-spinner" aria-hidden="true"></span>
    <span id="generate-btn-text">开始生成</span>
  </button>
  <button type="button" class="danger-soft-btn is-hidden" id="interrupt-btn">
    中断
  </button>
</footer>
```
Add `.is-loading` on `#generate-btn` while generating to reveal the crisp animated emerald ring spinner.

---

#### Right Column: Gallery Preview Stage & Filmstrip (`<section class="stage-pane">`)

```html
<section class="stage-pane">
  <div class="stage-card" id="stage-card">
    <!-- Top progress overlay (shown during generation) -->
    <div class="stage-progress is-hidden" id="stage-progress">
      <div class="stage-progress-track">
        <div class="stage-progress-fill" id="stage-progress-fill" style="width: 0%"></div>
      </div>
      <div class="stage-progress-pill" id="stage-progress-pill">准备生成…</div>
    </div>

    <!-- Centered image frame -->
    <div class="stage-viewport" id="stage-viewport">
      <div class="stage-empty" id="stage-empty">
        <div class="stage-reticle" aria-hidden="true"></div>
        <p class="stage-empty-title">画布就绪</p>
        <p class="stage-empty-sub" id="stage-empty-sub">输入提示词并点击「开始生成」，成品将呈现在此</p>
      </div>

      <img
        id="stage-image"
        class="stage-image is-hidden"
        alt="生成预览"
      />

      <!-- Floating frosted-glass action pill bar -->
      <div class="stage-actions is-hidden" id="stage-actions">
        <button type="button" class="stage-action-btn" id="action-reuse-btn">复用参数</button>
        <button type="button" class="stage-action-btn" id="action-lock-seed-btn">锁定种子</button>
        <button type="button" class="stage-action-btn" id="action-flip-btn">水平镜像</button>
        <button type="button" class="stage-action-btn is-accent" id="action-archive-btn">归档至测试图</button>
        <a class="stage-action-btn" id="action-download-btn" download>原图下载</a>
        <button type="button" class="stage-action-btn is-danger" id="action-delete-btn" title="删除此生成图及历史记录">删除</button>
      </div>
    </div>

    <!-- Calm 1-line metadata bar -->
    <div class="stage-meta-bar" id="stage-meta-bar">
      <span class="stage-meta-text" id="stage-meta-text">等待生成</span>
    </div>
  </div>

  <!-- Minimal Filmstrip History Bar -->
  <div class="filmstrip-card">
    <div class="filmstrip-header">
      <span class="filmstrip-title">最近生成</span>
      <span class="filmstrip-count" id="filmstrip-count">0</span>
    </div>
    <div class="filmstrip-track" id="filmstrip-track">
      <!-- Thumbnail item -->
      <div class="filmstrip-item is-active" data-prompt-id="...">
        <img class="filmstrip-thumb" src="..." alt="" loading="lazy" />
        <span class="filmstrip-badge is-archived" title="已归档至测试图"></span>
        <button type="button" class="history-thumb-delete" title="删除此图片" aria-label="删除此图片">×</button>
        <button type="button" class="filmstrip-reuse-btn" title="复用此图参数">↺</button>
      </div>
      <!-- Empty state -->
      <div class="filmstrip-empty" id="filmstrip-empty">暂无历史记录</div>
    </div>
  </div>
</section>
```

Stage states for `frontend`:
- Toggle `.is-flipped` on `#stage-image` (and `.is-active` on `#action-flip-btn`) when horizontal mirror is active.
- Toggle `.is-live-preview` on `#stage-image` during latent step previews (applies subtle softening / disables crisp border until final).

---

### 3.4 Toast Notification Stack (`<div class="toast-container" id="toast-container">`)

Positioned bottom-right (`z-index: 1200`), pointer-events pass-through except on individual toasts:
```html
<div class="toast toast--success" role="status">
  <span class="toast-dot"></span>
  <span class="toast-msg">已归档至 测试图\asterism_001.png</span>
</div>
```
Variants: `.toast--info`, `.toast--success`, `.toast--warning`, `.toast--error`.

---

## 4. Utility Classes

- `.is-hidden { display: none !important; }`
- `.sr-only` — visually hidden accessible text
- `.mono-input` — monospace tabular-nums alignment for numbers/seeds/dimensions
