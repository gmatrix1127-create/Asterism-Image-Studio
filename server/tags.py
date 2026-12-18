"""Tag preset loader (SixGod JSONs) and bilingual Danbooru search index."""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path
from typing import Any

_SERVER_DIR = str(Path(__file__).resolve().parent)
if _SERVER_DIR not in sys.path:
    sys.path.insert(0, _SERVER_DIR)

from config import (
    SIXGOD_CATEGORY_ORDER,
    SIXGOD_DISPLAY_NAMES,
    SIX_GOD_DIR,
    TAG_COMPLETE_DIR,
)
from pinyin_util import is_subsequence, text_to_pinyin

CATEGORY_NAMES: dict[int, str] = {
    0: "general",
    1: "artist",
    3: "copyright",
    4: "character",
    5: "meta",
}


def _clean_text(value: Any) -> str:
    return str(value or "").replace("\xa0", " ").strip()


def _flatten_preset_dict(node: dict[str, Any], prefix: str = "") -> list[dict[str, str]]:
    """Recursively flatten arbitrarily nested preset dicts into {label, tag} items."""
    items: list[dict[str, str]] = []
    for raw_key, raw_val in node.items():
        key = _clean_text(raw_key)
        label = f"{prefix} / {key}" if prefix and key else (key or prefix)
        if isinstance(raw_val, dict):
            items.extend(_flatten_preset_dict(raw_val, prefix=label))
        elif isinstance(raw_val, list):
            joined = ", ".join(_clean_text(x) for x in raw_val if _clean_text(x))
            if label and joined:
                py, py_init = text_to_pinyin(label)
                items.append({"label": label, "tag": joined, "py": py, "py_init": py_init})
        else:
            tag = _clean_text(raw_val)
            if label and tag:
                py, py_init = text_to_pinyin(label)
                items.append({"label": label, "tag": tag, "py": py, "py_init": py_init})
    return items


def load_sixgod_categories(sixgod_dir: Path | None = None) -> dict[str, Any]:
    """Load all SixGod JSON category files in a deterministic order."""
    directory = sixgod_dir or SIX_GOD_DIR
    if not directory.is_dir():
        return {"total_categories": 0, "total_items": 0, "categories": []}

    order_map = {name: idx for idx, name in enumerate(SIXGOD_CATEGORY_ORDER)}
    json_files = sorted(
        directory.glob("*.json"),
        key=lambda p: (order_map.get(p.stem, 999), p.name),
    )

    categories: list[dict[str, Any]] = []
    total_items = 0

    for path in json_files:
        try:
            raw_data = json.loads(path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            continue
        if not isinstance(raw_data, dict):
            continue

        subcategories: list[dict[str, Any]] = []
        cat_items = 0
        loose_items: list[dict[str, str]] = []

        for raw_sub_name, sub_val in raw_data.items():
            sub_name = _clean_text(raw_sub_name)
            if isinstance(sub_val, dict):
                items = _flatten_preset_dict(sub_val)
                if items:
                    subcategories.append({"name": sub_name, "items": items})
                    cat_items += len(items)
            else:
                tag = _clean_text(sub_val)
                if sub_name and tag:
                    py, py_init = text_to_pinyin(sub_name)
                    loose_items.append({"label": sub_name, "tag": tag, "py": py, "py_init": py_init})

        if loose_items:
            subcategories.append({"name": "默认", "items": loose_items})
            cat_items += len(loose_items)

        cat_id = path.stem
        categories.append(
            {
                "id": cat_id,
                "name": SIXGOD_DISPLAY_NAMES.get(cat_id, cat_id),
                "filename": path.name,
                "item_count": cat_items,
                "subcategories": subcategories,
            }
        )
        total_items += cat_items

    return {
        "total_categories": len(categories),
        "total_items": total_items,
        "categories": categories,
    }


class TagIndex:
    """In-memory bilingual Danbooru + TagCompleteCN tag index."""

    def __init__(self, tag_dir: Path | None = None) -> None:
        self.tag_dir = tag_dir or TAG_COMPLETE_DIR
        self._entries: list[dict[str, Any]] = []
        # Tuple layout for ultra-fast scan:
        # (haystack, tag_l, tag_sp_l, zh_l, py_l, py_init_l, aliases_l, aliases_set, entry)
        self._rows: list[
            tuple[str, str, str, str, str, str, str, frozenset[str], dict[str, Any]]
        ] = []
        self._zh_rows: list[
            tuple[str, str, str, str, str, dict[str, Any]]
        ] = []
        self._zh_lookup: dict[str, str] = {}
        self.load()

    @property
    def size(self) -> int:
        return len(self._entries)

    def load(self) -> None:
        """Load and merge danbooru.csv and Tags-zh-full-pack.csv into memory."""
        zh_path = self.tag_dir / "Tags-zh-full-pack.csv"
        danbooru_path = self.tag_dir / "danbooru.csv"

        zh_map: dict[str, str] = {}
        if zh_path.is_file():
            with zh_path.open("r", encoding="utf-8-sig", newline="") as fh:
                for row in csv.reader(fh):
                    if not row or len(row) < 2:
                        continue
                    key = row[0].strip()
                    val = ",".join(row[1:]).strip()
                    if key and val:
                        zh_map[key] = val

        used_zh_keys: set[str] = set()
        raw_entries: list[dict[str, Any]] = []

        if danbooru_path.is_file():
            with danbooru_path.open("r", encoding="utf-8-sig", newline="") as fh:
                for row in csv.reader(fh):
                    if not row or len(row) < 3:
                        continue
                    tag = row[0].strip()
                    if not tag:
                        continue
                    try:
                        category = int(row[1])
                        post_count = int(row[2])
                    except ValueError:
                        continue

                    aliases: list[str] = []
                    if len(row) >= 4 and row[3]:
                        aliases = [a.strip() for a in row[3].split(",") if a.strip()]

                    zh = zh_map.get(tag, "")
                    if zh:
                        used_zh_keys.add(tag)
                    else:
                        under_key = tag.replace(" ", "_")
                        if under_key in zh_map:
                            zh = zh_map[under_key]
                            used_zh_keys.add(under_key)
                        else:
                            for alias in aliases:
                                if alias in zh_map:
                                    zh = zh_map[alias]
                                    used_zh_keys.add(alias)
                                    break

                    raw_entries.append(
                        {
                            "tag": tag,
                            "display": tag.replace("_", " "),
                            "zh": zh,
                            "category": category,
                            "category_name": CATEGORY_NAMES.get(category, "other"),
                            "post_count": post_count,
                            "aliases": aliases,
                        }
                    )

        # Include remaining Chinese-translated tags that weren't in danbooru.csv
        for key, zh in zh_map.items():
            if key in used_zh_keys:
                continue
            raw_entries.append(
                {
                    "tag": key,
                    "display": key.replace("_", " "),
                    "zh": zh,
                    "category": 0,
                    "category_name": "general",
                    "post_count": 1,
                    "aliases": [],
                }
            )

        # Pre-sort descending by Danbooru frequency once at startup
        raw_entries.sort(key=lambda item: item["post_count"], reverse=True)
        self._entries = raw_entries

        rows: list[
            tuple[str, str, str, str, str, str, str, frozenset[str], dict[str, Any]]
        ] = []
        zh_rows: list[tuple[str, str, str, str, str, dict[str, Any]]] = []
        zh_lookup: dict[str, str] = {}
        for entry in raw_entries:
            tag_l = entry["tag"].lower()
            tag_sp_l = entry["display"].lower()
            zh = entry["zh"]
            zh_l = zh.lower()
            py_l, py_init_l = text_to_pinyin(zh) if zh else ("", "")
            aliases_lower = [a.lower() for a in entry["aliases"]]
            aliases_sp_lower = [a.replace("_", " ").lower() for a in entry["aliases"]]
            aliases_joined = ",".join(aliases_lower + aliases_sp_lower)
            aliases_set = frozenset(aliases_lower + aliases_sp_lower)
            haystack = f"{tag_l}\t{tag_sp_l}\t{zh_l}\t{py_l}\t{py_init_l}\t{aliases_joined}"
            rows.append(
                (haystack, tag_l, tag_sp_l, zh_l, py_l, py_init_l, aliases_joined, aliases_set, entry)
            )
            if zh:
                zh_rows.append((zh_l, py_l, py_init_l, tag_sp_l, haystack, entry))
                zh_lookup.setdefault(tag_l, zh)
                zh_lookup.setdefault(tag_sp_l, zh)
                for a_sp in aliases_sp_lower:
                    zh_lookup.setdefault(a_sp, zh)
        self._rows = rows
        self._zh_rows = zh_rows
        self._zh_lookup = zh_lookup

    def register_sixgod_labels(self, categories_payload: dict[str, Any]) -> None:
        """Supplement lookup map with SixGod Chinese preset labels."""
        for cat in categories_payload.get("categories") or []:
            for sub in cat.get("subcategories") or []:
                for item in sub.get("items") or []:
                    raw_tag = _clean_text(item.get("tag")).lower()
                    label = _clean_text(item.get("label"))
                    if not raw_tag or not label:
                        continue
                    sp_tag = raw_tag.replace("_", " ")
                    self._zh_lookup.setdefault(raw_tag, label)
                    self._zh_lookup.setdefault(sp_tag, label)

    def lookup_many(self, tags: list[str]) -> dict[str, str]:
        """Return Chinese translations for a batch of English Danbooru tags."""
        out: dict[str, str] = {}
        for raw in tags[:300]:
            text = _clean_text(raw)
            if not text:
                continue
            key_sp = " ".join(text.lower().replace("_", " ").split())
            key_un = key_sp.replace(" ", "_")
            zh = self._zh_lookup.get(key_sp) or self._zh_lookup.get(key_un) or ""
            if zh:
                out[key_sp] = zh
        return out

    def search(self, query: str, limit: int = 30) -> list[dict[str, Any]]:
        """Search tags by Chinese, Pinyin (full/initials), fuzzy char match, English, or aliases."""
        clamped_limit = max(1, min(100, int(limit)))
        q_raw = (query or "").strip().lower()
        if not q_raw:
            return self._entries[:clamped_limit]

        q_under = q_raw.replace(" ", "_")
        q_space = q_raw.replace("_", " ")
        q_compact = q_raw.replace(" ", "").replace("_", "")
        need_alt = q_under != q_raw or q_space != q_raw
        is_ascii_alpha = q_compact.isascii() and q_compact.isalpha()
        cjk_chars = [ch for ch in q_raw if "\u4e00" <= ch <= "\u9fff"]
        multi_terms = [t for t in q_space.split(" ") if t]

        tier0: list[dict[str, Any]] = []
        tier1: list[dict[str, Any]] = []
        tier2: list[dict[str, Any]] = []
        tier3: list[dict[str, Any]] = []
        tier4: list[dict[str, Any]] = []
        tier5: list[dict[str, Any]] = []
        seen_tags: set[str] = set()

        def _add(bucket: list[dict[str, Any]], entry: dict[str, Any]) -> None:
            t = entry["tag"]
            if t not in seen_tags:
                seen_tags.add(t)
                bucket.append(entry)

        # Pass 1: exact / prefix / alias / substring / direct pinyin matches across all 140k tags
        for (
            haystack,
            tag_l,
            tag_sp_l,
            zh_l,
            py_l,
            py_init_l,
            aliases_joined,
            aliases_set,
            entry,
        ) in self._rows:
            if q_raw not in haystack and (
                not need_alt or (q_under not in haystack and q_space not in haystack)
            ):
                if not (is_ascii_alpha and len(q_compact) >= 2 and q_compact in haystack):
                    continue

            if tag_l == q_under or tag_sp_l == q_space or zh_l == q_raw or (
                is_ascii_alpha and py_l == q_compact
            ):
                _add(tier0, entry)
            elif (
                tag_l.startswith(q_under)
                or tag_sp_l.startswith(q_space)
                or zh_l.startswith(q_raw)
                or (is_ascii_alpha and len(q_compact) >= 2 and (py_l.startswith(q_compact) or py_init_l == q_compact))
            ):
                _add(tier1, entry)
            elif q_under in aliases_set or q_space in aliases_set or q_raw in aliases_set:
                _add(tier2, entry)
            elif (
                q_raw in zh_l
                or q_under in tag_l
                or q_space in tag_sp_l
                or (
                    is_ascii_alpha
                    and len(q_compact) >= 2
                    and (q_compact in py_l or (len(q_compact) >= 2 and py_init_l.startswith(q_compact)))
                )
            ):
                _add(tier3, entry)
            elif (
                q_raw in aliases_joined
                or q_under in aliases_joined
                or q_space in aliases_joined
                or (is_ascii_alpha and len(q_compact) >= 2 and q_compact in py_init_l)
            ):
                _add(tier4, entry)

        merged = tier0 + tier1 + tier2 + tier3 + tier4
        if len(merged) >= clamped_limit:
            return merged[:clamped_limit]

        # Pass 2: Fuzzy matching when exact/substring hits didn't fill the limit
        # 2a. Order-independent CJK character-bag match across all Chinese-translated entries
        if len(cjk_chars) >= 2:
            unique_cjk = tuple(dict.fromkeys(cjk_chars))
            for zh_l, _py, _pyi, _tag_sp, _hay, entry in self._zh_rows:
                if entry["tag"] in seen_tags:
                    continue
                if all(ch in zh_l for ch in unique_cjk):
                    _add(tier5, entry)
                    if len(merged) + len(tier5) >= clamped_limit:
                        break
        # 2b. Multi-word token bag match (e.g., "silver short" or "银 发")
        elif len(multi_terms) >= 2:
            for (
                haystack,
                _tag_l,
                _tag_sp_l,
                _zh_l,
                _py_l,
                _py_init_l,
                _aliases_joined,
                _aliases_set,
                entry,
            ) in self._rows:
                if entry["tag"] in seen_tags:
                    continue
                if all(term in haystack for term in multi_terms):
                    _add(tier5, entry)
                    if len(merged) + len(tier5) >= clamped_limit:
                        break
        # 2c. Pinyin / English subsequence fuzzy match (e.g., "slvrhr" or "shshf")
        elif is_ascii_alpha and len(q_compact) >= 3:
            for zh_l, py_l, py_init_l, tag_sp_l, _hay, entry in self._zh_rows:
                if entry["tag"] in seen_tags:
                    continue
                if (py_l and is_subsequence(q_compact, py_l)) or is_subsequence(
                    q_compact, tag_sp_l.replace(" ", "")
                ):
                    _add(tier5, entry)
                    if len(merged) + len(tier5) >= clamped_limit:
                        break

        return (merged + tier5)[:clamped_limit]
