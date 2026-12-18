"""Native ComfyUI API prompt graph builders for Krea 2 and WAI-Illustrious modes."""

from __future__ import annotations

import os
import random
import sys
from pathlib import Path
from typing import Any

_SERVER_DIR = str(Path(__file__).resolve().parent)
if _SERVER_DIR not in sys.path:
    sys.path.insert(0, _SERVER_DIR)

from config import (
    DEFAULT_KREA2_CLIP,
    DEFAULT_KREA2_UNET,
    DEFAULT_KREA2_VAE,
    DEFAULT_WAI_CHECKPOINT,
    KNOWN_LORAS,
)

# Keep random seeds within JS Number.MAX_SAFE_INTEGER (2^53 - 1) so browser JSON round-trips losslessly.
MAX_JS_SAFE_SEED = (1 << 48) - 1
_RNG = random.SystemRandom()

MODE_DEFAULTS: dict[str, dict[str, Any]] = {
    "krea2": {
        "width": 1600,
        "height": 900,
        "steps": 10,
        "cfg": 1.0,
        "sampler": "er_sde",
        "scheduler": "simple",
        "batch_size": 1,
        "unet": DEFAULT_KREA2_UNET,
        "clip": DEFAULT_KREA2_CLIP,
        "vae": DEFAULT_KREA2_VAE,
        "filename_prefix": "Novel_Studio_Krea2",
    },
    "wai": {
        "width": 1216,
        "height": 832,
        "steps": 28,
        "cfg": 5.5,
        "sampler": "euler_ancestral",
        "scheduler": "normal",
        "batch_size": 1,
        "checkpoint": DEFAULT_WAI_CHECKPOINT,
        "filename_prefix": "Novel_Studio_WAI",
    },
}


class WorkflowValidationError(ValueError):
    """Raised when generation request parameters are invalid."""


def resolve_seed(seed_value: Any) -> int:
    """Resolve -1 / None / negative seed to a random JS-safe positive integer."""
    if seed_value is None or seed_value == "":
        return _RNG.randint(1, MAX_JS_SAFE_SEED)
    try:
        parsed = int(seed_value)
    except (TypeError, ValueError) as exc:
        raise WorkflowValidationError(f"无效的 seed 值: {seed_value!r}") from exc
    if parsed < 0:
        return _RNG.randint(1, MAX_JS_SAFE_SEED)
    if parsed > 0xFFFFFFFFFFFFFFFF:
        raise WorkflowValidationError("seed 超出 64 位无符号整数范围")
    return parsed


def _parse_int(value: Any, default: int, name: str, minimum: int, maximum: int) -> int:
    if value is None or value == "":
        return default
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise WorkflowValidationError(f"参数 {name} 必须是整数") from exc
    if parsed < minimum or parsed > maximum:
        raise WorkflowValidationError(f"参数 {name} 必须在 {minimum} ~ {maximum} 之间")
    return parsed


def _parse_float(value: Any, default: float, name: str, minimum: float, maximum: float) -> float:
    if value is None or value == "":
        return default
    try:
        parsed = float(value)
    except (TypeError, ValueError) as exc:
        raise WorkflowValidationError(f"参数 {name} 必须是数字") from exc
    if parsed < minimum or parsed > maximum:
        raise WorkflowValidationError(f"参数 {name} 必须在 {minimum} ~ {maximum} 之间")
    return parsed


def resolve_lora_filename(name: str, available_loras: list[str] | None = None) -> str:
    """Match a LoRA name or stem against available LoRA files on disk/ComfyUI."""
    clean = str(name).strip()
    if not clean:
        return ""
    if not available_loras:
        return clean
    if clean in available_loras:
        return clean
    lower_map = {item.lower(): item for item in available_loras}
    if clean.lower() in lower_map:
        return lower_map[clean.lower()]
    with_ext = f"{clean}.safetensors".lower()
    if with_ext in lower_map:
        return lower_map[with_ext]
    for item in available_loras:
        stem = os.path.splitext(os.path.basename(item))[0].lower()
        if stem == clean.lower():
            return item
    return clean


def resolve_checkpoint_filename(
    name: str | None,
    available_checkpoints: list[str] | None = None,
) -> str:
    """Resolve requested checkpoint against installed checkpoints, falling back safely."""
    clean = str(name or "").strip()
    if not available_checkpoints:
        return clean
    if clean in available_checkpoints:
        return clean
    lower_map = {item.lower(): item for item in available_checkpoints}
    if clean and clean.lower() in lower_map:
        return lower_map[clean.lower()]
    if clean:
        base_lower = os.path.basename(clean).lower()
        for item in available_checkpoints:
            if os.path.basename(item).lower() == base_lower:
                return item
        stem_lower = os.path.splitext(base_lower)[0]
        for item in available_checkpoints:
            if os.path.splitext(os.path.basename(item))[0].lower() == stem_lower:
                return item
    # Requested checkpoint isn't installed locally -> fall back cleanly to first available
    return available_checkpoints[0]


def normalize_loras(
    raw_loras: Any,
    available_loras: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Validate and filter active LoRAs, skipping any missing files when list is known."""
    if not raw_loras:
        return []
    if not isinstance(raw_loras, list):
        raise WorkflowValidationError("loras 必须是数组")

    avail_set = set(available_loras) if available_loras else None
    active_loras: list[dict[str, Any]] = []
    for item in raw_loras:
        if not isinstance(item, dict):
            raise WorkflowValidationError("loras 中的每一项必须是对象")
        if item.get("active") is False or item.get("enabled") is False:
            continue

        raw_name = str(item.get("name") or "").strip()
        if not raw_name:
            continue
        resolved_name = resolve_lora_filename(raw_name, available_loras)
        if avail_set is not None and resolved_name not in avail_set:
            continue
        strength = _parse_float(item.get("strength"), 1.0, "lora.strength", -10.0, 10.0)
        if strength == 0.0:
            continue

        if "trigger" in item and item["trigger"] is not None:
            trigger = str(item["trigger"]).strip()
        else:
            known = KNOWN_LORAS.get(os.path.basename(resolved_name).lower())
            trigger = known["trigger"] if known else ""

        clip_strength = _parse_float(
            item.get("clip_strength"), strength, "lora.clip_strength", -10.0, 10.0
        )
        active_loras.append(
            {
                "name": resolved_name,
                "strength": round(strength, 4),
                "clip_strength": round(clip_strength, 4),
                "trigger": trigger,
                "active": True,
            }
        )
    return active_loras


def prepend_triggers(positive: str, loras: list[dict[str, Any]]) -> str:
    """Prepend active LoRA trigger phrases to positive prompt without duplicate tokens."""
    triggers: list[str] = []
    seen: set[str] = set()
    for lora in loras:
        trig = str(lora.get("trigger") or "").strip().strip(",")
        if not trig:
            continue
        key = trig.lower()
        if key not in seen:
            seen.add(key)
            triggers.append(trig)

    clean_pos = str(positive or "").strip()
    if not triggers:
        return clean_pos

    trigger_block = ", ".join(triggers)
    if not clean_pos:
        return trigger_block

    pos_lower = clean_pos.lower()
    if pos_lower.startswith(trigger_block.lower()):
        return clean_pos
    return f"{trigger_block}, {clean_pos}"


def build_krea2_workflow(params: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Build native ComfyUI API prompt graph for Krea 2."""
    prompt: dict[str, dict[str, Any]] = {
        "1": {
            "class_type": "UNETLoader",
            "inputs": {
                "unet_name": params["unet"],
                "weight_dtype": "default",
            },
        },
        "2": {
            "class_type": "CLIPLoader",
            "inputs": {
                "clip_name": params["clip"],
                "type": "krea2",
                "device": "default",
            },
        },
        "3": {
            "class_type": "VAELoader",
            "inputs": {
                "vae_name": params["vae"],
            },
        },
    }

    model_ref: list[Any] = ["1", 0]
    for idx, lora in enumerate(params["loras"], start=1):
        node_id = str(100 + idx)
        prompt[node_id] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": model_ref,
                "lora_name": lora["name"],
                "strength_model": lora["strength"],
            },
        }
        model_ref = [node_id, 0]

    prompt["20"] = {
        "class_type": "CLIPTextEncode",
        "inputs": {
            "text": params["resolved_positive"],
            "clip": ["2", 0],
        },
    }
    prompt["21"] = {
        "class_type": "ConditioningZeroOut",
        "inputs": {
            "conditioning": ["20", 0],
        },
    }
    prompt["22"] = {
        "class_type": "EmptyLatentImage",
        "inputs": {
            "width": params["width"],
            "height": params["height"],
            "batch_size": params["batch_size"],
        },
    }
    prompt["23"] = {
        "class_type": "KSampler",
        "inputs": {
            "model": model_ref,
            "seed": params["seed"],
            "steps": params["steps"],
            "cfg": params["cfg"],
            "sampler_name": params["sampler"],
            "scheduler": params["scheduler"],
            "positive": ["20", 0],
            "negative": ["21", 0],
            "latent_image": ["22", 0],
            "denoise": 1.0,
        },
    }
    prompt["24"] = {
        "class_type": "VAEDecode",
        "inputs": {
            "samples": ["23", 0],
            "vae": ["3", 0],
        },
    }
    prompt["25"] = {
        "class_type": "SaveImage",
        "inputs": {
            "images": ["24", 0],
            "filename_prefix": MODE_DEFAULTS["krea2"]["filename_prefix"],
        },
    }
    return prompt


def build_wai_workflow(params: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Build native ComfyUI API prompt graph for WAI-Illustrious SDXL."""
    prompt: dict[str, dict[str, Any]] = {
        "1": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {
                "ckpt_name": params["checkpoint"],
            },
        },
        "2": {
            "class_type": "CLIPSetLastLayer",
            "inputs": {
                "clip": ["1", 1],
                "stop_at_clip_layer": -2,
            },
        },
    }

    model_ref: list[Any] = ["1", 0]
    clip_ref: list[Any] = ["2", 0]
    for idx, lora in enumerate(params["loras"], start=1):
        node_id = str(100 + idx)
        prompt[node_id] = {
            "class_type": "LoraLoader",
            "inputs": {
                "model": model_ref,
                "clip": clip_ref,
                "lora_name": lora["name"],
                "strength_model": lora["strength"],
                "strength_clip": lora["clip_strength"],
            },
        }
        model_ref = [node_id, 0]
        clip_ref = [node_id, 1]

    prompt["20"] = {
        "class_type": "CLIPTextEncode",
        "inputs": {
            "text": params["resolved_positive"],
            "clip": clip_ref,
        },
    }
    prompt["21"] = {
        "class_type": "CLIPTextEncode",
        "inputs": {
            "text": params["negative"],
            "clip": clip_ref,
        },
    }
    prompt["22"] = {
        "class_type": "EmptyLatentImage",
        "inputs": {
            "width": params["width"],
            "height": params["height"],
            "batch_size": params["batch_size"],
        },
    }
    prompt["23"] = {
        "class_type": "KSampler",
        "inputs": {
            "model": model_ref,
            "seed": params["seed"],
            "steps": params["steps"],
            "cfg": params["cfg"],
            "sampler_name": params["sampler"],
            "scheduler": params["scheduler"],
            "positive": ["20", 0],
            "negative": ["21", 0],
            "latent_image": ["22", 0],
            "denoise": 1.0,
        },
    }
    prompt["24"] = {
        "class_type": "VAEDecode",
        "inputs": {
            "samples": ["23", 0],
            "vae": ["1", 2],
        },
    }
    prompt["25"] = {
        "class_type": "SaveImage",
        "inputs": {
            "images": ["24", 0],
            "filename_prefix": MODE_DEFAULTS["wai"]["filename_prefix"],
        },
    }
    return prompt


def build_workflow(
    raw_params: dict[str, Any],
    available_loras: list[str] | None = None,
    available_checkpoints: list[str] | None = None,
) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    """Validate request parameters and build the ComfyUI API prompt graph."""
    if not isinstance(raw_params, dict):
        raise WorkflowValidationError("请求体必须是 JSON 对象")

    mode = str(raw_params.get("mode") or "krea2").strip().lower()
    if mode not in MODE_DEFAULTS:
        raise WorkflowValidationError(f"不支持的生成模式: {mode!r}，仅支持 'krea2' 或 'wai'")

    defaults = MODE_DEFAULTS[mode]
    positive = str(raw_params.get("positive") or "").strip()
    negative = str(raw_params.get("negative") or "").strip() if mode == "wai" else ""

    width = _parse_int(raw_params.get("width"), defaults["width"], "width", 64, 4096)
    height = _parse_int(raw_params.get("height"), defaults["height"], "height", 64, 4096)

    steps = _parse_int(raw_params.get("steps"), defaults["steps"], "steps", 1, 200)
    cfg = _parse_float(raw_params.get("cfg"), defaults["cfg"], "cfg", 0.0, 50.0)
    batch_size = _parse_int(
        raw_params.get("batch_size"), defaults["batch_size"], "batch_size", 1, 8
    )
    sampler = str(raw_params.get("sampler") or defaults["sampler"]).strip()
    scheduler = str(raw_params.get("scheduler") or defaults["scheduler"]).strip()
    seed = resolve_seed(raw_params.get("seed"))
    loras = normalize_loras(raw_params.get("loras"), available_loras=available_loras)
    resolved_positive = prepend_triggers(positive, loras)

    if not resolved_positive:
        raise WorkflowValidationError("正向提示词不能为空")

    resolved_params: dict[str, Any] = {
        "mode": mode,
        "positive": positive,
        "negative": negative,
        "resolved_positive": resolved_positive,
        "width": width,
        "height": height,
        "steps": steps,
        "cfg": cfg,
        "sampler": sampler,
        "scheduler": scheduler,
        "seed": seed,
        "batch_size": batch_size,
        "checkpoint": None,
        "loras": loras,
    }

    if mode == "krea2":
        resolved_params["unet"] = str(raw_params.get("unet") or defaults["unet"]).strip()
        resolved_params["clip"] = str(raw_params.get("clip") or defaults["clip"]).strip()
        resolved_params["vae"] = str(raw_params.get("vae") or defaults["vae"]).strip()
        graph = build_krea2_workflow(resolved_params)
    else:
        requested_ckpt = str(raw_params.get("checkpoint") or defaults["checkpoint"]).strip()
        resolved_ckpt = resolve_checkpoint_filename(
            requested_ckpt, available_checkpoints=available_checkpoints
        )
        if not resolved_ckpt:
            raise WorkflowValidationError("未检测到可用的 SDXL / WAI 底模，请先在 ComfyUI 的 models/checkpoints 目录放入底模")
        resolved_params["checkpoint"] = resolved_ckpt
        graph = build_wai_workflow(resolved_params)

    return graph, resolved_params
