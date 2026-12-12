import { Bluetooth, Radio, X } from 'lucide-react';
import { useEffect } from 'react';
import {
  BLUETOOTH_PRESETS,
  formatKeyboardEventLabel,
  type TriggerBinding,
} from '../core/triggerManager';
import type { GeminiModelId, ThinkingLevelOption } from '../shared/types';

export interface AppSettings {
  apiKey: string;
  model: GeminiModelId;
  thinkingLevel: ThinkingLevelOption;
  replyLanguage: 'auto' | 'zh' | 'en';
  demoMode: boolean;
  visionIntervalMs: number;
  visionMaxFrames: number;
}

interface SettingsDrawerProps {
  open: boolean;
  initialSection?: 'model' | 'trigger' | 'vision';
  onClose: () => void;
  hasServerApiKey: boolean;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  triggerBinding: TriggerBinding;
  onUpdateTriggerBinding: (binding: TriggerBinding) => void;
  isRecordingKey: boolean;
  onSetRecordingKey: (recording: boolean) => void;
}

export function SettingsDrawer({
  open,
  onClose,
  hasServerApiKey,
  settings,
  onUpdateSettings,
  triggerBinding,
  onUpdateTriggerBinding,
  isRecordingKey,
  onSetRecordingKey,
}: SettingsDrawerProps) {
  useEffect(() => {
    if (!open || !isRecordingKey) return;

    const handleCapture = (e: KeyboardEvent) => {
      // Ignore bare modifier presses until a real key or Bluetooth HID button arrives
      if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();

      onUpdateTriggerBinding({
        ...triggerBinding,
        code: e.code || e.key,
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        label: formatKeyboardEventLabel(e),
      });
      onSetRecordingKey(false);
    };

    window.addEventListener('keydown', handleCapture, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleCapture, { capture: true });
    };
  }, [open, isRecordingKey, triggerBinding, onUpdateTriggerBinding, onSetRecordingKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isRecordingKey) {
          onSetRecordingKey(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isRecordingKey, onSetRecordingKey, onClose]);

  if (!open) return null;

  const isGemini4 = settings.model.startsWith('gemini-4');

  return (
    <div
      className="drawer-backdrop"
      onClick={() => {
        onSetRecordingKey(false);
        onClose();
      }}
    >
      <div
        className="drawer-panel"
        role="dialog"
        aria-label="模型、蓝牙触发与视觉设置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <h2 className="drawer-title">模型、蓝牙触发与视觉流设置</h2>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              onSetRecordingKey(false);
              onClose();
            }}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>

        <div className="drawer-body">
          {/* Section 1: Model & API */}
          <div className="field-group">
            <label htmlFor="select-model" className="field-label">
              <span>Gemini 模型</span>
            </label>
            <select
              id="select-model"
              className="select-input"
              value={settings.model}
              onChange={(e) => {
                const nextModel = e.target.value as GeminiModelId;
                const nextThinking =
                  nextModel.startsWith('gemini-4') && settings.thinkingLevel === 'MINIMAL'
                    ? 'LOW'
                    : settings.thinkingLevel;
                onUpdateSettings({ model: nextModel, thinkingLevel: nextThinking });
              }}
            >
              <option value="gemini-4-neon">
                Gemini 4 Neon（推荐 · 付费层 · 高智能低延迟）
              </option>
              <option value="gemini-4-hydrogen">
                Gemini 4 Hydrogen（免费/付费层 · 极速轻量）
              </option>
              <option value="gemini-3.5-flash-lite">
                Gemini 3.5 Flash-Lite（超低延迟 · 支持 Minimal）
              </option>
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="select-thinking" className="field-label">
              <span>Thinking Level（推理深度）</span>
            </label>
            <select
              id="select-thinking"
              className="select-input"
              value={settings.thinkingLevel}
              onChange={(e) =>
                onUpdateSettings({
                  thinkingLevel: e.target.value as ThinkingLevelOption,
                })
              }
            >
              {!isGemini4 && <option value="MINIMAL">MINIMAL（近零思考，最低延迟）</option>}
              <option value="LOW">LOW（实时提词推荐 · 极快首字）</option>
              <option value="MEDIUM">MEDIUM（均衡深度）</option>
              <option value="HIGH">HIGH（深度分析 · 等待较久）</option>
            </select>
            <p className="field-help">
              Gemini 4 Neon 默认思考级别为 HIGH，本应用强制锁定 LOW 以保证开会时的秒级响应。
            </p>
          </div>

          <div className="field-group">
            <label htmlFor="input-api-key" className="field-label">
              <span>Gemini API Key</span>
              {hasServerApiKey && (
                <span className="telemetry-highlight">后端 .env 已配置</span>
              )}
            </label>
            <input
              id="input-api-key"
              type="password"
              className="text-input"
              value={settings.apiKey}
              onChange={(e) => onUpdateSettings({ apiKey: e.target.value })}
              placeholder={
                hasServerApiKey
                  ? '留空则直接使用后端 .env 中的 GEMINI_API_KEY'
                  : '粘贴 AIza...（仅保存在当前浏览器本地）'
              }
            />
          </div>

          <label className="toggle-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 500 }}>离线演示模式（Demo Mode）</div>
              <div className="field-help">无需 API Key 即可完整测试流式提词、资料与视觉交互</div>
            </div>
            <input
              id="toggle-demo-mode"
              type="checkbox"
              checked={settings.demoMode}
              onChange={(e) => onUpdateSettings({ demoMode: e.target.checked })}
            />
          </label>

          <div className="field-group">
            <label htmlFor="select-reply-lang" className="field-label">
              <span>提词输出语言</span>
            </label>
            <select
              id="select-reply-lang"
              className="select-input"
              value={settings.replyLanguage}
              onChange={(e) =>
                onUpdateSettings({
                  replyLanguage: e.target.value as AppSettings['replyLanguage'],
                })
              }
            >
              <option value="auto">跟随对话语言（自动）</option>
              <option value="zh">始终输出中文提词</option>
              <option value="en">Always output English cues</option>
            </select>
          </div>

          {/* Section 2: Bluetooth / Hardware Trigger */}
          <div className="field-group">
            <div className="field-label">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Bluetooth size={14} /> 蓝牙纽扣 / 快捷键触发绑定
              </span>
            </div>

            <div className={`recorder-box ${isRecordingKey ? 'is-recording' : ''}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>当前绑定按键</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 600 }}>
                    {triggerBinding.label}
                  </div>
                </div>
                <button
                  id="btn-record-trigger"
                  type="button"
                  className={`ctrl-btn ${isRecordingKey ? 'is-amber' : ''}`}
                  onClick={() => onSetRecordingKey(!isRecordingKey)}
                >
                  <Radio size={14} />
                  <span>{isRecordingKey ? '请按蓝牙纽扣或按键…' : '录制新按键'}</span>
                </button>
              </div>
              {isRecordingKey && (
                <p className="field-help" style={{ color: '#f2cf94' }}>
                  现在直接按下口袋里的蓝牙自拍器、翻页笔按钮，或任意键盘组合键，系统会自动学习映射。
                </p>
              )}
            </div>

            <div className="preset-grid">
              {BLUETOOTH_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  className="preset-btn"
                  onClick={() =>
                    onUpdateTriggerBinding({
                      ...triggerBinding,
                      ...preset.binding,
                    })
                  }
                >
                  <span className="preset-name">{preset.name}</span>
                  <span className="preset-desc">{preset.desc}</span>
                </button>
              ))}
            </div>

            <label className="toggle-row">
              <div>
                <div style={{ fontSize: 13, fontWeight: 500 }}>口袋防误触（双击触发）</div>
                <div className="field-help">0.45 秒内连按两次蓝牙按钮才调用 AI</div>
              </div>
              <input
                type="checkbox"
                checked={triggerBinding.requireDoubleTap}
                onChange={(e) =>
                  onUpdateTriggerBinding({
                    ...triggerBinding,
                    requireDoubleTap: e.target.checked,
                  })
                }
              />
            </label>

            <label className="toggle-row">
              <div>
                <div style={{ fontSize: 13, fontWeight: 500 }}>蓝牙耳机/媒体键联动</div>
                <div className="field-help">通过 MediaSession 响应蓝牙媒体遥控器的下一曲/播放键</div>
              </div>
              <input
                type="checkbox"
                checked={triggerBinding.enableMediaSession}
                onChange={(e) =>
                  onUpdateTriggerBinding({
                    ...triggerBinding,
                    enableMediaSession: e.target.checked,
                  })
                }
              />
            </label>
          </div>

          {/* Section 3: Screen Vision Stream */}
          <div className="field-group">
            <div className="field-label">
              <span>共享屏幕视觉流策略</span>
            </div>
            <select
              className="select-input"
              value={settings.visionIntervalMs}
              onChange={(e) =>
                onUpdateSettings({ visionIntervalMs: Number(e.target.value) })
              }
            >
              <option value={3000}>每 3 秒检测画面变化并抽帧</option>
              <option value={5000}>每 5 秒检测画面变化并抽帧（推荐）</option>
              <option value={10000}>每 10 秒检测画面变化并抽帧</option>
              <option value={0}>仅在按下提词键的瞬间截屏（最省 Token）</option>
            </select>

            <select
              className="select-input"
              value={settings.visionMaxFrames}
              onChange={(e) =>
                onUpdateSettings({ visionMaxFrames: Number(e.target.value) })
              }
            >
              <option value={1}>每次提词附带最新 1 帧</option>
              <option value={2}>每次提词附带最近 2 帧（推荐）</option>
              <option value={3}>每次提词附带最近 3 帧</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}
