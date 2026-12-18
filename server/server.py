"""Asterism Studio HTTP + WebSocket server."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import mimetypes
import os
import subprocess
import sys
import webbrowser
from pathlib import Path
from typing import Any

_SERVER_DIR = str(Path(__file__).resolve().parent)
if _SERVER_DIR not in sys.path:
    sys.path.insert(0, _SERVER_DIR)

import aiohttp
from aiohttp import web

from comfy_client import ComfyClient
from custom_tags import CUSTOM_TAGS_FILE, CustomTagsStore
from image_meta import parse_image_metadata_bytes
from config import (
    ARCHIVE_DIR,
    COMFY_BASE_URL,
    COMFY_INPUT_DIR,
    COMFY_MODELS_DIR,
    COMFY_OUTPUT_DIR,
    COMFY_TEMP_DIR,
    HISTORY_FILE,
    SIX_GOD_DIR,
    STUDIO_HOST,
    STUDIO_PORT,
    TAG_COMPLETE_DIR,
    WEB_DIR,
)
from history_store import HistoryStore, archive_image_bytes, build_image_url
from tags import TagIndex, load_sixgod_categories
from workflows import WorkflowValidationError, build_workflow

# Windows Python mimetypes can inherit wrong registry types for .js/.svg/.css
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("application/json", ".json")

LOGGER = logging.getLogger("asterism.server")

CATEGORIES_KEY = web.AppKey("categories_payload", dict)
TAG_INDEX_KEY = web.AppKey("tag_index", TagIndex)
HISTORY_STORE_KEY = web.AppKey("history_store", HistoryStore)
CUSTOM_TAGS_KEY = web.AppKey("custom_tags_store", CustomTagsStore)
COMFY_CLIENT_KEY = web.AppKey("comfy_client", ComfyClient)
WEB_DIR_KEY = web.AppKey("web_dir", Path)
ARCHIVE_DIR_KEY = web.AppKey("archive_dir", Path)


def json_error(message: str, status: int = 400, **extra: Any) -> web.Response:
    payload = {"error": message, **extra}
    return web.json_response(payload, status=status)


def create_app(
    *,
    web_dir: Path = WEB_DIR,
    sixgod_dir: Path = SIX_GOD_DIR,
    tag_dir: Path = TAG_COMPLETE_DIR,
    archive_dir: Path = ARCHIVE_DIR,
    history_file: Path = HISTORY_FILE,
    custom_tags_file: Path = CUSTOM_TAGS_FILE,
    models_dir: Path = COMFY_MODELS_DIR,
    output_dir: Path = COMFY_OUTPUT_DIR,
    temp_dir: Path = COMFY_TEMP_DIR,
    input_dir: Path = COMFY_INPUT_DIR,
    comfy_url: str = COMFY_BASE_URL,
    enable_bridge: bool = True,
    open_folder_fn: Any = None,
) -> web.Application:
    """Construct and configure the aiohttp application."""
    app = web.Application(client_max_size=32 * 1024 * 1024)

    categories_payload = load_sixgod_categories(sixgod_dir)
    tag_index = TagIndex(tag_dir)
    tag_index.register_sixgod_labels(categories_payload)
    history_store = HistoryStore(history_file)
    custom_tags_store = CustomTagsStore(custom_tags_file)
    comfy_client = ComfyClient(
        history=history_store,
        comfy_url=comfy_url,
        models_dir=models_dir,
        archive_dir=archive_dir,
        output_dir=output_dir,
        temp_dir=temp_dir,
        input_dir=input_dir,
    )

    app[CATEGORIES_KEY] = categories_payload
    app[TAG_INDEX_KEY] = tag_index
    app[HISTORY_STORE_KEY] = history_store
    app[CUSTOM_TAGS_KEY] = custom_tags_store
    app[COMFY_CLIENT_KEY] = comfy_client
    app[WEB_DIR_KEY] = web_dir
    app[ARCHIVE_DIR_KEY] = archive_dir

    async def on_startup(_: web.Application) -> None:
        if enable_bridge:
            await comfy_client.start()
        elif comfy_client.session is None:
            comfy_client.session = aiohttp.ClientSession(
                timeout=aiohttp.ClientTimeout(total=15)
            )

    async def on_cleanup(_: web.Application) -> None:
        await comfy_client.close()

    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)

    routes = web.RouteTableDef()

    @routes.get("/api/status")
    async def handle_status(_: web.Request) -> web.Response:
        payload = await comfy_client.get_status_payload()
        return web.json_response(payload)

    @routes.post("/api/comfy/start")
    async def handle_comfy_start(_: web.Request) -> web.Response:
        try:
            result = await comfy_client.start_comfy()
            return web.json_response(result)
        except FileNotFoundError as exc:
            return json_error(str(exc), status=500)
        except OSError as exc:
            return json_error(f"启动 ComfyUI 失败: {exc}", status=500)

    @routes.post("/api/comfy/stop")
    async def handle_comfy_stop(_: web.Request) -> web.Response:
        result = await comfy_client.stop_comfy()
        return web.json_response(result)

    @routes.get("/api/tags/categories")
    async def handle_tags_categories(_: web.Request) -> web.Response:
        return web.json_response(categories_payload)

    @routes.get("/api/tags/search")
    async def handle_tags_search(request: web.Request) -> web.Response:
        query = request.rel_url.query.get("q", "")
        raw_limit = request.rel_url.query.get("limit", "30")
        try:
            limit = int(raw_limit)
        except ValueError:
            return json_error("limit 参数必须是整数", status=400)
        results = tag_index.search(query, limit=limit)
        return web.json_response(
            {
                "query": query,
                "count": len(results),
                "results": results,
            }
        )

    @routes.post("/api/tags/lookup")
    async def handle_tags_lookup(request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except ValueError:
            return json_error("请求体必须是合法的 JSON", status=400)
        raw_tags = body.get("tags") if isinstance(body, dict) else None
        if not isinstance(raw_tags, list):
            return json_error("tags 参数必须是字符串数组", status=400)
        translations = tag_index.lookup_many([str(t) for t in raw_tags])
        return web.json_response({"translations": translations})

    @routes.get("/api/tags/custom")
    async def handle_get_custom_tags(_: web.Request) -> web.Response:
        data = await custom_tags_store.get_data()
        return web.json_response(data)

    @routes.put("/api/tags/custom")
    async def handle_put_custom_tags(request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except ValueError:
            return json_error("请求体必须是合法的 JSON", status=400)
        if not isinstance(body, dict) or not isinstance(body.get("categories"), list):
            return json_error("必须提供包含 categories 数组的 JSON 对象", status=400)
        saved = await custom_tags_store.save_data(body)
        return web.json_response(saved)

    @routes.post("/api/parse-image-meta")
    async def handle_parse_image_meta(request: web.Request) -> web.Response:
        raw_bytes = b""
        content_type = (request.content_type or "").lower()
        if content_type.startswith("multipart/"):
            reader = await request.multipart()
            field = await reader.next()
            while field is not None:
                if field.name in {"file", "image"} or field.filename:
                    raw_bytes = await field.read(decode=False)
                    break
                field = await reader.next()
        else:
            raw_bytes = await request.read()

        if not raw_bytes:
            return json_error("未收到有效的图片文件", status=400)
        try:
            result = parse_image_metadata_bytes(raw_bytes)
            return web.json_response(result)
        except ValueError as exc:
            return json_error(str(exc), status=400)
        except Exception as exc:
            return json_error(f"解析图片元数据失败: {exc}", status=400)

    @routes.post("/api/generate")
    async def handle_generate(request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except ValueError:
            return json_error("请求体必须是合法的 JSON", status=400)

        try:
            await comfy_client.refresh_available_models_if_empty()
            available_loras = comfy_client.list_available_lora_names()
            available_checkpoints = comfy_client.list_available_checkpoint_names()
            prompt_graph, resolved_params = build_workflow(
                body,
                available_loras=available_loras,
                available_checkpoints=available_checkpoints,
            )
        except WorkflowValidationError as exc:
            return json_error(str(exc), status=400)

        try:
            status_code, comfy_resp = await comfy_client.submit_prompt(prompt_graph)
        except (aiohttp.ClientError, asyncio.TimeoutError):
            return json_error("ComfyUI 未运行或连接超时，请先启动 ComfyUI", status=503)

        if status_code != 200 or "prompt_id" not in (comfy_resp or {}):
            node_errors = (comfy_resp or {}).get("node_errors") or {}
            node_msgs: list[str] = []
            if isinstance(node_errors, dict):
                for _nid, ninfo in node_errors.items():
                    if not isinstance(ninfo, dict):
                        continue
                    ctype = ninfo.get("class_type") or f"Node {_nid}"
                    for err_item in ninfo.get("errors") or []:
                        if isinstance(err_item, dict):
                            msg = err_item.get("message") or ""
                            det = err_item.get("details") or ""
                            node_msgs.append(f"{ctype}: {msg} {det}".strip())
            if node_msgs:
                err_detail = "；".join(node_msgs)
            else:
                raw_err = (comfy_resp or {}).get("error")
                if isinstance(raw_err, dict):
                    err_detail = raw_err.get("details") or raw_err.get("message") or str(raw_err)
                else:
                    err_detail = raw_err or (comfy_resp or {}).get("raw") or "ComfyUI 拒绝了工作流提交"
            return json_error(
                f"工作流提交失败: {err_detail}",
                status=400 if status_code == 400 else 502,
                node_errors=node_errors,
            )

        prompt_id = str(comfy_resp["prompt_id"])
        await history_store.add_submission(prompt_id, resolved_params)
        return web.json_response(
            {
                "prompt_id": prompt_id,
                "seed": resolved_params["seed"],
                "mode": resolved_params["mode"],
                "number": comfy_resp.get("number"),
                "params": resolved_params,
            }
        )

    @routes.post("/api/interrupt")
    async def handle_interrupt(request: web.Request) -> web.Response:
        prompt_id = None
        if request.can_read_body:
            try:
                body = await request.json()
                if isinstance(body, dict):
                    prompt_id = body.get("prompt_id")
            except ValueError:
                pass
        try:
            status_code, _ = await comfy_client.interrupt(prompt_id)
        except (aiohttp.ClientError, asyncio.TimeoutError):
            return json_error("ComfyUI 未运行，无法发送中断指令", status=503)
        if status_code >= 400:
            return json_error("中断当前任务失败", status=status_code)
        return web.json_response({"ok": True})

    @routes.get("/ws/progress")
    async def handle_ws_progress(request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=25.0)
        await ws.prepare(request)
        comfy_client.register_ws_client(ws)

        try:
            queue_res = await comfy_client._get_json("/queue", timeout=1.0)
            running = len((queue_res or {}).get("queue_running") or [])
            pending = len((queue_res or {}).get("queue_pending") or [])
            if ws.closed:
                return ws
            try:
                await ws.send_str(
                    json.dumps(
                        {
                            "type": "bridge_status",
                            "data": {
                                "comfy_online": comfy_client.comfy_ws_online,
                                "queue_running": running,
                                "queue_pending": pending,
                            },
                        },
                        ensure_ascii=False,
                    )
                )
            except (ConnectionResetError, aiohttp.ClientError):
                return ws

            async for msg in ws:
                if msg.type == aiohttp.WSMsgType.TEXT and msg.data == "ping":
                    await ws.send_str('{"type":"pong","data":{}}')
                elif msg.type == aiohttp.WSMsgType.ERROR:
                    break
        finally:
            comfy_client.unregister_ws_client(ws)
        return ws

    @routes.get("/api/history")
    async def handle_history(request: web.Request) -> web.Response:
        await comfy_client.reconcile_pending_history()
        raw_include_missing = request.rel_url.query.get("include_missing", "0").strip().lower()
        include_missing = raw_include_missing in {"1", "true", "yes"}
        if not include_missing:
            await history_store.prune_missing_images(comfy_client.image_exists)
        raw_limit = request.rel_url.query.get("limit", "50")
        mode = request.rel_url.query.get("mode")
        try:
            limit = int(raw_limit)
        except ValueError:
            return json_error("limit 参数必须是整数", status=400)
        items, total = await history_store.list_items(limit=limit, mode=mode)
        enriched_items = []
        for item in items:
            imgs = [
                {
                    **img,
                    "exists": comfy_client.image_exists(
                        str(img.get("filename") or ""),
                        str(img.get("subfolder") or ""),
                        str(img.get("type") or "output"),
                    ),
                }
                for img in item.get("images") or []
            ]
            enriched_items.append({**item, "images": imgs})
        return web.json_response({"total": total, "items": enriched_items})

    @routes.delete("/api/history/{prompt_id}")
    async def handle_delete_history(request: web.Request) -> web.Response:
        prompt_id = (request.match_info.get("prompt_id") or "").strip()
        if not prompt_id:
            return json_error("缺少 prompt_id 参数", status=400)

        query = request.rel_url.query
        filename = query.get("filename", "").strip()
        subfolder_present = "subfolder" in query
        subfolder = query.get("subfolder", "").strip() if subfolder_present else None
        raw_delete_file = query.get("delete_file", "1").strip().lower()
        delete_file = raw_delete_file not in {"0", "false", "no"}

        if not comfy_client.validate_image_query(subfolder or "", filename):
            return json_error("非法的图片路径参数", status=400)

        res = await history_store.delete_entry(
            prompt_id=prompt_id,
            filename=filename,
            subfolder=subfolder,
        )
        if res is None:
            return json_error("未找到对应的历史记录", status=404)
        if not res["found"]:
            return json_error("未找到对应的历史图片", status=404)

        removed_images = res["removed_images"]
        deleted_images = [
            str(img.get("filename")) for img in removed_images if img.get("filename")
        ]
        deleted_files = (
            comfy_client.delete_output_files(removed_images) if delete_file else []
        )

        return web.json_response(
            {
                "ok": True,
                "prompt_id": prompt_id,
                "deleted_images": deleted_images,
                "deleted_files": deleted_files,
                "item_removed": res["item_removed"],
            }
        )

    @routes.post("/api/history/batch-delete")
    async def handle_batch_delete_history(request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except ValueError:
            return json_error("请求体必须是合法的 JSON", status=400)
        raw_items = body.get("items") if isinstance(body, dict) else None
        if not isinstance(raw_items, list) or not raw_items:
            return json_error("items 参数必须是非空数组", status=400)
        delete_file = bool(body.get("delete_file", True))

        cleaned: list[dict[str, Any]] = []
        for entry in raw_items:
            if not isinstance(entry, dict):
                continue
            pid = str(entry.get("prompt_id") or "").strip()
            fname = str(entry.get("filename") or "").strip()
            sub = entry.get("subfolder")
            sub_str = str(sub).strip() if sub is not None else None
            if not pid:
                continue
            if not comfy_client.validate_image_query(sub_str or "", fname):
                return json_error("非法的图片路径参数", status=400)
            cleaned.append({"prompt_id": pid, "filename": fname, "subfolder": sub_str})

        if not cleaned:
            return json_error("未提供有效的删除目标", status=400)

        res = await history_store.delete_batch(cleaned)
        removed_images = res["removed_images"]
        deleted_files = (
            comfy_client.delete_output_files(removed_images) if delete_file else []
        )
        return web.json_response(
            {
                "ok": True,
                "removed_count": res["removed_count"],
                "deleted_images": [
                    str(img.get("filename")) for img in removed_images if img.get("filename")
                ],
                "deleted_files": deleted_files,
            }
        )

    @routes.post("/api/open-output")
    async def handle_open_output(_: web.Request) -> web.Response:
        target_dir = output_dir.resolve()
        target_dir.mkdir(parents=True, exist_ok=True)
        try:
            if open_folder_fn is not None:
                open_folder_fn(target_dir)
            elif hasattr(os, "startfile"):
                os.startfile(str(target_dir))  # type: ignore[attr-defined]
            elif sys.platform == "darwin":
                subprocess.Popen(["open", str(target_dir)])
            else:
                subprocess.Popen(["xdg-open", str(target_dir)])
        except OSError as exc:
            return json_error(f"打开输出目录失败: {exc}", status=500)
        return web.json_response({"ok": True, "path": str(target_dir)})

    @routes.get("/api/image")
    async def handle_image(request: web.Request) -> web.Response:
        filename = request.rel_url.query.get("filename", "").strip()
        subfolder = request.rel_url.query.get("subfolder", "").strip()
        img_type = request.rel_url.query.get("type", "output").strip()
        download = request.rel_url.query.get("download", "0").strip() in {"1", "true", "yes"}

        if not filename:
            return json_error("缺少 filename 参数", status=400)

        fetched = await comfy_client.fetch_image(
            filename=filename, subfolder=subfolder, img_type=img_type
        )
        if fetched is None:
            return json_error("图片不存在", status=404)

        img_bytes, content_type = fetched
        safe_name = Path(filename).name.replace('"', "")
        disp_type = "attachment" if download else "inline"
        headers = {
            "Content-Disposition": f'{disp_type}; filename="{safe_name}"',
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
        }
        return web.Response(body=img_bytes, content_type=content_type, headers=headers)

    @routes.post("/api/archive")
    async def handle_archive(request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except ValueError:
            return json_error("请求体必须是合法的 JSON", status=400)
        if not isinstance(body, dict):
            return json_error("请求体必须是 JSON 对象", status=400)

        filename = str(body.get("filename") or "").strip()
        subfolder = str(body.get("subfolder") or "").strip()
        img_type = str(body.get("type") or "output").strip()
        flip_h = bool(body.get("flip_h", False))
        custom_name = str(body.get("custom_name") or "").strip()
        prompt_id = body.get("prompt_id")

        if not filename:
            return json_error("缺少 filename 参数", status=400)

        fetched = await comfy_client.fetch_image(
            filename=filename, subfolder=subfolder, img_type=img_type
        )
        if fetched is None:
            return json_error("未找到要归档的图片文件", status=404)

        raw_bytes, _ = fetched
        try:
            dest_path = archive_image_bytes(
                raw_bytes=raw_bytes,
                source_filename=filename,
                flip_h=flip_h,
                custom_name=custom_name,
                archive_dir=archive_dir,
            )
        except Exception as exc:
            return json_error(f"归档图片失败: {exc}", status=500)

        archive_record = {
            "filename": dest_path.name,
            "path": str(dest_path),
            "flip_h": flip_h,
            "url": build_image_url(dest_path.name, "", "archive"),
        }
        await history_store.mark_archived(prompt_id, filename, archive_record)
        return web.json_response(
            {
                "ok": True,
                "filename": dest_path.name,
                "saved_path": str(dest_path),
                "url": archive_record["url"],
                "flip_h": flip_h,
            }
        )

    @routes.get("/")
    async def handle_index(_: web.Request) -> web.StreamResponse:
        index_path = web_dir / "index.html"
        if not index_path.is_file():
            return web.Response(
                text="Asterism Studio frontend (web/index.html) is not ready yet.",
                status=404,
                content_type="text/plain",
            )
        return web.FileResponse(
            index_path,
            headers={"Cache-Control": "no-cache", "Content-Type": "text/html; charset=utf-8"},
        )

    @routes.get("/{rel_path:.*}")
    async def handle_static(request: web.Request) -> web.StreamResponse:
        rel_path = request.match_info.get("rel_path", "").lstrip("/")
        if rel_path.startswith("api/") or rel_path.startswith("ws/"):
            return json_error("API endpoint not found", status=404)
        try:
            web_root = web_dir.resolve()
            target = (web_root / rel_path).resolve()
            target.relative_to(web_root)
        except (OSError, ValueError):
            return web.Response(status=403, text="Forbidden")

        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            return web.Response(status=404, text="Not Found")

        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        return web.FileResponse(
            target,
            headers={
                "Content-Type": ctype,
                "Cache-Control": "no-cache",
            },
        )

    app.add_routes(routes)
    return app


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Asterism Studio Backend Server")
    parser.add_argument("--host", default=STUDIO_HOST)
    parser.add_argument("--port", type=int, default=STUDIO_PORT)
    parser.add_argument("--comfy-url", default=COMFY_BASE_URL)
    parser.add_argument(
        "--open",
        action="store_true",
        help="Open the Studio URL in the default browser after startup",
    )
    return parser.parse_args(argv)


async def serve(
    host: str,
    port: int,
    comfy_url: str,
    open_browser: bool = False,
) -> None:
    app = create_app(comfy_url=comfy_url)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        site = web.TCPSite(runner, host, port)
        await site.start()
        browser_host = "127.0.0.1" if host in {"0.0.0.0", "::", ""} else host
        url = f"http://{browser_host}:{port}"
        LOGGER.info(
            "Asterism Studio listening on %s (loaded %d tags, %d SixGod categories)",
            url,
            app[TAG_INDEX_KEY].size,
            app[CATEGORIES_KEY]["total_categories"],
        )
        if open_browser:
            asyncio.get_running_loop().call_later(0.25, webbrowser.open, url)
        stop_event = asyncio.Event()
        await stop_event.wait()
    finally:
        await runner.cleanup()


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    args = parse_args()
    try:
        asyncio.run(
            serve(
                host=args.host,
                port=args.port,
                comfy_url=args.comfy_url,
                open_browser=args.open,
            )
        )
    except KeyboardInterrupt:
        pass
    except OSError as exc:
        LOGGER.error("Failed to bind http://%s:%s (%s)", args.host, args.port, exc)
        sys.exit(1)


if __name__ == "__main__":
    main()
