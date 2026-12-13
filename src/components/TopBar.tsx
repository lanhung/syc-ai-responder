import {
  Bluetooth,
  FileText,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
} from 'lucide-react';
import type { SpeechLanguage } from '../core/speechEngine';
import type { ModelId, ThinkingLevelOption } from '../shared/types';
import type { SettingsTab } from './SettingsDrawer';

interface TopBarProps {
  isListening: boolean;
  audioLevel: number;
  speechLang: SpeechLanguage;
  onToggleListen: () => void;
  onChangeSpeechLang: (lang: SpeechLanguage) => void;
  isVisionActive: boolean;
  visionFrameCount: number;
  onToggleVision: () => void;
  compactMode: boolean;
  onToggleCompact: () => void;
  docCount: number;
  onOpenDocs: () => void;
  triggerLabel: string;
  onOpenSettings: (tab: SettingsTab) => void;
  model: ModelId;
  thinkingLevel: ThinkingLevelOption;
  demoMode: boolean;
}

export function TopBar({
  isListening,
  audioLevel,
  speechLang,
  onToggleListen,
  onChangeSpeechLang,
  isVisionActive,
  visionFrameCount,
  onToggleVision,
  compactMode,
  onToggleCompact,
  docCount,
  onOpenDocs,
  triggerLabel,
  onOpenSettings,
  model,
  thinkingLevel,
  demoMode,
}: TopBarProps) {
  const shortModel =
    model === 'gemini-3.5-flash-lite'
      ? 'Flash-Lite'
      : model === 'deepseek-chat'
        ? 'DeepSeek'
        : model === 'gemini-4-hydrogen'
          ? 'Hydrogen'
          : 'Neon';

  const barMultipliers = [0.45, 0.8, 1.0, 0.75, 0.5];

  return (
    <header className={`topbar ${compactMode ? 'is-compact' : ''}`}>
      <div className="topbar-left">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <img src="/icon.svg" alt="" width={18} height={18} />
          </div>
          <h1 className="brand-title">CueFlow</h1>
          {!compactMode && (
            <span className="brand-tag">
              {shortModel}
              {model !== 'deepseek-chat' ? ` · ${thinkingLevel}` : ''}
              {demoMode ? ' · 演示' : ''}
            </span>
          )}
        </div>
      </div>

      <div className="topbar-center">
        <button
          id="btn-toggle-mic"
          type="button"
          className={`ctrl-btn ${isListening ? 'is-active' : ''}`}
          onClick={onToggleListen}
          title="开启/停止本机麦克风实时转写（戴耳机时远端会议音频不会自动混入）"
        >
          {isListening ? <Mic size={15} /> : <MicOff size={15} />}
          <span>
            {compactMode
              ? isListening
                ? '麦开'
                : '麦克风'
              : isListening
                ? '麦克风转写中'
                : '麦克风转写'}
          </span>
          {isListening && (
            <span className="level-meter" aria-hidden="true">
              {barMultipliers.map((mult, idx) => {
                const h = Math.max(3, Math.round(audioLevel * mult * 14));
                return (
                  <span
                    key={idx}
                    className="level-bar"
                    style={{
                      height: `${h}px`,
                      opacity: audioLevel > 0.04 ? 0.95 : 0.35,
                    }}
                  />
                );
              })}
            </span>
          )}
        </button>

        {!compactMode && (
          <select
            id="select-speech-lang"
            aria-label="语音识别语言"
            className="lang-select"
            value={speechLang}
            onChange={(e) => onChangeSpeechLang(e.target.value as SpeechLanguage)}
          >
            <option value="zh-CN">中文 (zh-CN)</option>
            <option value="en-US">English (en-US)</option>
          </select>
        )}

        <button
          id="btn-toggle-vision"
          type="button"
          className={`ctrl-btn ${isVisionActive ? 'is-active' : ''}`}
          onClick={onToggleVision}
          title="捕获共享屏幕关键帧并并入实时多模态流（停止共享时自动清空旧帧）"
        >
          {isVisionActive ? <Monitor size={15} /> : <MonitorOff size={15} />}
          <span>
            {compactMode
              ? isVisionActive
                ? '屏开'
                : '屏幕'
              : isVisionActive
                ? '共享屏幕已开'
                : '共享屏幕视觉'}
          </span>
          {isVisionActive && visionFrameCount > 0 && (
            <span className="badge-count">{visionFrameCount}</span>
          )}
        </button>
      </div>

      <div className="topbar-right">
        <button
          id="btn-open-docs"
          type="button"
          className={`ctrl-btn ${docCount > 0 ? 'is-amber' : ''}`}
          onClick={onOpenDocs}
          title="提前导入会议资料、文档或本场目标"
        >
          <FileText size={15} />
          {!compactMode && <span>会议资料</span>}
          {docCount > 0 && <span className="badge-count">{docCount}</span>}
        </button>

        {!compactMode && (
          <button
            id="btn-open-trigger"
            type="button"
            className="ctrl-btn"
            onClick={() => onOpenSettings('trigger')}
            title="配置快捷键、蓝牙纽扣与共享屏幕采样"
          >
            <Bluetooth size={15} />
            <span>{triggerLabel}</span>
          </button>
        )}

        <button
          id="btn-toggle-compact"
          type="button"
          className={`ctrl-btn is-icon-only ${compactMode ? 'is-amber' : ''}`}
          onClick={onToggleCompact}
          title={compactMode ? '退出专注小窗，展开左侧对话流' : '切换专注提词小窗（适合 480×400）'}
        >
          {compactMode ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>

        <button
          id="btn-open-settings"
          type="button"
          className="ctrl-btn is-icon-only"
          onClick={() => onOpenSettings('model')}
          title="模型与 API 密钥设置"
        >
          <Settings2 size={15} />
        </button>
      </div>
    </header>
  );
}
