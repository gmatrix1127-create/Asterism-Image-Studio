# AI Agent 自动部署指南（INSTALL_FOR_AGENT.md）

> 本文档专门写给 AI Coding Agent（如 Antigravity、Cursor、Claude Code、Codex 等）阅读。当用户让你帮他把 **Asterism Image Studio** 在本机配好并启动时，请按以下 5 步执行，全程尽量替用户自动化完成。

## 第 1 步：探测本机 ComfyUI 与 Python 路径

1. 在用户电脑常见位置查找 ComfyUI 目录（包含 `ComfyUI\main.py` 或 `main.py`）：
   - 常见便携版目录：`C:\ComfyUI_windows_portable`、`D:\ComfyUI_windows_portable`、`E:\ComfyUI_windows_portable`、桌面或用户目录。
   - 如果找不到，直接问用户：“你的 ComfyUI 装在哪个文件夹？（比如 `D:\ComfyUI_windows_portable`）”。
2. 确定 Python 可执行文件：
   - 优先使用 ComfyUI 便携版自带的 `<comfy_dir>\python_embeded\python.exe`（它通常已经内置 `aiohttp` 和 `Pillow`，**不需要额外装任何依赖**）。
   - 如果用户不是便携版，检查系统 `python` 或 ComfyUI 的 venv 是否装有 `aiohttp` 和 `Pillow`：
     ```bash
     <python_exe> -c "import aiohttp, PIL; print('OK')"
     ```
     若缺少则执行 `<python_exe> -m pip install aiohttp Pillow`。

## 第 2 步：检查用户已安装的底模（Checkpoint / UNET）

扫描 `<comfy_dir>\ComfyUI\models\checkpoints`（或 `<comfy_dir>\models\checkpoints`）：
- 如果里面有 `.safetensors` / `.ckpt` 文件（例如 WAI-Illustrious / NoobAI / SDXL 底模），记下第一个推荐的 SDXL/Illustrious 底模文件名作为 `default_wai_checkpoint`。
- 注意：**不要**替用户修改或删除任何模型文件，只做只读检测。

## 第 3 步：生成本机专属配置文件（不入库）

1. 在本仓库根目录创建 **`studio_config.json`**（已被 `.gitignore` 忽略），填入实际路径：
   ```json
   {
     "comfy_dir": "<实际的 ComfyUI 根目录，Windows 路径用双反斜杠 \\\\>",
     "comfy_url": "http://127.0.0.1:8188",
     "archive_dir": "./archives",
     "host": "127.0.0.1",
     "port": 8765,
     "default_wai_checkpoint": "<检测到的 SDXL/WAI 底模文件名，没有可留空>",
     "default_krea2_unet": "krea2_turbo_fp8_scaled.safetensors",
     "default_krea2_clip": "qwen3vl_4b_fp8_scaled.safetensors",
     "default_krea2_vae": "qwen_image_vae.safetensors",
     "known_loras": {}
   }
   ```
2. 如果是 Windows 且找到了 `python_embeded\python.exe`，在仓库根目录创建 **`local_python.cmd`**（已被 `.gitignore` 忽略）：
   ```bat
   set "COMFY_PY=<comfy_dir>\python_embeded\python.exe"
   ```
   这样用户以后直接双击 `启动_Asterism_Studio.bat` 就能用 ComfyUI 内置 Python 一键启动。

## 第 4 步：运行后端自测验证环境

在仓库根目录执行：
```bash
<python_exe> -m unittest discover -s server -p tests.py -v
```
确认全部 9 项测试 `OK`（全程不占显存、不需要提前启动 ComfyUI）。

## 第 5 步：启动并交付给用户

1. 启动服务：
   ```bash
   <python_exe> server/server.py --open
   ```
   或直接引导用户双击仓库里的 **`启动_Asterism_Studio.bat`**。
2. 告诉用户以下 3 个最常用操作即可上手：
   - 打开 `http://127.0.0.1:8765` 后，先点右上角 **「ComfyUI 未启动」** 一键拉起引擎。
   - 如果是画常规 SDXL / Illustrious / WAI 模型，顶部切换到 **「WAI · 全能标签」**；在左侧写词或切到「标签胶囊」模式，右侧直接点/拖词库标签（支持中文、拼音和模糊搜索）。
   - 生成完图片后**直接向下滑动页面**（或点「出图 ↓」），就能在第二页看大图、批量管理历史和打开 `output` 目录。
