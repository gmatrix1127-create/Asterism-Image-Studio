"""Comprehensive non-GPU unit and integration self-tests for Asterism Studio backend."""

from __future__ import annotations

import asyncio
import json
import struct
import sys
import tempfile
import time
import unittest
from io import BytesIO
from pathlib import Path

from aiohttp import WSMsgType, web
from aiohttp.test_utils import TestClient, TestServer
from PIL import Image
from PIL.PngImagePlugin import PngInfo

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from config import SIX_GOD_DIR, TAG_COMPLETE_DIR, classify_lora
from server import COMFY_CLIENT_KEY, HISTORY_STORE_KEY, create_app, parse_args
from tags import TagIndex, load_sixgod_categories
from workflows import MAX_JS_SAFE_SEED, WorkflowValidationError, build_workflow


def _make_asymmetric_png_bytes() -> bytes:
    """Create a 4x2 PNG whose left half is red and right half is blue (for flip_h verification)."""
    img = Image.new("RGB", (4, 2), (0, 0, 255))
    for y in range(2):
        for x in range(2):
            img.putpixel((x, y), (255, 0, 0))
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class WorkflowBuilderTests(unittest.TestCase):
    def test_krea2_graph_and_triggers(self) -> None:
        raw = {
            "mode": "krea2",
            "positive": "silver hair girl on balcony",
            "negative": "should_be_ignored",
            "width": 1600,
            "height": 900,
            "steps": 10,
            "cfg": 1.0,
            "sampler": "er_sde",
            "scheduler": "simple",
            "seed": -1,
            "batch_size": 1,
            "loras": [
                {"name": "kieed_v1_epoch20.safetensors", "strength": 0.62, "trigger": "kieed style", "active": True},
                {"name": "kazutake-hazano_k2_v1.safetensors", "strength": 0.20, "trigger": "4x0style", "active": True},
                {"name": "krea2-masterpieces-v51.safetensors", "strength": 0.40, "trigger": "masterpiece, very aesthetic", "active": True},
                {"name": "NIJISIS_krea2_V_2.safetensors", "strength": 0.75, "active": False},
            ],
        }
        graph, params = build_workflow(raw)
        self.assertEqual(params["mode"], "krea2")
        self.assertEqual(params["negative"], "")
        self.assertTrue(1 <= params["seed"] <= MAX_JS_SAFE_SEED)
        self.assertEqual(len(params["loras"]), 3)
        self.assertEqual(params["positive"], "silver hair girl on balcony")
        self.assertTrue(
            params["resolved_positive"].startswith(
                "kieed style, 4x0style, masterpiece, very aesthetic, silver hair girl on balcony"
            )
        )

        # Verify native node types and links
        self.assertEqual(graph["1"]["class_type"], "UNETLoader")
        self.assertEqual(graph["1"]["inputs"]["unet_name"], "krea2_turbo_fp8_scaled.safetensors")
        self.assertEqual(graph["2"]["class_type"], "CLIPLoader")
        self.assertEqual(graph["2"]["inputs"]["type"], "krea2")
        self.assertEqual(graph["3"]["class_type"], "VAELoader")
        self.assertEqual(graph["101"]["class_type"], "LoraLoaderModelOnly")
        self.assertEqual(graph["101"]["inputs"]["model"], ["1", 0])
        self.assertEqual(graph["102"]["inputs"]["model"], ["101", 0])
        self.assertEqual(graph["103"]["inputs"]["model"], ["102", 0])
        self.assertNotIn("104", graph)
        self.assertEqual(graph["20"]["class_type"], "CLIPTextEncode")
        self.assertEqual(graph["21"]["class_type"], "ConditioningZeroOut")
        self.assertEqual(graph["21"]["inputs"]["conditioning"], ["20", 0])
        self.assertEqual(graph["22"]["class_type"], "EmptyLatentImage")
        self.assertEqual(graph["22"]["inputs"]["width"], 1600)
        self.assertEqual(graph["22"]["inputs"]["height"], 900)
        self.assertEqual(graph["23"]["class_type"], "KSampler")
        self.assertEqual(graph["23"]["inputs"]["model"], ["103", 0])
        self.assertEqual(graph["23"]["inputs"]["negative"], ["21", 0])
        self.assertEqual(graph["24"]["class_type"], "VAEDecode")
        self.assertEqual(graph["25"]["class_type"], "SaveImage")
        self.assertEqual(graph["25"]["inputs"]["filename_prefix"], "Novel_Studio_Krea2")

    def test_wai_graph_and_clip_skip(self) -> None:
        raw = {
            "mode": "wai",
            "positive": "1girl, solo, silver hair",
            "negative": "worst quality, lowres",
            "width": 1216,
            "height": 832,
            "steps": 28,
            "cfg": 5.5,
            "sampler": "euler_ancestral",
            "scheduler": "normal",
            "seed": 2026121501,
            "batch_size": 2,
            "checkpoint": "waiIllustriousSDXL_v160.safetensors",
            "loras": [
                {"name": "some_sdxl_style.safetensors", "strength": 0.8, "trigger": "style_tag"}
            ],
        }
        graph, params = build_workflow(raw)
        self.assertEqual(params["seed"], 2026121501)
        self.assertEqual(params["resolved_positive"], "style_tag, 1girl, solo, silver hair")
        self.assertEqual(graph["1"]["class_type"], "CheckpointLoaderSimple")
        self.assertEqual(graph["2"]["class_type"], "CLIPSetLastLayer")
        self.assertEqual(graph["2"]["inputs"]["stop_at_clip_layer"], -2)
        self.assertEqual(graph["101"]["class_type"], "LoraLoader")
        self.assertEqual(graph["101"]["inputs"]["model"], ["1", 0])
        self.assertEqual(graph["101"]["inputs"]["clip"], ["2", 0])
        self.assertEqual(graph["20"]["inputs"]["clip"], ["101", 1])
        self.assertEqual(graph["21"]["class_type"], "CLIPTextEncode")
        self.assertEqual(graph["21"]["inputs"]["text"], "worst quality, lowres")
        self.assertEqual(graph["21"]["inputs"]["clip"], ["101", 1])
        self.assertEqual(graph["22"]["inputs"]["batch_size"], 2)
        self.assertEqual(graph["23"]["inputs"]["model"], ["101", 0])
        self.assertEqual(graph["24"]["inputs"]["vae"], ["1", 2])
        self.assertEqual(graph["25"]["inputs"]["filename_prefix"], "Novel_Studio_WAI")

        # Stale/missing checkpoint & missing LoRA auto-fallback cleanly
        fb_graph, fb_params = build_workflow(
            {
                "mode": "wai",
                "positive": "1girl",
                "checkpoint": "waiIllustriousSDXL_v170.safetensors",
                "loras": [{"name": "nonexistent_lora.safetensors", "strength": 0.8}],
            },
            available_loras=["some_sdxl_style.safetensors"],
            available_checkpoints=["waiIllustriousSDXL_v160.safetensors"],
        )
        self.assertEqual(fb_params["checkpoint"], "waiIllustriousSDXL_v160.safetensors")
        self.assertEqual(fb_graph["1"]["inputs"]["ckpt_name"], "waiIllustriousSDXL_v160.safetensors")
        self.assertEqual(fb_params["loras"], [])

    def test_validation_rejects_bad_inputs(self) -> None:
        with self.assertRaises(WorkflowValidationError):
            build_workflow({"mode": "invalid", "positive": "1girl"})
        with self.assertRaises(WorkflowValidationError):
            build_workflow({"mode": "krea2", "positive": ""})
        with self.assertRaises(WorkflowValidationError):
            build_workflow({"mode": "krea2", "positive": "ok", "width": 32})
        with self.assertRaises(WorkflowValidationError):
            build_workflow({"mode": "krea2", "positive": "ok", "steps": 0})

    def test_lora_arch_classification(self) -> None:
        self.assertEqual(classify_lora("kieed_v1_epoch20.safetensors")["arch"], "krea2")
        self.assertEqual(classify_lora("anima-turbo-lora-v0.2.safetensors")["arch"], "other")
        self.assertEqual(classify_lora("some_illustrious_xl.safetensors")["arch"], "sdxl_illustrious")


class TagLibraryTests(unittest.TestCase):
    def test_sixgod_categories(self) -> None:
        payload = load_sixgod_categories(SIX_GOD_DIR)
        self.assertEqual(payload["total_categories"], 13)
        self.assertEqual(payload["total_items"], 2213)
        self.assertEqual(payload["categories"][0]["id"], "01起手式")
        for cat in payload["categories"]:
            self.assertGreater(cat["item_count"], 0)
            for sub in cat["subcategories"]:
                for item in sub["items"]:
                    self.assertIsInstance(item["label"], str)
                    self.assertIsInstance(item["tag"], str)
                    self.assertNotIn("\xa0", item["tag"])

    def test_tag_search_ranking_and_speed(self) -> None:
        idx = TagIndex(TAG_COMPLETE_DIR)
        self.assertGreater(idx.size, 140000)

        t0 = time.perf_counter()
        zh_hits = idx.search("银发", limit=15)
        elapsed_ms = (time.perf_counter() - t0) * 1000
        self.assertLess(elapsed_ms, 200.0)
        self.assertGreater(len(zh_hits), 0)
        self.assertEqual(zh_hits[0]["tag"], "silver_hair")

        en_hits = idx.search("flat chest", limit=15)
        self.assertGreater(len(en_hits), 0)
        self.assertEqual(en_hits[0]["tag"], "flat_chest")

        alias_hits = idx.search("sole_female", limit=10)
        self.assertEqual(alias_hits[0]["tag"], "1girl")

        # Pinyin full & initials search
        py_hits = idx.search("yinfa", limit=10)
        self.assertTrue(any(h["tag"] == "silver_hair" for h in py_hits))
        py_init_hits = idx.search("ssf", limit=20)
        self.assertTrue(any("水手服" in (h.get("zh") or "") for h in py_init_hits))

        # Fuzzy order-independent CJK char-bag search (e.g., "裙手水" -> matches 水手服/裙)
        fuzzy_hits = idx.search("发银", limit=15)
        self.assertTrue(any(h["tag"] == "silver_hair" for h in fuzzy_hits))


class ServerIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)

        self.web_dir = root / "web"
        (self.web_dir / "js").mkdir(parents=True)
        (self.web_dir / "styles").mkdir(parents=True)
        (self.web_dir / "assets").mkdir(parents=True)
        (self.web_dir / "index.html").write_text("<html><body>Asterism Studio</body></html>", encoding="utf-8")
        (self.web_dir / "js" / "app.js").write_text("export const ok = true;\n", encoding="utf-8")
        (self.web_dir / "styles" / "tokens.css").write_text(":root { --x: 1; }\n", encoding="utf-8")
        (self.web_dir / "assets" / "logo.svg").write_text("<svg></svg>", encoding="utf-8")

        self.models_dir = root / "models"
        (self.models_dir / "checkpoints").mkdir(parents=True)
        (self.models_dir / "loras").mkdir(parents=True)
        (self.models_dir / "checkpoints" / "waiIllustriousSDXL_v160.safetensors").write_bytes(b"")
        (self.models_dir / "loras" / "kieed_v1_epoch20.safetensors").write_bytes(b"")
        (self.models_dir / "loras" / "test_illustrious_xl.safetensors").write_bytes(b"")

        self.output_dir = root / "output"
        self.output_dir.mkdir()
        self.png_bytes = _make_asymmetric_png_bytes()
        (self.output_dir / "Novel_Studio_Krea2_00001_.png").write_bytes(self.png_bytes)

        self.archive_dir = root / "archive"
        self.history_file = root / "history.json"
        self.custom_tags_file = root / "custom_tags.json"

        # Mock ComfyUI HTTP + WebSocket server
        self.mock_submitted_prompts: list[dict] = []
        self.mock_interrupted = False
        self.mock_ws_clients: list[web.WebSocketResponse] = []

        mock_app = web.Application()
        mock_routes = web.RouteTableDef()

        @mock_routes.get("/system_stats")
        async def mock_stats(_: web.Request) -> web.Response:
            return web.json_response(
                {
                    "system": {
                        "os": "win32",
                        "ram_total": 64 * 1024**3,
                        "ram_free": 32 * 1024**3,
                        "comfyui_version": "0.46.0",
                    },
                    "devices": [
                        {
                            "name": "cuda:0 NVIDIA GeForce RTX 4060 Laptop GPU : cudaMallocAsync",
                            "vram_total": 8 * 1024**3,
                            "vram_free": 6 * 1024**3,
                        }
                    ],
                }
            )

        @mock_routes.get("/queue")
        async def mock_queue(_: web.Request) -> web.Response:
            return web.json_response({"queue_running": [], "queue_pending": []})

        @mock_routes.post("/prompt")
        async def mock_prompt(request: web.Request) -> web.Response:
            data = await request.json()
            self.mock_submitted_prompts.append(data)
            return web.json_response(
                {"prompt_id": "mock-prompt-001", "number": 1, "node_errors": {}}
            )

        @mock_routes.post("/interrupt")
        async def mock_interrupt(_: web.Request) -> web.Response:
            self.mock_interrupted = True
            return web.Response(status=200)

        @mock_routes.get("/view")
        async def mock_view(request: web.Request) -> web.Response:
            fname = request.rel_url.query.get("filename", "")
            p = self.output_dir / fname
            if p.is_file():
                return web.Response(body=p.read_bytes(), content_type="image/png")
            return web.Response(status=404)

        @mock_routes.get("/ws")
        async def mock_ws(request: web.Request) -> web.WebSocketResponse:
            ws = web.WebSocketResponse()
            await ws.prepare(request)
            self.mock_ws_clients.append(ws)
            async for _ in ws:
                pass
            return ws

        mock_app.add_routes(mock_routes)
        self.mock_server = TestServer(mock_app)
        await self.mock_server.start_server()
        mock_url = str(self.mock_server.make_url("")).rstrip("/")

        self.opened_folders: list[Path] = []
        self.studio_app = create_app(
            web_dir=self.web_dir,
            sixgod_dir=SIX_GOD_DIR,
            tag_dir=TAG_COMPLETE_DIR,
            archive_dir=self.archive_dir,
            history_file=self.history_file,
            custom_tags_file=self.custom_tags_file,
            models_dir=self.models_dir,
            output_dir=self.output_dir,
            comfy_url=mock_url,
            enable_bridge=True,
            open_folder_fn=self.opened_folders.append,
        )
        self.client = TestClient(TestServer(self.studio_app))
        await self.client.start_server()

    async def asyncTearDown(self) -> None:
        await self.client.close()
        await self.mock_server.close()
        self.tmp.cleanup()

    async def test_static_and_non_gpu_endpoints(self) -> None:
        # Static root + MIME types + traversal guard
        r_index = await self.client.get("/")
        self.assertEqual(r_index.status, 200)
        self.assertIn("Asterism Studio", await r_index.text())

        r_js = await self.client.get("/js/app.js")
        self.assertEqual(r_js.status, 200)
        self.assertIn("javascript", r_js.headers["Content-Type"])

        r_css = await self.client.get("/styles/tokens.css")
        self.assertEqual(r_css.status, 200)
        self.assertIn("text/css", r_css.headers["Content-Type"])

        r_svg = await self.client.get("/assets/logo.svg")
        self.assertEqual(r_svg.status, 200)
        self.assertIn("svg", r_svg.headers["Content-Type"])

        r_trav = await self.client.get("/../server.py")
        self.assertIn(r_trav.status, (403, 404))

        # Status endpoint
        r_status = await self.client.get("/api/status")
        self.assertEqual(r_status.status, 200)
        st = await r_status.json()
        self.assertTrue(st["comfy_online"])
        self.assertEqual(st["system"]["vram_total_mb"], 8192)
        self.assertEqual(len(st["models"]["loras_by_arch"]["krea2"]), 1)
        self.assertEqual(len(st["models"]["loras_by_arch"]["sdxl_illustrious"]), 1)

        # Tag categories + search
        r_cats = await self.client.get("/api/tags/categories")
        self.assertEqual(r_cats.status, 200)
        cats = await r_cats.json()
        self.assertEqual(cats["total_categories"], 13)
        self.assertEqual(cats["total_items"], 2213)

        r_search = await self.client.get("/api/tags/search?q=银发&limit=5")
        self.assertEqual(r_search.status, 200)
        search_data = await r_search.json()
        self.assertEqual(search_data["results"][0]["tag"], "silver_hair")

        r_lookup = await self.client.post(
            "/api/tags/lookup",
            json={"tags": ["silver hair", "flat_chest", "unknown_xyz_tag_999"]},
        )
        self.assertEqual(r_lookup.status, 200)
        lookup_data = await r_lookup.json()
        self.assertIn("silver hair", lookup_data["translations"])
        self.assertIn("flat chest", lookup_data["translations"])
        self.assertNotIn("unknown xyz tag 999", lookup_data["translations"])

        # Custom tags GET & PUT persistence
        r_cget = await self.client.get("/api/tags/custom")
        self.assertEqual(r_cget.status, 200)
        cget = await r_cget.json()
        self.assertGreaterEqual(len(cget["categories"]), 1)

        r_cput = await self.client.put(
            "/api/tags/custom",
            json={
                "categories": [
                    {
                        "id": "cat_oc",
                        "name": "人物常用",
                        "items": [
                            {"id": "t1", "tag": "silver hair", "label": "银发", "weight": 1.1}
                        ],
                    }
                ]
            },
        )
        self.assertEqual(r_cput.status, 200)
        cput = await r_cput.json()
        self.assertEqual(cput["categories"][0]["items"][0]["py"], "yinfa")

        # Parse ComfyUI PNG metadata endpoint
        comfy_graph, _ = build_workflow(
            {
                "mode": "wai",
                "positive": "1girl, silver hair, blue eyes",
                "negative": "lowres, worst quality",
                "width": 1216,
                "height": 832,
                "steps": 28,
                "cfg": 5.5,
                "seed": 123456789,
                "checkpoint": "waiIllustriousSDXL_v160.safetensors",
            }
        )
        meta_png = Image.new("RGB", (1216, 832), (10, 20, 30))
        pnginfo = PngInfo()
        pnginfo.add_text("prompt", json.dumps(comfy_graph))
        mbuf = BytesIO()
        meta_png.save(mbuf, format="PNG", pnginfo=pnginfo)
        r_meta = await self.client.post(
            "/api/parse-image-meta",
            data=mbuf.getvalue(),
            headers={"Content-Type": "image/png"},
        )
        self.assertEqual(r_meta.status, 200)
        mdata = await r_meta.json()
        self.assertTrue(mdata["ok"])
        self.assertEqual(mdata["params"]["mode"], "wai")
        self.assertEqual(mdata["params"]["positive"], "1girl, silver hair, blue eyes")
        self.assertEqual(mdata["params"]["seed"], 123456789)

        # Generate + WS progress + Interrupt + History + Image + Archive(flip_h)
        ws = await self.client.ws_connect("/ws/progress")
        first_msg = await ws.receive_json()
        self.assertEqual(first_msg["type"], "bridge_status")

        r_gen = await self.client.post(
            "/api/generate",
            json={
                "mode": "krea2",
                "positive": "night balcony rain",
                "seed": -1,
                "loras": [{"name": "kieed_v1_epoch20.safetensors", "strength": 0.62}],
            },
        )
        self.assertEqual(r_gen.status, 200)
        gen_data = await r_gen.json()
        self.assertEqual(gen_data["prompt_id"], "mock-prompt-001")
        self.assertEqual(len(self.mock_submitted_prompts), 1)
        self.assertEqual(self.mock_submitted_prompts[0]["prompt"]["25"]["class_type"], "SaveImage")

        # Wait briefly until mock ComfyUI WS connection exists, then push progress + binary preview + executed
        for _ in range(20):
            if self.mock_ws_clients:
                break
            await asyncio.sleep(0.05)
        self.assertTrue(self.mock_ws_clients)
        mws = self.mock_ws_clients[-1]

        await mws.send_json({"type": "execution_start", "data": {"prompt_id": "mock-prompt-001"}})
        await mws.send_json({"type": "progress", "data": {"value": 3, "max": 10, "prompt_id": "mock-prompt-001"}})
        await mws.send_bytes(struct.pack(">II", 1, 2) + self.png_bytes)
        await mws.send_json(
            {
                "type": "executed",
                "data": {
                    "prompt_id": "mock-prompt-001",
                    "node": "25",
                    "output": {
                        "images": [
                            {
                                "filename": "Novel_Studio_Krea2_00001_.png",
                                "subfolder": "",
                                "type": "output",
                            }
                        ]
                    },
                },
            }
        )

        received_types: dict[str, dict] = {}
        for _ in range(8):
            msg = await asyncio.wait_for(ws.receive(), timeout=2.0)
            if msg.type == WSMsgType.TEXT:
                parsed = json.loads(msg.data)
                received_types[parsed["type"]] = parsed["data"]
                if "executed" in received_types:
                    break

        self.assertIn("progress", received_types)
        self.assertEqual(received_types["progress"]["percent"], 30.0)
        self.assertIn("preview", received_types)
        self.assertTrue(received_types["preview"]["data_url"].startswith("data:image/png;base64,"))
        self.assertIn("executed", received_types)
        self.assertEqual(
            received_types["executed"]["images"][0]["filename"],
            "Novel_Studio_Krea2_00001_.png",
        )
        await ws.close()

        # Interrupt
        r_int = await self.client.post("/api/interrupt")
        self.assertEqual(r_int.status, 200)
        self.assertTrue(self.mock_interrupted)

        # History before archive (file exists on disk -> exists=True)
        r_hist = await self.client.get("/api/history")
        self.assertEqual(r_hist.status, 200)
        hist = await r_hist.json()
        self.assertEqual(hist["total"], 1)
        self.assertEqual(hist["items"][0]["status"], "completed")
        self.assertTrue(hist["items"][0]["images"][0]["exists"])
        self.assertFalse(hist["items"][0]["archived"])

        # Image endpoint + traversal guard
        r_img = await self.client.get("/api/image?filename=Novel_Studio_Krea2_00001_.png&type=output")
        self.assertEqual(r_img.status, 200)
        self.assertEqual(await r_img.read(), self.png_bytes)

        r_bad_img = await self.client.get("/api/image?filename=../secret.png&type=output")
        self.assertEqual(r_bad_img.status, 404)

        # Archive with horizontal flip
        r_arch = await self.client.post(
            "/api/archive",
            json={
                "filename": "Novel_Studio_Krea2_00001_.png",
                "type": "output",
                "flip_h": True,
                "prompt_id": "mock-prompt-001",
            },
        )
        self.assertEqual(r_arch.status, 200)
        arch = await r_arch.json()
        self.assertTrue(arch["ok"])
        self.assertTrue(arch["flip_h"])
        saved_file = Path(arch["saved_path"])
        self.assertTrue(saved_file.is_file())
        with Image.open(saved_file) as flipped:
            # Originally left (0,0) was red and right (3,0) was blue; after flip_h, (0,0) must be blue!
            self.assertEqual(flipped.getpixel((0, 0)), (0, 0, 255))
            self.assertEqual(flipped.getpixel((3, 0)), (255, 0, 0))

        # Serving archived image + history archived flag updated
        r_arch_img = await self.client.get(arch["url"])
        self.assertEqual(r_arch_img.status, 200)

        r_hist2 = await self.client.get("/api/history")
        hist2 = await r_hist2.json()
        self.assertTrue(hist2["items"][0]["archived"])

    async def test_delete_history_single_full_and_safety(self) -> None:
        history_store = self.studio_app[HISTORY_STORE_KEY]
        comfy_client = self.studio_app[COMFY_CLIENT_KEY]

        # Prepare multi-image item, single-image item, and an archive file that must NEVER be deleted
        (self.output_dir / "batch_a.png").write_bytes(self.png_bytes)
        (self.output_dir / "batch_b.png").write_bytes(self.png_bytes)
        (self.output_dir / "single_c.png").write_bytes(self.png_bytes)
        self.archive_dir.mkdir(parents=True, exist_ok=True)
        protected_archive = self.archive_dir / "protected.png"
        protected_archive.write_bytes(self.png_bytes)

        await history_store.add_submission("pid-multi", {"mode": "krea2", "positive": "test"})
        await history_store.mark_completed(
            "pid-multi",
            [
                {"filename": "batch_a.png", "subfolder": "", "type": "output"},
                {"filename": "batch_b.png", "subfolder": "", "type": "output"},
            ],
        )
        await history_store.add_submission("pid-single", {"mode": "wai", "positive": "test2"})
        await history_store.mark_completed(
            "pid-single",
            [{"filename": "single_c.png", "subfolder": "", "type": "output"}],
        )
        await history_store.add_submission("pid-nofile", {"mode": "krea2", "positive": "test3"})
        await history_store.mark_completed(
            "pid-nofile",
            [{"filename": "already_gone.png", "subfolder": "", "type": "output"}],
        )

        # 0. History auto-prunes externally deleted files so no ghost placeholders remain
        r_hist_chk = await self.client.get("/api/history")
        hist_chk = await r_hist_chk.json()
        by_pid = {it["prompt_id"]: it for it in hist_chk["items"]}
        self.assertTrue(by_pid["pid-single"]["images"][0]["exists"])
        self.assertNotIn("pid-nofile", by_pid)

        # Re-add a missing-file record to verify DELETE still gracefully ignores absent disk files
        await history_store.add_submission("pid-nofile", {"mode": "krea2", "positive": "test3"})
        await history_store.mark_completed(
            "pid-nofile",
            [{"filename": "already_gone.png", "subfolder": "", "type": "output"}],
        )

        # 1. Missing prompt_id -> 404
        r_missing = await self.client.delete("/api/history/does-not-exist")
        self.assertEqual(r_missing.status, 404)

        # 2. Traversal attempt blocked -> 400 and protected archive remains intact
        r_trav = await self.client.delete("/api/history/pid-multi?filename=../archive/protected.png")
        self.assertEqual(r_trav.status, 400)
        self.assertTrue(protected_archive.is_file())

        # 3. Missing filename in existing item -> 404
        r_bad_fn = await self.client.delete("/api/history/pid-multi?filename=nope.png")
        self.assertEqual(r_bad_fn.status, 404)

        # 4. Delete single image from multi-image item -> item_removed=False, batch_a deleted, batch_b kept
        r_del_a = await self.client.delete("/api/history/pid-multi?filename=batch_a.png")
        self.assertEqual(r_del_a.status, 200)
        d_a = await r_del_a.json()
        self.assertTrue(d_a["ok"])
        self.assertFalse(d_a["item_removed"])
        self.assertEqual(d_a["deleted_images"], ["batch_a.png"])
        self.assertEqual(len(d_a["deleted_files"]), 1)
        self.assertFalse((self.output_dir / "batch_a.png").exists())
        self.assertTrue((self.output_dir / "batch_b.png").is_file())

        # 5. Delete remaining image from multi-image item with delete_file=0 -> item_removed=True, file kept
        r_del_b = await self.client.delete("/api/history/pid-multi?filename=batch_b.png&delete_file=0")
        self.assertEqual(r_del_b.status, 200)
        d_b = await r_del_b.json()
        self.assertTrue(d_b["item_removed"])
        self.assertEqual(d_b["deleted_images"], ["batch_b.png"])
        self.assertEqual(d_b["deleted_files"], [])
        self.assertTrue((self.output_dir / "batch_b.png").is_file())

        # 6. Delete whole item without filename -> deletes single_c.png and history record
        r_del_s = await self.client.delete("/api/history/pid-single")
        self.assertEqual(r_del_s.status, 200)
        d_s = await r_del_s.json()
        self.assertTrue(d_s["item_removed"])
        self.assertEqual(d_s["deleted_images"], ["single_c.png"])
        self.assertEqual(len(d_s["deleted_files"]), 1)
        self.assertFalse((self.output_dir / "single_c.png").exists())

        # 7. Missing file on disk is gracefully ignored
        r_del_nf = await self.client.delete("/api/history/pid-nofile")
        self.assertEqual(r_del_nf.status, 200)
        d_nf = await r_del_nf.json()
        self.assertTrue(d_nf["item_removed"])
        self.assertEqual(d_nf["deleted_images"], ["already_gone.png"])
        self.assertEqual(d_nf["deleted_files"], [])

        # 8. Archive files are never deleted even if an output entry referenced archive type
        res_arch_guard = comfy_client.delete_output_files(
            [{"filename": "protected.png", "subfolder": "", "type": "archive"}]
        )
        self.assertEqual(res_arch_guard, [])
        self.assertTrue(protected_archive.is_file())

        # History now empty and persisted cleanly
        r_hist_final = await self.client.get("/api/history")
        hist_final = await r_hist_final.json()
        self.assertEqual(hist_final["total"], 0)

        # 9. Batch delete endpoint + open-output endpoint
        (self.output_dir / "batch_x.png").write_bytes(self.png_bytes)
        (self.output_dir / "batch_y.png").write_bytes(self.png_bytes)
        await history_store.add_submission("pid-bx", {"mode": "wai", "positive": "x"})
        await history_store.mark_completed(
            "pid-bx", [{"filename": "batch_x.png", "subfolder": "", "type": "output"}]
        )
        await history_store.add_submission("pid-by", {"mode": "wai", "positive": "y"})
        await history_store.mark_completed(
            "pid-by", [{"filename": "batch_y.png", "subfolder": "", "type": "output"}]
        )
        r_bdel = await self.client.post(
            "/api/history/batch-delete",
            json={
                "items": [
                    {"prompt_id": "pid-bx", "filename": "batch_x.png", "subfolder": ""},
                    {"prompt_id": "pid-by", "filename": "batch_y.png", "subfolder": ""},
                ],
                "delete_file": True,
            },
        )
        self.assertEqual(r_bdel.status, 200)
        bdel = await r_bdel.json()
        self.assertEqual(bdel["removed_count"], 2)
        self.assertEqual(len(bdel["deleted_files"]), 2)
        self.assertFalse((self.output_dir / "batch_x.png").exists())
        self.assertFalse((self.output_dir / "batch_y.png").exists())

        r_open = await self.client.post("/api/open-output")
        self.assertEqual(r_open.status, 200)
        open_data = await r_open.json()
        self.assertTrue(open_data["ok"])
        self.assertEqual(len(self.opened_folders), 1)
        self.assertEqual(self.opened_folders[0], self.output_dir.resolve())

    def test_cli_open_flag_parsing(self) -> None:
        args_default = parse_args([])
        self.assertFalse(args_default.open)
        args_open = parse_args(["--open", "--port", "9000"])
        self.assertTrue(args_open.open)
        self.assertEqual(args_open.port, 9000)


if __name__ == "__main__":
    unittest.main(verbosity=2)
