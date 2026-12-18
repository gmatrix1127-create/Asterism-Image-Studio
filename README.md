# Asterism Image Studio

一个为 **ComfyUI** 打造的极简、低干扰、高效率本地浏览器生图前端（零额外 Python 依赖，直接复用 ComfyUI 自带的 `python_embeded` 即可运行）。

> **小白快速部署**：如果你电脑上有 AI Agent 工具（如 Cursor、Claude Code、Antigravity 等），直接把本仓库地址发给它，并说一句：
> **「帮我读这个仓库里的 `INSTALL_FOR_AGENT.md`，按里面的步骤帮我配好并启动 Asterism Image Studio」** 即可全自动完成配置！

---

## 核心特性

- **双页分离设计（创作与看图互不打扰）**
  - **第一页 · 创作台**：左半边是提示词、画幅、参数与 LoRA 面板；右半边全高常驻标签预设库，首屏零图片干扰。
  - **第二页 · 出图库**：下滑即达。左半边大图预览舞台（支持复用参数、锁定种子、水平镜像、一键归档、原图下载与删除）；右半边「最近生成」支持**缩略图网格 / 详细列表切换**、**批量归档 / 批量删除**以及**一键打开 ComfyUI `output` 目录**，磁盘手动删图后自动清理失效记录。
- **双生成模式自适应**
  - **Krea 2 · 电影叙事**：自然语言提示词、自动隐藏无用负向框（原生 `ConditioningZeroOut`）、自动筛选 Krea 2 LoRA。
  - **WAI · 全能标签**：适配 SDXL / Illustrious / NoobAI / WAI 底模（原生 `CLIPSetLastLayer(-2)`）、正负向双框与默认质量负向词。
- **秋叶式可视化标签胶囊 & 完整撤销栈**
  - 提示词框支持 **`文本` / `标签胶囊`** 一键互斥切换，胶囊内自带中英对照、`−/+` 快捷权重（步进 `0.1`）、一键删除、双击行内编辑、可视化翠绿插入光标、**FLIP 实时自动避让拖拽排序**与边缘自适应平滑滚页，且底部支持上下拉伸调高。
  - 完整提示词 **撤销 / 重做（`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`）**，覆盖调序、删词、改权重、拖词与拖图复用。
- **离线 14 万双语词库 + 拼音 & 模糊搜索 + 自定义常用库**
  - 内置 2,213 条 SixGod 13 分类精选预设 + 140,782 条 Danbooru 热度词表与社区汉化（仅 3.9 MB，离线秒搜）。
  - 零外部依赖实现**全拼（`yinfa`）、首字母（`yf`）及无序汉字模糊搜索（`发银`、`水手裙`）**。
  - 支持右侧库直接拖标签到左侧提示词框；支持 **`★ 常用库`** 自定义分类/排序，拖动左侧标签胶囊时右侧自动切至常用库方便拖回收藏，松手后自动返回原分类。
- **拖入图片复用参数（二次确认）**
  - 直接将 ComfyUI（或 A1111/WebUI）生成的原图 PNG/WebP 拖入浏览器窗口，解析参数后弹出二次确认预览框，确认后再覆盖当前参数。
- **明暗双主题**：浅色「Asterism 月光白」与深色「松绿夜曲」一键切换。

---

## 快速开始（手动）

1. **确保本机已安装 ComfyUI**（推荐使用 Windows Portable 便携版，自带 `python_embeded`，无需额外 `pip install`）。
2. **克隆仓库**：
   ```bash
   git clone https://github.com/gmatrix1127-create/Asterism-Image-Studio.git
   cd Asterism-Image-Studio
   ```
3. **配置 ComfyUI 路径**：
   - 复制 `studio_config.example.json` 为 `studio_config.json`，把里面的 `"comfy_dir"` 改为你电脑上的 ComfyUI 根目录（例如 `"D:\\ComfyUI_windows_portable"`）。
   - 如果使用 ComfyUI Portable 的内置 Python，可新建一行 `local_python.cmd`：
     ```bat
     set "COMFY_PY=D:\ComfyUI_windows_portable\python_embeded\python.exe"
     ```
4. **启动**：
   - 双击 **`启动_Asterism_Studio.bat`**（或在终端运行 `python server/server.py --open`）。
   - 浏览器会自动打开 `http://127.0.0.1:8765`，点右上角 **「ComfyUI 未启动」** 即可一键启动引擎并开始出图。

---

## 运行自测（无 GPU 要求）

```bash
python -m unittest discover -s server -p tests.py -v
```

---

## 致谢与词库来源

本项目的离线提示词预设与双语联想词库整理自以下开源项目，感谢原作者贡献：
- **SixGod 分类预设**：[thisjam/comfyui-sixgod_prompt](https://github.com/thisjam/comfyui-sixgod_prompt)
- **Danbooru 中文翻译**：[byzod/a1111-sd-webui-tagcomplete-CN](https://github.com/byzod/a1111-sd-webui-tagcomplete-CN)
- **Danbooru 词表与热度统计**：[DominikDoom/a1111-sd-webui-tagcomplete](https://github.com/DominikDoom/a1111-sd-webui-tagcomplete)

## License

MIT License — see [LICENSE](LICENSE).
