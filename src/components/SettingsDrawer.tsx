import { Bluetooth, Radio, Sparkles, X } from 'lucide-react';
import { useEffect } from 'react';
import {
  BLUETOOTH_PRESETS,
  formatKeyboardEventLabel,
  type TriggerBinding,
} from '../core/triggerManager';
import type { ModelId, ThinkingLevelOption } from '../shared/types';

export type SettingsTab = 'model' | 'trigger';

export interface AppSettings {
  geminiApiKey: string;
  deepseekApiKey: string;
  rememberKeysLocally: boolean;
  model: ModelId;
  thinkingLevel: ThinkingLevelOption;
  replyLanguage: 'auto' | 'zh' | 'en';
  visionIntervalMs: number;
  visionMaxFrames: number;
}

interface SettingsDrawerProps {
  open: boolean;
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  onClose: () => void;
  hasServerGeminiKey: boolean;
  hasServerDeepSeekKey: boolean;
  isDemoMode: boolean;
  onEnterDemoMode: () => void;
  onExitDemoMode: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  triggerBinding: TriggerBinding;
  onUpdateTriggerBinding: (binding: TriggerBinding) => void;
  isRecordingKey: boolean;
  onSetRecordingKey: (recording: boolean) => void;
}

export function SettingsDrawer({
  open,
  activeTab,
  onChangeTab,
  onClose,
  hasServerGeminiKey,
  hasServerDeepSeekKey,
  isDemoMode,
  onEnterDemoMode,
  onExitDemoMode,
  settings,
  onUpdateSettings,
  triggerBinding,
  onUpdateTriggerBinding,
  isRecordingKey,
  onSetRecordingKey,
}: SettingsDrawerProps) {
  // Capture key binding when recording; Escape ALWAYS cancels recording and is never bound!
  useEffect(() => {
    if (!open || !isRecordingKey) return;

    const handleCapture = (e: KeyboardEvent) => {
      if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape' || e.code === 'Escape') {
        onSetRecordingKey(false);
        return;
      }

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

  // Close drawer with Escape when not actively recording a key
  useEffect(() => {
    if (!open || isRecordingKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isRecordingKey, onClose]);

  if (!open) return null;

  const isGemini4 = settings.model.startsWith('gemini-4');
  const isDeepSeek = settings.model === 'deepseek-chat';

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
        aria-label="设置面板"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <h2 className="drawer-title">设置</h2>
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

        <div className="drawer-tabs" role="tablist">
          <button
            id="settings-tab-model"
            type="button"
            role="tab"
            aria-selected={activeTab === 'model'}
            className={`drawer-tab ${activeTab === 'model' ? 'is-active' : ''}`}
            onClick={() => onChangeTab('model')}
          >
            模型与密钥
          </button>
          <button
            id="settings-tab-trigger"
            type="button"
            role="tab"
            aria-selected={activeTab === 'trigger'}
            className={`drawer-tab ${activeTab === 'trigger' ? 'is-active' : ''}`}
            onClick={() => onChangeTab('trigger')}
          >
            蓝牙触发与视觉
          </button>
        </div>

        <div className="drawer-body">
          {activeTab === 'model' ? (
            <>
              <div className="field-group">
                <label htmlFor="select-model" className="field-label">
                  <span>实时提词模型</span>
                </label>
                <select
                  id="select-model"
                  className="select-input"
                  value={settings.model}
                  onChange={(e) => {
                    const nextModel = e.target.value as ModelId;
                    let nextThinking = settings.thinkingLevel;
                    if (nextModel === 'gemini-3.5-flash-lite') {
                      nextThinking = 'MINIMAL';
                    } else if (nextModel.startsWith('gemini-4') && nextThinking === 'MINIMAL') {
                      nextThinking = 'LOW';
                    }
                    onUpdateSettings({ model: nextModel, thinkingLevel: nextThinking });
                  }}
                >
                  <option value="gemini-3.5-flash-lite">
                    Gemini 3.5 Flash-Lite（默认极速 · 首字 ~0.4s · 支持截屏/PDF）
                  </option>
                  <option value="deepseek-chat">
                    DeepSeek Chat（极速纯文本 · 首字 ~0.5s · 国内直连）
                  </option>
                  <option value="gemini-4-hydrogen">
                    Gemini 4 Hydrogen（均衡多模态 · 首字 ~2.4s）
                  </option>
                  <option value="gemini-4-neon">
                    Gemini 4 Neon（深度分析多模态 · 首字 ~6s · 付费层）
                  </option>
                </select>
                <p className="field-help">
                  实测开会接话首选 Flash-Lite 或 DeepSeek（0.4–0.5 秒首字）；Neon 思考更深但首字约 6 秒，适合复杂资料分析。
                </p>
              </div>

              {!isDeepSeek && (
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
                    {!isGemini4 && (
                      <option value="MINIMAL">MINIMAL（默认推荐 · 近零思考，最低延迟）</option>
                    )}
                    <option value="LOW">LOW（Gemini 4 默认推荐 · 较快响应）</option>
                    <option value="MEDIUM">MEDIUM（均衡深度）</option>
                    <option value="HIGH">HIGH（深度思考 · 等待较久）</option>
                  </select>
                  <p className="field-help">
                    实时提词默认使用最低可用档位以压低首字延迟，可根据需要手动调高。
                  </p>
                </div>
              )}

              <div className="field-group">
                <label htmlFor="input-api-key" className="field-label">
                  <span>{isDeepSeek ? 'DeepSeek API Key' : 'Gemini API Key'}</span>
                  {(isDeepSeek ? hasServerDeepSeekKey : hasServerGeminiKey) && (
                    <span className="telemetry-highlight">后端 .env 已配置</span>
                  )}
                </label>
                <input
                  id="input-api-key"
                  type="password"
                  className="text-input"
                  value={isDeepSeek ? settings.deepseekApiKey : settings.geminiApiKey}
                  onChange={(e) =>
                    onUpdateSettings(
                      isDeepSeek
                        ? { deepseekApiKey: e.target.value }
                        : { geminiApiKey: e.target.value },
                    )
                  }
                  placeholder={
                    (isDeepSeek ? hasServerDeepSeekKey : hasServerGeminiKey)
                      ? '留空则直接使用后端 .env 配置'
                      : isDeepSeek
                        ? '粘贴 sk-...（默认仅存本次页面内存）'
                        : '粘贴 AIza...（默认仅存本次页面内存）'
                  }
                />
              </div>

              <label className="toggle-row">
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>在当前浏览器记住密钥</div>
                  <div className="field-help">
                    默认关闭（仅保留在当前页面内存，刷新即清空；个人电脑推荐优先配到 .env）
                  </div>
                </div>
                <input
                  id="toggle-remember-keys"
                  type="checkbox"
                  checked={settings.rememberKeysLocally}
                  onChange={(e) =>
                    onUpdateSettings({ rememberKeysLocally: e.target.checked })
                  }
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

              <div className="inline-note">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <span>
                    <strong>排版演示模式：</strong>
                    {isDemoMode ? '当前运行中（与正式会议完全隔离）' : '未开启'}
                  </span>
                  <button
                    type="button"
                    className="ctrl-btn"
                    onClick={isDemoMode ? onExitDemoMode : onEnterDemoMode}
                  >
                    <Sparkles size={13} />
                    <span>{isDemoMode ? '退出演示' : '进入演示'}</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="field-group">
                <div className="field-label">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Bluetooth size={14} /> 蓝牙纽扣 / 快捷键触发绑定
                  </span>
                </div>

                <div className={`recorder-box ${isRecordingKey ? 'is-recording' : ''}`}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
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
                      直接按下蓝牙自拍器、翻页笔或键盘组合键即可绑定；按 <code>Esc</code> 仅取消录制。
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
                    <div className="field-help">
                      0.45 秒内连按两次才触发（键盘与蓝牙媒体键共用，长按连发已自动忽略）
                    </div>
                  </div>
                  <input
                    id="toggle-double-tap"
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
                    <div className="field-help">通过 MediaSession 响应蓝牙遥控器的下一曲键</div>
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

                <div className="inline-note">
                  普通网页快捷键仅在当前浏览器页面获得焦点时生效；打开资料或设置抽屉时会自动暂停提词快捷键防误触。
                </div>
              </div>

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
                  <option value={0}>仅在按下提词键的瞬间截屏（最省 Token）</option>
                  <option value={3000}>每 3 秒检测画面变化并抽帧</option>
                  <option value={5000}>每 5 秒检测画面变化并抽帧（推荐）</option>
                  <option value={10000}>每 10 秒检测画面变化并抽帧</option>
                </select>

                <select
                  className="select-input"
                  value={settings.visionMaxFrames}
                  onChange={(e) =>
                    onUpdateSettings({ visionMaxFrames: Number(e.target.value) })
                  }
                >
                  <option value={1}>每次提词附带最新 1 帧（默认推荐，更快更省）</option>
                  <option value={2}>每次提词附带最近 2 帧（自动去重）</option>
                  <option value={3}>每次提词附带最近 3 帧（自动去重）</option>
                </select>
                <p className="field-help">
                  停止共享屏幕（含点击浏览器停止条）会立刻清空所有截屏缓存，保证后续提词绝不附带旧画面。
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
