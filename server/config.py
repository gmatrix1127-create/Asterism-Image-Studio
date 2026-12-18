"""Configuration, auto-detected paths, and model/LoRA metadata for Asterism Studio."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

SERVER_DIR = Path(__file__).resolve().parent
STUDIO_DIR = SERVER_DIR.parent
WEB_DIR = STUDIO_DIR / "web"
PARENT_DIR = STUDIO_DIR.parent
USER_CONFIG_FILE = STUDIO_DIR / "studio_config.json"


def _load_user_config() -> dict[str, Any]:
    if not USER_CONFIG_FILE.is_file():
        return {}
    try:
        data = json.loads(USER_CONFIG_FILE.read_text(encoding="utf-8-sig"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


_USER_CFG = _load_user_config()


def _resolve_path_setting(raw_val: str | None, fallback: Path) -> Path:
    if not raw_val or not str(raw_val).strip():
        return fallback
    p = Path(str(raw_val).strip())
    if not p.is_absolute():
        p = (STUDIO_DIR / p).resolve()
    return p


def _detect_comfy_dir() -> Path:
    env_dir = os.environ.get("ASTERISM_COMFY_DIR", "").strip()
    if env_dir:
        return Path(env_dir)

    cfg_dir = str(_USER_CFG.get("comfy_dir") or "").strip()
    if cfg_dir:
        return _resolve_path_setting(cfg_dir, STUDIO_DIR / "ComfyUI_windows_portable")

    candidates = [
        STUDIO_DIR / "ComfyUI_windows_portable",
        PARENT_DIR / "ComfyUI_windows_portable",
        Path.home() / "ComfyUI_windows_portable",
        Path.home() / "ComfyUI",
        Path(r"C:\ComfyUI_windows_portable"),
        Path(r"D:\ComfyUI_windows_portable"),
        Path(r"E:\ComfyUI_windows_portable"),
    ]
    for cand in candidates:
        try:
            if (cand / "ComfyUI" / "main.py").is_file() or (cand / "main.py").is_file():
                return cand
        except OSError:
            continue
    return Path(r"C:\ComfyUI_windows_portable")


def _detect_dictionary_dir(env_key: str, repo_sub: str, legacy_sub: str) -> Path:
    env_val = os.environ.get(env_key, "").strip()
    if env_val:
        return Path(env_val)
    in_repo = STUDIO_DIR / "dictionaries" / repo_sub
    if in_repo.is_dir():
        return in_repo
    legacy = PARENT_DIR / "词库" / legacy_sub
    if legacy.is_dir():
        return legacy
    return in_repo


SIX_GOD_DIR = _detect_dictionary_dir("ASTERISM_SIXGOD_DIR", "sixgod", "分类预设_SixGod")
TAG_COMPLETE_DIR = _detect_dictionary_dir(
    "ASTERISM_TAGCOMPLETE_DIR", "tagcomplete", "联想词库_TagCompleteCN"
)

ARCHIVE_DIR = Path(
    os.environ.get("ASTERISM_ARCHIVE_DIR")
    or str(_resolve_path_setting(_USER_CFG.get("archive_dir"), STUDIO_DIR / "archives"))
)
HISTORY_FILE = Path(
    os.environ.get("ASTERISM_HISTORY_FILE", str(SERVER_DIR / "history.json"))
)
COMFY_LOG_FILE = SERVER_DIR / "comfyui.log"

COMFY_DIR = _detect_comfy_dir()
COMFY_PYTHON = COMFY_DIR / "python_embeded" / "python.exe"
# Support both ComfyUI portable (`<comfy_dir>/ComfyUI/main.py`) and standard git clone (`<comfy_dir>/main.py`)
_HAS_NESTED_APP = False
try:
    _HAS_NESTED_APP = (COMFY_DIR / "ComfyUI" / "main.py").is_file() or not (COMFY_DIR / "main.py").is_file()
except OSError:
    _HAS_NESTED_APP = True

COMFY_MAIN_REL = r"ComfyUI\main.py" if _HAS_NESTED_APP else "main.py"
COMFY_APP_DIR = (COMFY_DIR / "ComfyUI") if _HAS_NESTED_APP else COMFY_DIR
COMFY_MODELS_DIR = COMFY_APP_DIR / "models"
COMFY_OUTPUT_DIR = COMFY_APP_DIR / "output"
COMFY_TEMP_DIR = COMFY_APP_DIR / "temp"
COMFY_INPUT_DIR = COMFY_APP_DIR / "input"

COMFY_BASE_URL = str(
    os.environ.get("ASTERISM_COMFY_URL")
    or _USER_CFG.get("comfy_url")
    or "http://127.0.0.1:8188"
).rstrip("/")
STUDIO_HOST = str(
    os.environ.get("ASTERISM_STUDIO_HOST") or _USER_CFG.get("host") or "127.0.0.1"
)
STUDIO_PORT = int(
    os.environ.get("ASTERISM_STUDIO_PORT") or _USER_CFG.get("port") or 8765
)

DEFAULT_KREA2_UNET = str(
    _USER_CFG.get("default_krea2_unet") or "krea2_turbo_fp8_scaled.safetensors"
)
DEFAULT_KREA2_CLIP = str(
    _USER_CFG.get("default_krea2_clip") or "qwen3vl_4b_fp8_scaled.safetensors"
)
DEFAULT_KREA2_VAE = str(
    _USER_CFG.get("default_krea2_vae") or "qwen_image_vae.safetensors"
)
DEFAULT_WAI_CHECKPOINT = str(
    _USER_CFG.get("default_wai_checkpoint") or "waiIllustriousSDXL_v160.safetensors"
)

FALLBACK_SAMPLERS = [
    "er_sde",
    "euler_ancestral",
    "euler",
    "dpmpp_2m",
    "dpmpp_2m_sde",
    "dpmpp_2s_ancestral",
    "dpmpp_3m_sde",
    "lcm",
    "res_multistep",
]

FALLBACK_SCHEDULERS = [
    "simple",
    "normal",
    "karras",
    "exponential",
    "sgm_uniform",
    "beta",
    "ddim_uniform",
]

# Optional user-curated LoRA metadata loaded from local studio_config.json (gitignored)
KNOWN_LORAS: dict[str, dict[str, Any]] = {}
if isinstance(_USER_CFG.get("known_loras"), dict):
    for _k, _v in _USER_CFG["known_loras"].items():
        if isinstance(_k, str) and isinstance(_v, dict):
            KNOWN_LORAS[_k.lower()] = _v

SIXGOD_CATEGORY_ORDER = [
    "01起手式",
    "02人物",
    "03服饰",
    "04人物发型",
    "05动作",
    "06面部表情",
    "新服饰",
    "颜色",
    "动物装饰",
    "场景道具",
    "景观",
    "艺术、魔法",
    "抽卡机",
]

SIXGOD_DISPLAY_NAMES = {
    "01起手式": "起手式",
    "02人物": "人物",
    "03服饰": "服饰",
    "04人物发型": "人物发型",
    "05动作": "动作",
    "06面部表情": "面部表情",
}

MODEL_EXTENSIONS = {".safetensors", ".ckpt", ".pt", ".pth", ".bin"}


def strip_model_ext(filename: str) -> str:
    """Return display name without common model extension."""
    stem, ext = os.path.splitext(filename)
    return stem if ext.lower() in MODEL_EXTENSIONS else filename


def read_sidecar_metadata(model_path: Path) -> dict[str, Any]:
    """Read optional *.metadata.json generated by LoraManager if present and accessible."""
    meta_path = model_path.with_suffix(".metadata.json")
    try:
        if meta_path.is_file():
            return json.loads(meta_path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        pass
    return {}


def classify_lora(filename: str, metadata: dict[str, Any] | None = None) -> dict[str, Any]:
    """Classify a LoRA filename into architecture, triggers, and recommended defaults."""
    basename = os.path.basename(filename)
    key = basename.lower()
    known = KNOWN_LORAS.get(key)
    if known:
        return {
            "name": filename,
            "display_name": strip_model_ext(basename),
            "arch": known.get("arch", "other"),
            "trigger": known.get("trigger", ""),
            "default_active": bool(known.get("default_active", False)),
            "default_strength": float(known.get("default_strength", 0.7)),
            "description": known.get("description", ""),
        }

    base_model = str((metadata or {}).get("base_model") or "").lower()
    combined = f"{key} {base_model}"

    if any(tok in combined for tok in ("krea2", "krea_2", "krea 2", "_k2_", "-k2-", "kieed")):
        arch = "krea2"
    elif any(tok in combined for tok in ("anima", "moss", "newbie", "flux", "qwen")):
        arch = "other"
    elif any(
        tok in combined
        for tok in ("sdxl", "illustrious", "wai", "noob", "pony", "_xl", "-xl", "xl_")
    ):
        arch = "sdxl_illustrious"
    else:
        arch = "other"

    return {
        "name": filename,
        "display_name": strip_model_ext(basename),
        "arch": arch,
        "trigger": "",
        "default_active": False,
        "default_strength": 0.70 if arch == "krea2" else 0.80,
        "description": "",
    }


def classify_checkpoint(filename: str, metadata: dict[str, Any] | None = None) -> dict[str, Any]:
    """Classify a checkpoint filename into architecture."""
    basename = os.path.basename(filename)
    base_model = str((metadata or {}).get("base_model") or "").lower()
    combined = f"{basename.lower()} {base_model}"
    is_sdxl = any(
        tok in combined
        for tok in ("wai", "illustrious", "sdxl", "noob", "pony", "_xl", "-xl", "xl_")
    )
    return {
        "name": filename,
        "display_name": strip_model_ext(basename),
        "arch": "sdxl_illustrious" if is_sdxl else "other",
        "recommended": "waiillustrious" in basename.lower(),
    }


def list_model_files(subdir: str, models_dir: Path | None = None) -> list[str]:
    """List model files relative to models/<subdir>, tolerating sandbox/missing dirs."""
    root = (models_dir or COMFY_MODELS_DIR) / subdir
    results: list[str] = []
    try:
        if not root.is_dir():
            return results
        for p in sorted(root.rglob("*")):
            try:
                if p.is_file() and p.suffix.lower() in MODEL_EXTENSIONS:
                    rel = p.relative_to(root).as_posix()
                    results.append(rel)
            except OSError:
                continue
    except OSError:
        return []
    return results
