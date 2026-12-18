"""Generation history persistence and archive helper for Asterism Studio."""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

from PIL import Image, ImageOps
from PIL.PngImagePlugin import PngInfo

_SERVER_DIR = str(Path(__file__).resolve().parent)
if _SERVER_DIR not in sys.path:
    sys.path.insert(0, _SERVER_DIR)

from config import ARCHIVE_DIR, HISTORY_FILE

MAX_HISTORY_ITEMS = 500
_INVALID_WIN_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')


def utc_iso_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_image_url(filename: str, subfolder: str = "", img_type: str = "output") -> str:
    query = urlencode(
        {
            "filename": filename,
            "subfolder": subfolder or "",
            "type": img_type or "output",
        }
    )
    return f"/api/image?{query}"


class HistoryStore:
    """Async-safe JSON persistence for Studio generation history."""

    def __init__(self, path: Path | None = None, max_items: int = MAX_HISTORY_ITEMS) -> None:
        self.path = path or HISTORY_FILE
        self.max_items = max_items
        self._lock = asyncio.Lock()
        self._items: list[dict[str, Any]] = self._load_from_disk()

    def _load_from_disk(self) -> list[dict[str, Any]]:
        if not self.path.is_file():
            return []
        try:
            data = json.loads(self.path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            return []
        if isinstance(data, dict) and isinstance(data.get("items"), list):
            items = data["items"]
        elif isinstance(data, list):
            items = data
        else:
            return []
        return [self._normalize_item(item) for item in items if isinstance(item, dict)]

    @staticmethod
    def _normalize_item(item: dict[str, Any]) -> dict[str, Any]:
        archived_files = list(item.get("archived_files") or [])
        item["archived_files"] = archived_files
        item["archived"] = bool(archived_files)
        item["images"] = list(item.get("images") or [])
        return item

    def _save_to_disk(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"version": 1, "items": self._items[: self.max_items]}
        tmp_path = self.path.with_suffix(".json.tmp")
        tmp_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(tmp_path, self.path)

    async def add_submission(self, prompt_id: str, params: dict[str, Any]) -> dict[str, Any]:
        async with self._lock:
            now_ms = int(time.time() * 1000)
            entry: dict[str, Any] = {
                "prompt_id": prompt_id,
                "mode": params["mode"],
                "created_at": utc_iso_now(),
                "timestamp_ms": now_ms,
                "status": "queued",
                "params": params,
                "images": [],
                "archived": False,
                "archived_files": [],
            }
            self._items.insert(0, entry)
            if len(self._items) > self.max_items:
                self._items = self._items[: self.max_items]
            self._save_to_disk()
            return entry

    async def mark_running(self, prompt_id: str) -> None:
        if not prompt_id:
            return
        async with self._lock:
            item = self._find_by_prompt_id(prompt_id)
            if item and item.get("status") == "queued":
                item["status"] = "running"
                self._save_to_disk()

    async def mark_completed(self, prompt_id: str, raw_images: list[dict[str, Any]]) -> list[dict[str, str]]:
        enriched: list[dict[str, str]] = []
        for img in raw_images or []:
            filename = str(img.get("filename") or "").strip()
            if not filename:
                continue
            subfolder = str(img.get("subfolder") or "")
            img_type = str(img.get("type") or "output")
            enriched.append(
                {
                    "filename": filename,
                    "subfolder": subfolder,
                    "type": img_type,
                    "url": build_image_url(filename, subfolder, img_type),
                }
            )
        if not prompt_id:
            return enriched

        async with self._lock:
            item = self._find_by_prompt_id(prompt_id)
            if item is not None:
                existing_keys = {
                    (x.get("filename"), x.get("subfolder"), x.get("type"))
                    for x in item["images"]
                }
                for img in enriched:
                    key = (img["filename"], img["subfolder"], img["type"])
                    if key not in existing_keys:
                        item["images"].append(img)
                        existing_keys.add(key)
                if item["images"] or item.get("status") in {"queued", "running"}:
                    item["status"] = "completed"
                self._save_to_disk()
        return enriched

    async def mark_success_if_pending(self, prompt_id: str) -> None:
        if not prompt_id:
            return
        async with self._lock:
            item = self._find_by_prompt_id(prompt_id)
            if item and item.get("status") in {"queued", "running"}:
                item["status"] = "completed"
                self._save_to_disk()

    async def mark_interrupted(self, prompt_id: str) -> None:
        if not prompt_id:
            return
        async with self._lock:
            item = self._find_by_prompt_id(prompt_id)
            if item and item.get("status") in {"queued", "running"}:
                item["status"] = "interrupted"
                self._save_to_disk()

    async def mark_error(self, prompt_id: str, message: str) -> None:
        if not prompt_id:
            return
        async with self._lock:
            item = self._find_by_prompt_id(prompt_id)
            if item:
                item["status"] = "error"
                item["error"] = message
                self._save_to_disk()

    async def mark_archived(
        self,
        prompt_id: str | None,
        source_filename: str,
        archive_record: dict[str, Any],
    ) -> None:
        async with self._lock:
            target = self._find_by_prompt_id(prompt_id) if prompt_id else None
            if target is None and source_filename:
                for entry in self._items:
                    if any(img.get("filename") == source_filename for img in entry.get("images", [])):
                        target = entry
                        break
            if target is not None:
                target["archived_files"].append(archive_record)
                target["archived"] = True
                self._save_to_disk()

    async def list_items(self, limit: int = 50, mode: str | None = None) -> tuple[list[dict[str, Any]], int]:
        async with self._lock:
            clamped = max(1, min(200, int(limit)))
            filtered = self._items
            if mode:
                mode_l = mode.strip().lower()
                filtered = [item for item in self._items if item.get("mode") == mode_l]
            return [self._normalize_item(dict(item)) for item in filtered[:clamped]], len(filtered)

    async def prune_missing_images(self, image_exists_fn: Any) -> int:
        """Remove externally deleted images (and empty completed records) from history."""
        async with self._lock:
            changed = False
            removed_records = 0
            next_items: list[dict[str, Any]] = []

            for item in self._items:
                status = item.get("status")
                images = list(item.get("images") or [])
                if status in {"queued", "running"} or not images:
                    next_items.append(item)
                    continue

                kept_images = [
                    img
                    for img in images
                    if image_exists_fn(
                        str(img.get("filename") or ""),
                        str(img.get("subfolder") or ""),
                        str(img.get("type") or "output"),
                    )
                ]
                if len(kept_images) != len(images):
                    changed = True
                if not kept_images:
                    removed_records += 1
                    continue
                if len(kept_images) != len(images):
                    item["images"] = kept_images
                next_items.append(item)

            if changed:
                self._items = next_items
                self._save_to_disk()
            return removed_records

    async def list_pending_prompt_ids(self) -> list[str]:
        async with self._lock:
            return [
                item["prompt_id"]
                for item in self._items
                if item.get("status") in {"queued", "running"} and item.get("prompt_id")
            ]

    async def delete_entry(
        self,
        prompt_id: str,
        filename: str = "",
        subfolder: str | None = None,
    ) -> dict[str, Any] | None:
        """Delete an image or entire entry by prompt_id and persist history atomically."""
        if not prompt_id:
            return None
        async with self._lock:
            idx = None
            target = None
            for i, item in enumerate(self._items):
                if item.get("prompt_id") == prompt_id:
                    idx = i
                    target = item
                    break
            if target is None or idx is None:
                return None

            images = list(target.get("images") or [])
            if not filename:
                self._items.pop(idx)
                self._save_to_disk()
                return {
                    "found": True,
                    "removed_images": images,
                    "item_removed": True,
                }

            matched: list[dict[str, Any]] = []
            remaining: list[dict[str, Any]] = []
            for img in images:
                fname_match = img.get("filename") == filename
                sub_match = subfolder is None or str(img.get("subfolder") or "") == subfolder
                if fname_match and sub_match:
                    matched.append(img)
                else:
                    remaining.append(img)

            if not matched:
                return {
                    "found": False,
                    "removed_images": [],
                    "item_removed": False,
                }

            if not remaining:
                self._items.pop(idx)
                item_removed = True
            else:
                target["images"] = remaining
                item_removed = False

            self._save_to_disk()
            return {
                "found": True,
                "removed_images": matched,
                "item_removed": item_removed,
            }

    async def delete_batch(self, targets: list[dict[str, Any]]) -> dict[str, Any]:
        """Atomically delete multiple history entries or specific images in one disk write."""
        if not targets:
            return {"removed_images": [], "removed_count": 0}

        async with self._lock:
            removed_images: list[dict[str, Any]] = []
            removed_count = 0
            changed = False

            for spec in targets:
                prompt_id = str(spec.get("prompt_id") or "").strip()
                filename = str(spec.get("filename") or "").strip()
                subfolder = spec.get("subfolder")
                if not prompt_id:
                    continue

                idx = None
                target = None
                for i, item in enumerate(self._items):
                    if item.get("prompt_id") == prompt_id:
                        idx = i
                        target = item
                        break
                if target is None or idx is None:
                    continue

                images = list(target.get("images") or [])
                if not filename:
                    self._items.pop(idx)
                    removed_images.extend(images)
                    removed_count += max(1, len(images))
                    changed = True
                    continue

                matched: list[dict[str, Any]] = []
                remaining: list[dict[str, Any]] = []
                for img in images:
                    fname_match = img.get("filename") == filename
                    sub_match = subfolder is None or str(img.get("subfolder") or "") == str(subfolder)
                    if fname_match and sub_match:
                        matched.append(img)
                    else:
                        remaining.append(img)

                if not matched:
                    continue
                removed_images.extend(matched)
                removed_count += len(matched)
                changed = True
                if not remaining:
                    self._items.pop(idx)
                else:
                    target["images"] = remaining

            if changed:
                self._save_to_disk()
            return {
                "removed_images": removed_images,
                "removed_count": removed_count,
            }

    def _find_by_prompt_id(self, prompt_id: str | None) -> dict[str, Any] | None:
        if not prompt_id:
            return None
        for item in self._items:
            if item.get("prompt_id") == prompt_id:
                return item
        return None


def sanitize_archive_filename(
    source_filename: str,
    custom_name: str = "",
    flip_h: bool = False,
    archive_dir: Path | None = None,
) -> Path:
    """Create a collision-free, traversal-safe destination path inside ARCHIVE_DIR."""
    target_dir = archive_dir or ARCHIVE_DIR
    target_dir.mkdir(parents=True, exist_ok=True)

    src_name = Path(source_filename).name
    src_stem, src_ext = os.path.splitext(src_name)
    ext = src_ext if src_ext.lower() in {".png", ".jpg", ".jpeg", ".webp"} else ".png"

    raw_base = custom_name.strip() if custom_name and custom_name.strip() else src_stem
    # Strip extension if user provided one in custom_name
    base_name = Path(raw_base).name
    base_stem, base_ext = os.path.splitext(base_name)
    if base_ext.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
        ext = base_ext.lower()
        base_name = base_stem

    clean_stem = _INVALID_WIN_CHARS.sub("_", base_name).strip(" ._")
    if not clean_stem:
        clean_stem = f"asterism_{datetime.now().strftime('%Y%m%d_%H%M%S')}"

    if flip_h and not custom_name.strip() and not clean_stem.endswith("_flip"):
        clean_stem = f"{clean_stem}_flip"

    candidate = target_dir / f"{clean_stem}{ext}"
    counter = 1
    while candidate.exists():
        candidate = target_dir / f"{clean_stem}_{counter}{ext}"
        counter += 1
    return candidate


def archive_image_bytes(
    raw_bytes: bytes,
    source_filename: str,
    flip_h: bool = False,
    custom_name: str = "",
    archive_dir: Path | None = None,
) -> Path:
    """Write (and optionally horizontally mirror) image bytes into the archive folder."""
    dest = sanitize_archive_filename(
        source_filename=source_filename,
        custom_name=custom_name,
        flip_h=flip_h,
        archive_dir=archive_dir,
    )
    if not flip_h:
        dest.write_bytes(raw_bytes)
        return dest

    with Image.open(BytesIO(raw_bytes)) as img:
        mirrored = ImageOps.mirror(img)
        ext = dest.suffix.lower()
        if ext == ".png":
            png_info = PngInfo()
            for key, val in (img.info or {}).items():
                if isinstance(val, str):
                    png_info.add_text(key, val)
            mirrored.save(dest, format="PNG", pnginfo=png_info)
        elif ext in {".jpg", ".jpeg"}:
            if mirrored.mode not in {"RGB", "L"}:
                mirrored = mirrored.convert("RGB")
            mirrored.save(dest, format="JPEG", quality=95)
        elif ext == ".webp":
            mirrored.save(dest, format="WEBP", quality=95)
        else:
            mirrored.save(dest)
    return dest
