"""Parse generation parameters from ComfyUI PNG/WebP or A1111 image metadata."""

from __future__ import annotations

import json
import re
from io import BytesIO
from typing import Any

from PIL import Image


def _as_link(val: Any) -> str | None:
    if isinstance(val, list) and len(val) >= 1:
        return str(val[0])
    return None


def _extract_text_from_node(nodes: dict[str, Any], node_id: str | None, depth: int = 0) -> str:
    """Trace a conditioning or string link back to its positive/negative prompt text."""
    if not node_id or depth > 12:
        return ""
    node = nodes.get(str(node_id))
    if not isinstance(node, dict):
        return ""
    ctype = str(node.get("class_type") or "")
    inputs = node.get("inputs") or {}

    if ctype == "ConditioningZeroOut":
        return ""

    # Direct text field on CLIPTextEncode / Prompt / Primitive nodes
    for key in ("text", "prompt", "string", "text_g", "text_l", "value"):
        val = inputs.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
        link = _as_link(val)
        if link:
            traced = _extract_text_from_node(nodes, link, depth + 1)
            if traced:
                return traced

    # Follow conditioning passthrough links (e.g., ConditioningConcat / ConditioningCombine)
    for key in ("conditioning", "conditioning_1", "conditioning_to", "positive", "negative"):
        link = _as_link(inputs.get(key))
        if link:
            traced = _extract_text_from_node(nodes, link, depth + 1)
            if traced:
                return traced
    return ""


def _trace_model_chain(
    nodes: dict[str, Any], start_node_id: str | None
) -> tuple[str | None, str | None, list[dict[str, Any]]]:
    """Walk upstream from KSampler.model to collect LoRAs, Checkpoint, and UNET."""
    loras: list[dict[str, Any]] = []
    checkpoint: str | None = None
    unet: str | None = None
    visited: set[str] = set()
    curr = start_node_id

    while curr and curr not in visited and len(visited) < 40:
        visited.add(curr)
        node = nodes.get(str(curr))
        if not isinstance(node, dict):
            break
        ctype = str(node.get("class_type") or "")
        inputs = node.get("inputs") or {}

        if ctype in {"LoraLoader", "LoraLoaderModelOnly"}:
            lname = str(inputs.get("lora_name") or "").strip()
            strength = inputs.get("strength_model", 1.0)
            if lname:
                try:
                    s_val = round(float(strength), 2)
                except (TypeError, ValueError):
                    s_val = 1.0
                loras.append({"name": lname, "strength": s_val, "active": True})
        elif "loraloader" in ctype.lower() or "lora" in ctype.lower():
            # LoraManager / Power Lora Loader multi-slot support
            lora_list = inputs.get("loras")
            if isinstance(lora_list, dict) and isinstance(lora_list.get("__value__"), list):
                for entry in lora_list["__value__"]:
                    if isinstance(entry, dict) and entry.get("active", True) and entry.get("name"):
                        try:
                            s_val = round(float(entry.get("strength", 1.0)), 2)
                        except (TypeError, ValueError):
                            s_val = 1.0
                        loras.append({"name": str(entry["name"]), "strength": s_val, "active": True})
            elif isinstance(inputs.get("lora_name"), str) and inputs["lora_name"].strip():
                try:
                    s_val = round(float(inputs.get("strength_model", inputs.get("strength", 1.0))), 2)
                except (TypeError, ValueError):
                    s_val = 1.0
                loras.append({"name": inputs["lora_name"].strip(), "strength": s_val, "active": True})

        if ctype == "CheckpointLoaderSimple" or "checkpoint" in ctype.lower():
            ckpt = inputs.get("ckpt_name")
            if isinstance(ckpt, str) and ckpt.strip():
                checkpoint = ckpt.strip()
        if ctype == "UNETLoader" or "unet" in ctype.lower():
            u = inputs.get("unet_name")
            if isinstance(u, str) and u.strip():
                unet = u.strip()

        curr = _as_link(inputs.get("model"))

    loras.reverse()
    return checkpoint, unet, loras


def _trace_latent_size(nodes: dict[str, Any], start_node_id: str | None) -> tuple[int | None, int | None]:
    visited: set[str] = set()
    curr = start_node_id
    while curr and curr not in visited and len(visited) < 20:
        visited.add(curr)
        node = nodes.get(str(curr))
        if not isinstance(node, dict):
            break
        inputs = node.get("inputs") or {}
        w = inputs.get("width")
        h = inputs.get("height")
        if isinstance(w, (int, float)) and isinstance(h, (int, float)):
            return int(w), int(h)
        curr = _as_link(inputs.get("samples") or inputs.get("latent_image") or inputs.get("pixels"))
    return None, None


def _parse_comfy_prompt_graph(prompt_graph: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(prompt_graph, dict) or not prompt_graph:
        return None

    # Find primary sampler node
    sampler_node = None
    for node in prompt_graph.values():
        if not isinstance(node, dict):
            continue
        ctype = str(node.get("class_type") or "")
        if ctype in {"KSampler", "KSamplerAdvanced", "SamplerCustom", "SamplerCustomAdvanced"}:
            sampler_node = node
            break

    if sampler_node is None:
        return None

    s_in = sampler_node.get("inputs") or {}
    positive = _extract_text_from_node(prompt_graph, _as_link(s_in.get("positive")))
    negative = _extract_text_from_node(prompt_graph, _as_link(s_in.get("negative")))
    checkpoint, unet, loras = _trace_model_chain(prompt_graph, _as_link(s_in.get("model")))
    width, height = _trace_latent_size(prompt_graph, _as_link(s_in.get("latent_image")))

    # Detect Krea 2 vs WAI / SDXL mode
    mode = "wai"
    if unet and "krea" in unet.lower():
        mode = "krea2"
    else:
        for node in prompt_graph.values():
            if not isinstance(node, dict):
                continue
            ctype = str(node.get("class_type") or "")
            inp = node.get("inputs") or {}
            if ctype == "CLIPLoader" and str(inp.get("type") or "").lower() == "krea2":
                mode = "krea2"
                break
            if ctype == "ConditioningZeroOut" and not checkpoint:
                mode = "krea2"

    # Fallback: scan all nodes for width/height or prompts if direct trace missed
    if not width or not height:
        for node in prompt_graph.values():
            if not isinstance(node, dict):
                continue
            inp = node.get("inputs") or {}
            if isinstance(inp.get("width"), (int, float)) and isinstance(inp.get("height"), (int, float)):
                width, height = int(inp["width"]), int(inp["height"])
                break

    seed = s_in.get("seed", s_in.get("noise_seed"))
    if isinstance(seed, list):
        seed = None
    steps = s_in.get("steps")
    cfg = s_in.get("cfg")
    sampler = s_in.get("sampler_name")
    scheduler = s_in.get("scheduler")

    params: dict[str, Any] = {
        "mode": mode,
        "positive": positive,
        "negative": "" if mode == "krea2" else negative,
        "loras": loras,
    }
    if width and height:
        params["width"] = width
        params["height"] = height
    if isinstance(steps, (int, float)):
        params["steps"] = int(steps)
    if isinstance(cfg, (int, float)):
        params["cfg"] = round(float(cfg), 2)
    if isinstance(sampler, str) and sampler:
        params["sampler"] = sampler
    if isinstance(scheduler, str) and scheduler:
        params["scheduler"] = scheduler
    if isinstance(seed, (int, float)) and int(seed) > 0:
        params["seed"] = int(seed)
    if checkpoint:
        params["checkpoint"] = checkpoint
    return params


def _parse_a1111_parameters(param_text: str) -> dict[str, Any] | None:
    text = (param_text or "").strip()
    if not text:
        return None

    positive = ""
    negative = ""
    meta_line = ""

    neg_split = re.split(r"\nNegative prompt:\s*", text, maxsplit=1)
    if len(neg_split) == 2:
        positive = neg_split[0].strip()
        rest = neg_split[1]
        steps_split = re.split(r"\n(?=Steps:\s*\d+)", rest, maxsplit=1)
        negative = steps_split[0].strip()
        meta_line = steps_split[1].strip() if len(steps_split) > 1 else ""
    else:
        steps_split = re.split(r"\n(?=Steps:\s*\d+)", text, maxsplit=1)
        positive = steps_split[0].strip()
        meta_line = steps_split[1].strip() if len(steps_split) > 1 else ""

    params: dict[str, Any] = {
        "mode": "wai",
        "positive": positive,
        "negative": negative,
        "loras": [],
    }
    if m := re.search(r"Steps:\s*(\d+)", meta_line):
        params["steps"] = int(m.group(1))
    if m := re.search(r"CFG scale:\s*([\d.]+)", meta_line):
        params["cfg"] = round(float(m.group(1)), 2)
    if m := re.search(r"Seed:\s*(\d+)", meta_line):
        params["seed"] = int(m.group(1))
    if m := re.search(r"Size:\s*(\d+)x(\d+)", meta_line):
        params["width"] = int(m.group(1))
        params["height"] = int(m.group(2))
    if m := re.search(r"Sampler:\s*([^,\n]+)", meta_line):
        params["sampler"] = m.group(1).strip().lower().replace(" ", "_")
    return params


def parse_image_metadata_bytes(raw_bytes: bytes) -> dict[str, Any]:
    """Inspect PNG/WebP image bytes and return parsed generation parameters."""
    with Image.open(BytesIO(raw_bytes)) as img:
        info = dict(img.info or {})
        img_width, img_height = img.size

    # 1. ComfyUI API `prompt` JSON chunk (most reliable)
    raw_prompt = info.get("prompt")
    if isinstance(raw_prompt, (str, bytes)):
        try:
            prompt_obj = json.loads(raw_prompt if isinstance(raw_prompt, str) else raw_prompt.decode("utf-8", "ignore"))
            parsed = _parse_comfy_prompt_graph(prompt_obj)
            if parsed:
                parsed.setdefault("width", img_width)
                parsed.setdefault("height", img_height)
                return {"ok": True, "source": "comfyui_prompt", "params": parsed}
        except (ValueError, TypeError):
            pass

    # 2. A1111 / Forge `parameters` text chunk
    raw_params = info.get("parameters")
    if isinstance(raw_params, str) and raw_params.strip():
        parsed = _parse_a1111_parameters(raw_params)
        if parsed:
            parsed.setdefault("width", img_width)
            parsed.setdefault("height", img_height)
            return {"ok": True, "source": "a1111_parameters", "params": parsed}

    raise ValueError("该图片未包含可识别的 ComfyUI 或 SD 生成参数元数据（请拖入原图 PNG，而非被压缩过的截图/转存图）")
