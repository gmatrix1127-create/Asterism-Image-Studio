"""Persistent user-curated custom favorites tag library for Asterism Studio."""

from __future__ import annotations

import asyncio
import json
import os
import sys
import uuid
from pathlib import Path
from typing import Any

_SERVER_DIR = str(Path(__file__).resolve().parent)
if _SERVER_DIR not in sys.path:
    sys.path.insert(0, _SERVER_DIR)

from config import SERVER_DIR
from pinyin_util import text_to_pinyin

CUSTOM_TAGS_FILE = Path(
    os.environ.get("ASTERISM_CUSTOM_TAGS_FILE", str(SERVER_DIR / "custom_tags.json"))
)


def _default_payload() -> dict[str, Any]:
    return {
        "version": 1,
        "categories": [
            {
                "id": "cat_default",
                "name": "默认常用",
                "items": [],
            }
        ],
    }


def _enrich_item(raw: dict[str, Any]) -> dict[str, Any] | None:
    tag = str(raw.get("tag") or "").replace("\xa0", " ").strip()
    if not tag:
        return None
    label = str(raw.get("label") or "").replace("\xa0", " ").strip() or tag
    try:
        weight = round(max(0.1, min(2.5, float(raw.get("weight", 1.0)))), 2)
    except (TypeError, ValueError):
        weight = 1.0
    item_id = str(raw.get("id") or "").strip() or f"tag_{uuid.uuid4().hex[:10]}"
    py, py_init = text_to_pinyin(label)
    return {
        "id": item_id,
        "tag": tag,
        "label": label,
        "weight": weight,
        "py": py,
        "py_init": py_init,
    }


def normalize_custom_payload(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict):
        return _default_payload()
    raw_cats = data.get("categories")
    if not isinstance(raw_cats, list) or not raw_cats:
        return _default_payload()

    categories: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for raw_cat in raw_cats:
        if not isinstance(raw_cat, dict):
            continue
        name = str(raw_cat.get("name") or "").strip()
        if not name:
            continue
        cid = str(raw_cat.get("id") or "").strip() or f"cat_{uuid.uuid4().hex[:8]}"
        if cid in seen_ids:
            cid = f"cat_{uuid.uuid4().hex[:8]}"
        seen_ids.add(cid)

        items: list[dict[str, Any]] = []
        for raw_item in raw_cat.get("items") or []:
            if not isinstance(raw_item, dict):
                continue
            enriched = _enrich_item(raw_item)
            if enriched:
                items.append(enriched)
        categories.append({"id": cid, "name": name[:32], "items": items})

    if not categories:
        return _default_payload()
    return {"version": 1, "categories": categories}


class CustomTagsStore:
    """Async-safe JSON store for the user's custom favorites tag library."""

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or CUSTOM_TAGS_FILE
        self._lock = asyncio.Lock()
        self._data: dict[str, Any] = self._load_from_disk()

    def _load_from_disk(self) -> dict[str, Any]:
        if not self.path.is_file():
            return _default_payload()
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            return _default_payload()
        return normalize_custom_payload(raw)

    def _save_to_disk(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # Strip derived py fields when persisting to keep JSON clean
        clean_cats = []
        for cat in self._data.get("categories") or []:
            clean_cats.append(
                {
                    "id": cat["id"],
                    "name": cat["name"],
                    "items": [
                        {
                            "id": it["id"],
                            "tag": it["tag"],
                            "label": it["label"],
                            "weight": it["weight"],
                        }
                        for it in cat.get("items") or []
                    ],
                }
            )
        payload = {"version": 1, "categories": clean_cats}
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)

    async def get_data(self) -> dict[str, Any]:
        async with self._lock:
            return normalize_custom_payload(self._data)

    async def save_data(self, incoming: Any) -> dict[str, Any]:
        async with self._lock:
            self._data = normalize_custom_payload(incoming)
            self._save_to_disk()
            return normalize_custom_payload(self._data)
