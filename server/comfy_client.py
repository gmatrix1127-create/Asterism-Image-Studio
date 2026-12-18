"""ComfyUI HTTP proxy, process lifecycle manager, and WebSocket event bridge."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import mimetypes
import os
import struct
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

_SERVER_DIR = str(Path(__file__).resolve().parent)
if _SERVER_DIR not in sys.path:
    sys.path.insert(0, _SERVER_DIR)

import aiohttp
from aiohttp import web

from config import (
    ARCHIVE_DIR,
    COMFY_BASE_URL,
    COMFY_DIR,
    COMFY_INPUT_DIR,
    COMFY_LOG_FILE,
    COMFY_MAIN_REL,
    COMFY_MODELS_DIR,
    COMFY_OUTPUT_DIR,
    COMFY_PYTHON,
    COMFY_TEMP_DIR,
    FALLBACK_SAMPLERS,
    FALLBACK_SCHEDULERS,
    classify_checkpoint,
    classify_lora,
    list_model_files,
    read_sidecar_metadata,
)
from history_store import HistoryStore

LOGGER = logging.getLogger("asterism.comfy")


def _validate_rel_parts(subfolder: str, filename: str) -> tuple[str, str] | None:
    """Validate user-supplied filename and subfolder against path traversal."""
    if not filename:
        return None
    clean_name = Path(filename).name
    if (
        clean_name != filename
        or clean_name in {".", ".."}
        or "/" in filename
        or "\\" in filename
        or ":" in filename
    ):
        return None

    sub = (subfolder or "").strip().replace("\\", "/")
    if sub:
        parts = [p for p in sub.split("/") if p]
        if any(p in {".", ".."} or ":" in p for p in parts):
            return None
        sub = "/".join(parts)
    return sub, clean_name


def _safe_resolve_under(root: Path, subfolder: str, filename: str) -> Path | None:
    """Resolve a user-supplied filename/subfolder safely within root, blocking traversal."""
    validated = _validate_rel_parts(subfolder, filename)
    if validated is None:
        return None
    sub, clean_name = validated

    try:
        base = root.resolve()
        target = (base / sub / clean_name).resolve() if sub else (base / clean_name).resolve()
        target.relative_to(base)
        return target
    except (OSError, ValueError):
        return None


class ComfyClient:
    """Async ComfyUI client with process control and WebSocket progress relay."""

    def __init__(
        self,
        history: HistoryStore,
        comfy_url: str = COMFY_BASE_URL,
        models_dir: Path = COMFY_MODELS_DIR,
        archive_dir: Path = ARCHIVE_DIR,
        output_dir: Path = COMFY_OUTPUT_DIR,
        temp_dir: Path = COMFY_TEMP_DIR,
        input_dir: Path = COMFY_INPUT_DIR,
    ) -> None:
        self.history = history
        self.comfy_url = comfy_url.rstrip("/")
        self.models_dir = models_dir
        self.archive_dir = archive_dir
        self.output_dir = output_dir
        self.temp_dir = temp_dir
        self.input_dir = input_dir
        self.client_id = str(uuid.uuid4())

        self.session: aiohttp.ClientSession | None = None
        self._bridge_task: asyncio.Task[None] | None = None
        self._ws_clients: set[web.WebSocketResponse] = set()
        self.comfy_ws_online = False
        self._active_prompt_id: str | None = None

        self._comfy_proc: subprocess.Popen[bytes] | None = None
        self._comfy_log_fh: Any = None
        self._starting = False
        self._cached_checkpoints: list[str] = []
        self._cached_loras: list[str] = []

    async def start(self) -> None:
        if self.session is None or self.session.closed:
            timeout = aiohttp.ClientTimeout(total=15)
            self.session = aiohttp.ClientSession(timeout=timeout)
        if self._bridge_task is None or self._bridge_task.done():
            self._bridge_task = asyncio.create_task(self._ws_bridge_loop())

    async def close(self) -> None:
        if self._bridge_task and not self._bridge_task.done():
            self._bridge_task.cancel()
            try:
                await self._bridge_task
            except asyncio.CancelledError:
                pass
        self._bridge_task = None

        for ws in list(self._ws_clients):
            try:
                await ws.close()
            except Exception:
                pass
        self._ws_clients.clear()

        if self.session and not self.session.closed:
            await self.session.close()
        self.session = None

        if self._comfy_proc is not None and self._comfy_proc.poll() is None:
            await self._terminate_managed_proc()

    @property
    def is_managed_running(self) -> bool:
        return self._comfy_proc is not None and self._comfy_proc.poll() is None

    async def _get_json(self, path: str, timeout: float = 2.0) -> Any | None:
        if not self.session:
            return None
        try:
            async with self.session.get(
                f"{self.comfy_url}{path}",
                timeout=aiohttp.ClientTimeout(total=timeout),
            ) as resp:
                if resp.status == 200:
                    return await resp.json()
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
            return None
        return None

    async def _post_json(
        self, path: str, payload: dict[str, Any], timeout: float = 10.0
    ) -> tuple[int, Any]:
        if not self.session:
            raise RuntimeError("ComfyClient session not started")
        async with self.session.post(
            f"{self.comfy_url}{path}",
            json=payload,
            timeout=aiohttp.ClientTimeout(total=timeout),
        ) as resp:
            text = await resp.text()
            try:
                data = json.loads(text) if text else {}
            except ValueError:
                data = {"raw": text}
            return resp.status, data

    async def get_status_payload(self) -> dict[str, Any]:
        """Gather ComfyUI health, VRAM/RAM stats, queue counts, and architecture-grouped models."""
        stats_res, queue_res, ckpt_info, lora_info, unet_info, clip_info, vae_info, ksampler_info = (
            await asyncio.gather(
                self._get_json("/system_stats", timeout=1.5),
                self._get_json("/queue", timeout=1.5),
                self._get_json("/object_info/CheckpointLoaderSimple", timeout=2.0),
                self._get_json("/object_info/LoraLoaderModelOnly", timeout=2.0),
                self._get_json("/object_info/UNETLoader", timeout=2.0),
                self._get_json("/object_info/CLIPLoader", timeout=2.0),
                self._get_json("/object_info/VAELoader", timeout=2.0),
                self._get_json("/object_info/KSampler", timeout=2.0),
            )
        )

        comfy_online = isinstance(stats_res, dict) and "system" in stats_res
        if comfy_online:
            self._starting = False

        system_info: dict[str, Any] | None = None
        if comfy_online:
            sys_raw = stats_res.get("system") or {}
            devices = stats_res.get("devices") or []
            primary_dev = devices[0] if devices else {}

            ram_total = int(sys_raw.get("ram_total") or 0)
            ram_free = int(sys_raw.get("ram_free") or 0)
            ram_used = max(0, ram_total - ram_free)

            vram_total = int(primary_dev.get("vram_total") or 0)
            vram_free = int(primary_dev.get("vram_free") or 0)
            vram_used = max(0, vram_total - vram_free)

            raw_gpu = str(primary_dev.get("name") or "")
            gpu_name = raw_gpu.split(" : ")[0] if raw_gpu else None

            system_info = {
                "os": sys_raw.get("os", "win32"),
                "comfyui_version": sys_raw.get("comfyui_version", ""),
                "gpu_name": gpu_name,
                "vram_total_bytes": vram_total,
                "vram_free_bytes": vram_free,
                "vram_used_bytes": vram_used,
                "vram_total_mb": round(vram_total / (1024 * 1024)),
                "vram_used_mb": round(vram_used / (1024 * 1024)),
                "vram_free_mb": round(vram_free / (1024 * 1024)),
                "ram_total_bytes": ram_total,
                "ram_free_bytes": ram_free,
                "ram_used_bytes": ram_used,
                "ram_total_gb": round(ram_total / (1024**3), 1),
                "ram_used_gb": round(ram_used / (1024**3), 1),
                "ram_free_gb": round(ram_free / (1024**3), 1),
            }

        queue_info = {
            "running": len((queue_res or {}).get("queue_running") or []),
            "pending": len((queue_res or {}).get("queue_pending") or []),
        }

        def _extract_combo(obj_info: Any, node_name: str, field_name: str) -> list[str]:
            try:
                choices = obj_info[node_name]["input"]["required"][field_name][0]
                if isinstance(choices, list):
                    return [str(x) for x in choices]
            except (KeyError, IndexError, TypeError):
                pass
            return []

        raw_ckpts = _extract_combo(ckpt_info, "CheckpointLoaderSimple", "ckpt_name") or list_model_files(
            "checkpoints", self.models_dir
        )
        raw_loras = _extract_combo(lora_info, "LoraLoaderModelOnly", "lora_name") or list_model_files(
            "loras", self.models_dir
        )
        if raw_ckpts:
            self._cached_checkpoints = list(raw_ckpts)
        if raw_loras:
            self._cached_loras = list(raw_loras)
        diffusion_models = _extract_combo(unet_info, "UNETLoader", "unet_name") or list_model_files(
            "diffusion_models", self.models_dir
        )
        text_encoders = _extract_combo(clip_info, "CLIPLoader", "clip_name") or list_model_files(
            "text_encoders", self.models_dir
        )
        vaes = _extract_combo(vae_info, "VAELoader", "vae_name") or list_model_files(
            "vae", self.models_dir
        )
        samplers = _extract_combo(ksampler_info, "KSampler", "sampler_name") or list(FALLBACK_SAMPLERS)
        schedulers = _extract_combo(ksampler_info, "KSampler", "scheduler") or list(FALLBACK_SCHEDULERS)

        checkpoints = []
        for ckpt in raw_ckpts:
            meta = read_sidecar_metadata(self.models_dir / "checkpoints" / ckpt)
            checkpoints.append(classify_checkpoint(ckpt, meta))

        loras = []
        for lora in raw_loras:
            meta = read_sidecar_metadata(self.models_dir / "loras" / lora)
            loras.append(classify_lora(lora, meta))

        loras.sort(key=lambda x: (not x["default_active"], x["arch"], x["display_name"].lower()))

        loras_by_arch: dict[str, list[dict[str, Any]]] = {
            "krea2": [],
            "sdxl_illustrious": [],
            "other": [],
        }
        for item in loras:
            bucket = item["arch"] if item["arch"] in loras_by_arch else "other"
            loras_by_arch[bucket].append(item)

        return {
            "comfy_online": comfy_online,
            "comfy_starting": self._starting and not comfy_online,
            "comfy_managed": self.is_managed_running,
            "comfy_url": self.comfy_url,
            "system": system_info,
            "queue": queue_info,
            "models": {
                "checkpoints": checkpoints,
                "diffusion_models": diffusion_models,
                "text_encoders": text_encoders,
                "vaes": vaes,
                "samplers": samplers,
                "schedulers": schedulers,
                "loras": loras,
                "loras_by_arch": loras_by_arch,
            },
        }

    def list_available_lora_names(self) -> list[str]:
        return list(self._cached_loras) if self._cached_loras else list_model_files("loras", self.models_dir)

    def list_available_checkpoint_names(self) -> list[str]:
        return (
            list(self._cached_checkpoints)
            if self._cached_checkpoints
            else list_model_files("checkpoints", self.models_dir)
        )

    async def refresh_available_models_if_empty(self) -> None:
        """Fetch live checkpoint/lora lists from ComfyUI if cache is empty."""
        if not self._cached_checkpoints:
            info = await self._get_json("/object_info/CheckpointLoaderSimple", timeout=1.5)
            try:
                choices = info["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]
                if isinstance(choices, list) and choices:
                    self._cached_checkpoints = [str(x) for x in choices]
            except (KeyError, IndexError, TypeError):
                pass
        if not self._cached_loras:
            info = await self._get_json("/object_info/LoraLoaderModelOnly", timeout=1.5)
            try:
                choices = info["LoraLoaderModelOnly"]["input"]["required"]["lora_name"][0]
                if isinstance(choices, list) and choices:
                    self._cached_loras = [str(x) for x in choices]
            except (KeyError, IndexError, TypeError):
                pass

    async def start_comfy(self) -> dict[str, Any]:
        stats = await self._get_json("/system_stats", timeout=1.5)
        if isinstance(stats, dict) and "system" in stats:
            self._starting = False
            return {
                "ok": True,
                "status": "already_running",
                "message": "ComfyUI 已在运行中",
            }

        if self.is_managed_running and self._comfy_proc is not None:
            return {
                "ok": True,
                "status": "starting",
                "pid": self._comfy_proc.pid,
                "message": "ComfyUI 正在启动中",
            }

        if not COMFY_PYTHON.is_file():
            raise FileNotFoundError(f"未找到 ComfyUI Python: {COMFY_PYTHON}")

        COMFY_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        if self._comfy_log_fh is not None:
            try:
                self._comfy_log_fh.close()
            except OSError:
                pass
        self._comfy_log_fh = COMFY_LOG_FILE.open("ab")

        cmd = [
            str(COMFY_PYTHON),
            "-s",
            COMFY_MAIN_REL,
            "--windows-standalone-build",
            "--disable-auto-launch",
            "--preview-method",
            "auto",
            "--fast",
            "fp16_accumulation",
        ]
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(
            subprocess, "CREATE_NEW_PROCESS_GROUP", 0
        )
        self._comfy_proc = subprocess.Popen(
            cmd,
            cwd=str(COMFY_DIR),
            stdout=self._comfy_log_fh,
            stderr=subprocess.STDOUT,
            creationflags=creationflags,
        )
        self._starting = True
        return {
            "ok": True,
            "status": "starting",
            "pid": self._comfy_proc.pid,
            "message": "正在启动 ComfyUI...",
        }

    async def _terminate_managed_proc(self) -> None:
        proc = self._comfy_proc
        if proc is None:
            return
        if proc.poll() is None:
            try:
                proc.terminate()
                await asyncio.to_thread(proc.wait, 4)
            except Exception:
                try:
                    if os.name == "nt":
                        subprocess.run(
                            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                            capture_output=True,
                            timeout=5,
                        )
                    else:
                        proc.kill()
                except Exception:
                    pass
        self._comfy_proc = None
        self._starting = False
        if self._comfy_log_fh is not None:
            try:
                self._comfy_log_fh.close()
            except OSError:
                pass
            self._comfy_log_fh = None

    async def stop_comfy(self) -> dict[str, Any]:
        if self.is_managed_running:
            await self._terminate_managed_proc()
            return {
                "ok": True,
                "status": "stopped",
                "managed": True,
                "message": "ComfyUI 已关闭，显存已释放",
            }

        stats = await self._get_json("/system_stats", timeout=1.5)
        if isinstance(stats, dict) and "system" in stats:
            try:
                await self._post_json(
                    "/free",
                    {"unload_models": True, "free_memory": True},
                    timeout=5.0,
                )
            except aiohttp.ClientError:
                pass
            return {
                "ok": True,
                "status": "external_freed",
                "managed": False,
                "message": "外部 ComfyUI 保持运行，已通知卸载模型释放显存",
            }

        return {
            "ok": True,
            "status": "already_stopped",
            "managed": False,
            "message": "ComfyUI 未运行",
        }

    async def submit_prompt(self, prompt_graph: dict[str, Any]) -> tuple[int, Any]:
        payload = {
            "prompt": prompt_graph,
            "client_id": self.client_id,
        }
        return await self._post_json("/prompt", payload, timeout=15.0)

    async def interrupt(self, prompt_id: str | None = None) -> tuple[int, Any]:
        payload = {"prompt_id": prompt_id} if prompt_id else {}
        return await self._post_json("/interrupt", payload, timeout=5.0)

    async def reconcile_pending_history(self) -> None:
        """Best-effort sync of queued/running Studio history entries against ComfyUI /history."""
        pending_ids = await self.history.list_pending_prompt_ids()
        if not pending_ids:
            return
        for pid in pending_ids[:10]:
            data = await self._get_json(f"/history/{pid}", timeout=2.0)
            if not isinstance(data, dict) or pid not in data:
                continue
            entry = data[pid] or {}
            outputs = entry.get("outputs") or {}
            collected: list[dict[str, Any]] = []
            for node_out in outputs.values():
                if isinstance(node_out, dict) and isinstance(node_out.get("images"), list):
                    collected.extend(node_out["images"])
            if collected:
                await self.history.mark_completed(pid, collected)
            else:
                status_info = entry.get("status") or {}
                if status_info.get("completed"):
                    await self.history.mark_success_if_pending(pid)

    async def fetch_image(
        self,
        filename: str,
        subfolder: str = "",
        img_type: str = "output",
    ) -> tuple[bytes, str] | None:
        """Fetch image bytes from archive dir, ComfyUI /view, or local ComfyUI folders."""
        img_type_clean = (img_type or "output").strip().lower()
        if img_type_clean == "archive":
            path = _safe_resolve_under(self.archive_dir, "", filename)
            if path and path.is_file():
                ctype = mimetypes.guess_type(path.name)[0] or "image/png"
                return path.read_bytes(), ctype
            return None

        if img_type_clean not in {"output", "temp", "input"}:
            return None

        validated = _validate_rel_parts(subfolder, filename)
        if validated is None:
            return None
        sub_clean, name_clean = validated

        if self.session and not self.session.closed:
            query = urlencode(
                {
                    "filename": name_clean,
                    "subfolder": sub_clean,
                    "type": img_type_clean,
                }
            )
            try:
                async with self.session.get(
                    f"{self.comfy_url}/view?{query}",
                    timeout=aiohttp.ClientTimeout(total=8),
                ) as resp:
                    if resp.status == 200:
                        data = await resp.read()
                        ctype = (
                            resp.headers.get("Content-Type")
                            or mimetypes.guess_type(name_clean)[0]
                            or "image/png"
                        )
                        return data, ctype
            except (aiohttp.ClientError, asyncio.TimeoutError):
                pass

        folder_map = {
            "output": self.output_dir,
            "temp": self.temp_dir,
            "input": self.input_dir,
        }
        disk_candidate = _safe_resolve_under(folder_map[img_type_clean], sub_clean, name_clean)
        if disk_candidate is None:
            return None
        try:
            if disk_candidate.is_file():
                ctype = mimetypes.guess_type(disk_candidate.name)[0] or "image/png"
                return disk_candidate.read_bytes(), ctype
        except OSError:
            return None
        return None

    def image_exists(
        self,
        filename: str,
        subfolder: str = "",
        img_type: str = "output",
    ) -> bool:
        """Check whether an image file currently exists on local disk."""
        img_type_clean = (img_type or "output").strip().lower()
        folder_map = {
            "output": self.output_dir,
            "temp": self.temp_dir,
            "input": self.input_dir,
            "archive": self.archive_dir,
        }
        root = folder_map.get(img_type_clean)
        if root is None:
            return False
        candidate = _safe_resolve_under(
            root,
            "" if img_type_clean == "archive" else subfolder,
            filename,
        )
        if candidate is None:
            return False
        try:
            return candidate.is_file()
        except OSError:
            return False

    def validate_image_query(self, subfolder: str, filename: str) -> bool:
        """Validate user-supplied filename/subfolder query parameters against traversal."""
        if filename:
            return _validate_rel_parts(subfolder, filename) is not None
        if subfolder:
            sub = subfolder.strip().replace("\\", "/")
            parts = [p for p in sub.split("/") if p]
            if any(p in {".", ".."} or ":" in p for p in parts):
                return False
        return True

    def delete_output_files(self, images: list[dict[str, Any]]) -> list[str]:
        """Safely unlink generated output PNGs strictly inside output_dir (never archive_dir)."""
        deleted_files: list[str] = []
        try:
            archive_root = self.archive_dir.resolve()
        except OSError:
            archive_root = None

        for img in images or []:
            img_type = str(img.get("type") or "output").strip().lower()
            if img_type != "output":
                continue
            fname = str(img.get("filename") or "").strip()
            sub = str(img.get("subfolder") or "").strip()
            target = _safe_resolve_under(self.output_dir, sub, fname)
            if target is None:
                continue
            if archive_root is not None:
                try:
                    if target == archive_root or target.is_relative_to(archive_root):
                        continue
                except ValueError:
                    pass
            try:
                if target.is_file():
                    target.unlink()
                    deleted_files.append(str(target))
            except FileNotFoundError:
                continue
            except OSError as exc:
                LOGGER.warning("Failed to remove output file %s: %s", target, exc)
        return deleted_files

    def register_ws_client(self, ws: web.WebSocketResponse) -> None:
        self._ws_clients.add(ws)

    def unregister_ws_client(self, ws: web.WebSocketResponse) -> None:
        self._ws_clients.discard(ws)

    async def broadcast(self, event_type: str, data: dict[str, Any]) -> None:
        if not self._ws_clients:
            return
        message = json.dumps({"type": event_type, "data": data}, ensure_ascii=False)
        stale: list[web.WebSocketResponse] = []
        for ws in list(self._ws_clients):
            try:
                await ws.send_str(message)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self._ws_clients.discard(ws)

    async def _ws_bridge_loop(self) -> None:
        ws_base = self.comfy_url.replace("http://", "ws://").replace("https://", "wss://")
        ws_url = f"{ws_base}/ws?clientId={self.client_id}"

        while True:
            try:
                assert self.session is not None
                async with self.session.ws_connect(
                    ws_url,
                    heartbeat=20.0,
                    max_msg_size=32 * 1024 * 1024,
                    timeout=aiohttp.ClientWSTimeout(ws_close=5.0),
                ) as ws:
                    self.comfy_ws_online = True
                    self._starting = False
                    await self.broadcast("bridge_status", {"comfy_online": True})

                    async for msg in ws:
                        if msg.type == aiohttp.WSMsgType.TEXT:
                            await self._handle_text_ws_message(msg.data)
                        elif msg.type == aiohttp.WSMsgType.BINARY:
                            await self._handle_binary_ws_message(msg.data)
                        elif msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.ERROR):
                            break
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                LOGGER.debug("ComfyUI WS bridge disconnected/waiting: %s", exc)
            finally:
                if self.comfy_ws_online:
                    self.comfy_ws_online = False
                    self._active_prompt_id = None
                    await self.broadcast("bridge_status", {"comfy_online": False})

            await asyncio.sleep(2.0)

    async def _handle_text_ws_message(self, raw_text: str) -> None:
        try:
            payload = json.loads(raw_text)
        except ValueError:
            return
        if not isinstance(payload, dict):
            return

        evt_type = str(payload.get("type") or "")
        data = payload.get("data") or {}
        if not isinstance(data, dict):
            data = {}

        if evt_type == "status":
            exec_info = ((data.get("status") or {}).get("exec_info")) or {}
            q_rem = int(exec_info.get("queue_remaining") or 0)
            queue_res = await self._get_json("/queue", timeout=1.0)
            running = len((queue_res or {}).get("queue_running") or []) if queue_res else (1 if q_rem > 0 else 0)
            pending = len((queue_res or {}).get("queue_pending") or []) if queue_res else max(0, q_rem - running)
            await self.broadcast(
                "status",
                {
                    "queue_running": running,
                    "queue_pending": pending,
                    "queue_remaining": q_rem,
                },
            )
            return

        if evt_type == "execution_start":
            prompt_id = data.get("prompt_id")
            self._active_prompt_id = prompt_id
            await self.history.mark_running(prompt_id)
            await self.broadcast("execution_start", {"prompt_id": prompt_id})
            return

        if evt_type == "executing":
            prompt_id = data.get("prompt_id") or self._active_prompt_id
            node = data.get("node")
            if node is None:
                self._active_prompt_id = None
            await self.broadcast("executing", {"prompt_id": prompt_id, "node": node})
            return

        if evt_type == "progress":
            val = int(data.get("value") or 0)
            mx = max(1, int(data.get("max") or 1))
            prompt_id = data.get("prompt_id") or self._active_prompt_id
            await self.broadcast(
                "progress",
                {
                    "value": val,
                    "max": mx,
                    "percent": round((val / mx) * 100.0, 1),
                    "prompt_id": prompt_id,
                    "node": data.get("node"),
                },
            )
            return

        if evt_type == "executed":
            prompt_id = data.get("prompt_id")
            output = data.get("output") or {}
            raw_images = output.get("images") or []
            images = await self.history.mark_completed(prompt_id, raw_images)
            await self.broadcast(
                "executed",
                {
                    "prompt_id": prompt_id,
                    "node": data.get("node"),
                    "images": images,
                },
            )
            return

        if evt_type == "execution_success":
            prompt_id = data.get("prompt_id")
            await self.history.mark_success_if_pending(prompt_id)
            await self.broadcast("execution_success", {"prompt_id": prompt_id})
            return

        if evt_type == "execution_interrupted":
            prompt_id = data.get("prompt_id")
            await self.history.mark_interrupted(prompt_id)
            await self.broadcast(
                "execution_interrupted",
                {
                    "prompt_id": prompt_id,
                    "node_type": data.get("node_type"),
                },
            )
            return

        if evt_type == "execution_error":
            prompt_id = data.get("prompt_id")
            err_msg = str(data.get("exception_message") or "生成执行出错")
            await self.history.mark_error(prompt_id, err_msg)
            await self.broadcast(
                "execution_error",
                {
                    "prompt_id": prompt_id,
                    "node_id": data.get("node_id"),
                    "node_type": data.get("node_type"),
                    "message": err_msg,
                },
            )

    async def _handle_binary_ws_message(self, raw: bytes) -> None:
        if len(raw) < 8:
            return
        event_type = struct.unpack(">I", raw[:4])[0]
        if event_type == 1:
            # BinaryEventTypes.PREVIEW_IMAGE: 4-byte image format (1=JPEG, 2=PNG) + image bytes
            type_num = struct.unpack(">I", raw[4:8])[0]
            mime = "image/png" if type_num == 2 else "image/jpeg"
            img_bytes = raw[8:]
            if not img_bytes:
                return
            b64 = base64.b64encode(img_bytes).decode("ascii")
            await self.broadcast(
                "preview",
                {
                    "data_url": f"data:{mime};base64,{b64}",
                    "prompt_id": self._active_prompt_id,
                },
            )
        elif event_type == 4:
            # BinaryEventTypes.PREVIEW_IMAGE_WITH_METADATA: 4-byte meta len + json + image bytes
            meta_len = struct.unpack(">I", raw[4:8])[0]
            if len(raw) <= 8 + meta_len:
                return
            try:
                meta = json.loads(raw[8 : 8 + meta_len].decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                meta = {}
            mime = str(meta.get("image_type") or "image/jpeg")
            img_bytes = raw[8 + meta_len :]
            if not img_bytes:
                return
            b64 = base64.b64encode(img_bytes).decode("ascii")
            await self.broadcast(
                "preview",
                {
                    "data_url": f"data:{mime};base64,{b64}",
                    "prompt_id": meta.get("prompt_id") or self._active_prompt_id,
                },
            )
