# CueFlow (`syc-ai-responder`)

实时会议 / 对话 AI 提词副驾（Web / Desktop PWA 原型）。

## 核心功能（Phase 1 已实现）
- **会前资料预载（Prep Docs）**：支持角色/目标设定、粘贴备忘，及拖拽导入 `.md / .txt / .pdf / .docx / 图片`。资料按稳定前缀排布，自动利用 **Gemini 4 隐式前缀缓存（Implicit Caching）**。
- **实时语音监听（Speech Engine）**：浏览器原生麦克风实时转写（中/英），支持滚动时间窗口（1–15 分钟）与手动补录。
- **共享屏幕视觉流（Screen Vision）**：通过 `getDisplayMedia` 捕获会议共享屏幕，内置 `32×18` 帧差去重（静态 PPT 不重复消耗 token），并在按下提词键的瞬间自动抓帧并入多模态流。
- **一键 / 蓝牙按钮触发**：支持键盘快捷键、**录制任意蓝牙自拍器 / 翻页笔按键**、口袋防误触双击模式，以及蓝牙媒体键联动。
- **Gemini 4 Neon（Low Thinking）流式提词**：后端使用官方 `@google/genai` SDK，严格遵循 Gemini 4 Neon 参数规范（锁定 `thinkingLevel: LOW`，不传采样参数），流式输出三段极简提词：**立刻开口 / 核心要点 / 资料与屏幕依据**。
- **PWA 支持**：可在桌面 Chrome / Edge 一键安装为独立无边框提词小窗。

## 快速启动
```bash
# 1. 可选：配置后端 API Key（也可直接在页面右上角「设置」中填入或开启演示模式）
cp .env.example .env

# 2. 同时启动流式 API 代理 (3001) 与 Vite 前端 (5173)
npm run dev
```

打开 `http://localhost:5173` 即可使用。

## 演进路线
- **Phase 2（自动感知提问）**：在实时流旁路接入低延迟轻量模型（`gemini-4-hydrogen` / `gemini-3.5-flash-lite`），在 VAD 句末停顿自动判定“是否有人向我发问”并主动触发提词。
- **Phase 3（随身穿戴与智能眼镜）**：通过 `TriggerSourceAdapter` 扩展 Web Bluetooth BLE 纽扣/戒指直连，并对接 MentraOS / Even Realities G2 SDK 将提词要点推送至镜片 HUD。
