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
import type { GeminiModelId, ThinkingLevelOption } from '../shared/types';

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
  onOpenSettings: (section?: 'model' | 'trigger' | 'vision') => void;
  model: GeminiModelId;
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
    model === 'gemini-4-neon'
      ? 'Neon'
      : model === 'gemini-4-hydrogen'
        ? 'Hydrogen'
        : 'Flash-Lite';

  const barMultipliers = [0.45, 0.8, 1.0, 0.75, 0.5];

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <img src="/icon.svg" alt="" width={18} height={18} />
          </div>
          <h1 className="brand-title">CueFlow</h1>
          <span className="brand-tag">
            {shortModel} · {thinkingLevel}
            {demoMode ? ' · DEMO' : ''}
          </span>
        </div>
      </div>

      <div className="topbar-center">
        <button
          id="btn-toggle-mic"
          type="button"
          className={`ctrl-btn ${isListening ? 'is-active' : ''}`}
          onClick={onToggleListen}
          title="开启/停止麦克风实时语音监听"
        >
          {isListening ? <Mic size={15} /> : <MicOff size={15} />}
          <span>{isListening ? '正在监听' : '开始监听'}</span>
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

        <button
          id="btn-toggle-vision"
          type="button"
          className={`ctrl-btn ${isVisionActive ? 'is-active' : ''}`}
          onClick={onToggleVision}
          title="捕获共享屏幕关键帧并并入实时多模态流"
        >
          {isVisionActive ? <Monitor size={15} /> : <MonitorOff size={15} />}
          <span>{isVisionActive ? '屏幕视觉已开' : '共享屏幕视觉'}</span>
          {visionFrameCount > 0 && <span className="badge-count">{visionFrameCount}</span>}
        </button>
      </div>

      <div className="topbar-right">
        <button
          id="btn-open-docs"
          type="button"
          className={`ctrl-btn ${docCount > 0 ? 'is-amber' : ''}`}
          onClick={onOpenDocs}
          title="提前导入会议资料、文档或角色设定"
        >
          <FileText size={15} />
          <span>会议资料</span>
          {docCount > 0 && <span className="badge-count">{docCount}</span>}
        </button>

        <button
          id="btn-open-trigger"
          type="button"
          className="ctrl-btn"
          onClick={() => onOpenSettings('trigger')}
          title="配置快捷键或绑定蓝牙纽扣/自拍器"
        >
          <Bluetooth size={15} />
          <span>{triggerLabel}</span>
        </button>

        <button
          id="btn-toggle-compact"
          type="button"
          className="ctrl-btn is-icon-only"
          onClick={onToggleCompact}
          title={compactMode ? '展开左侧实时流' : '专注提词模式（隐藏左侧流）'}
        >
          {compactMode ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>

        <button
          id="btn-open-settings"
          type="button"
          className="ctrl-btn is-icon-only"
          onClick={() => onOpenSettings('model')}
          title="模型与 API 设置"
        >
          <Settings2 size={15} />
        </button>
      </div>
    </header>
  );
}
