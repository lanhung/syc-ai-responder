# CueFlow (`syc-ai-responder`)

实时会议 / 对话 AI 提词副驾（Web / Desktop PWA 原型）。

## 核心功能
- **统一模型配置与按需预热**：
  - 默认 **`gemini-3.5-flash-lite`**（多模态，默认 `MINIMAL` 档位）；
  - 可选 **`deepseek-flash`**（官方非思考模式，纯文本路径在浏览器端直接跳过二进制/截屏不上传，自动兼容迁移旧 `deepseek-chat` 偏好）；
  - 高级分组保留 `gemini-4-hydrogen`、`gemini-4-neon`，并提供按需「会前测试连接 / 预热」按钮；
- **中英文分离提词模板**：自动根据最后一句发言切换纯中文或纯英文 Prompt 模板（避免英文会议受中文模板干扰），且解析器保留标题同行正文、不丢字。
- **会前资料预载（Prep Docs）**：支持角色/目标设定、粘贴备忘及拖拽导入 `.md / .txt / .pdf / .docx / 图片`。停用文件不上传，发送前单次 JSON 序列化校验真实 UTF-8 字节数，后端 413 统一返回 JSON。
- **单路防重入麦克风转写 + 手动补录**：仅在 `onstart` 后显示转写中，重复启动与停止由单调会话 ID 隔离，连续异常自动退避停止；支持底部补录框自动带入。
- **共享屏幕视觉流（Screen Vision）**：内置帧差去重与单次请求去重；停止共享（含浏览器停止条）立刻清空缓存，保证后续提词零旧帧。
- **480×400 专注小窗 & 严格演示隔离**：演示模式隔离草稿、补充指向、密钥与截屏，小窗保留常驻「退演示」按钮。

## 快速启动
```bash
# 1. 安装依赖
npm ci

# 2. 可选：配置后端 API Key（推荐；也可在页面右上角「设置」中仅存于本次页面内存）
cp .env.example .env

# 3. 同时启动流式 API 代理 (3001) 与 Vite 前端 (5173，默认监听 127.0.0.1)
npm run dev
```

打开 `http://127.0.0.1:5173` 即可使用。如果受限环境无法运行 `tsx watch`，可分两个终端启动：
```bash
node --import tsx server/index.ts
npm run dev:web
```

## 自动化测试
```bash
npm test
npm run build
npm run lint
```
