import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LiveStreamPanel } from './components/LiveStreamPanel';
import { PrepDocsDrawer } from './components/PrepDocsDrawer';
import { SettingsDrawer, type AppSettings } from './components/SettingsDrawer';
import { TeleprompterStage, type CueRecord } from './components/TeleprompterStage';
import { TopBar } from './components/TopBar';
import { fetchServerHealth, streamTeleprompterCue } from './core/apiClient';
import { createSampleSegments, SAMPLE_PREP_DOC } from './core/docLoader';
import { ScreenVisionEngine } from './core/screenVision';
import { SpeechEngine, type SpeechLanguage } from './core/speechEngine';
import {
  DEFAULT_TRIGGER_BINDING,
  isEditableTarget,
  matchesBinding,
  type TriggerBinding,
} from './core/triggerManager';
import type {
  PrepDocument,
  PromptMode,
  ScreenFrame,
  TranscriptSegment,
} from './shared/types';

const STORAGE_KEYS = {
  settings: 'cueflow.settings.v1',
  trigger: 'cueflow.trigger.v1',
  role: 'cueflow.role.v1',
};

const DEFAULT_SETTINGS: AppSettings = {
  apiKey: '',
  model: 'gemini-4-neon',
  thinkingLevel: 'LOW',
  replyLanguage: 'auto',
  demoMode: false,
  visionIntervalMs: 5000,
  visionMaxFrames: 2,
};

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() =>
    loadFromStorage(STORAGE_KEYS.settings, DEFAULT_SETTINGS),
  );
  const [triggerBinding, setTriggerBinding] = useState<TriggerBinding>(() =>
    loadFromStorage(STORAGE_KEYS.trigger, DEFAULT_TRIGGER_BINDING),
  );
  const [userRole, setUserRole] = useState<string>(
    () => localStorage.getItem(STORAGE_KEYS.role) || '',
  );

  const [hasServerApiKey, setHasServerApiKey] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'info' } | null>(
    null,
  );

  // Audio & Speech state
  const [isListening, setIsListening] = useState(false);
  const [speechLang, setSpeechLang] = useState<SpeechLanguage>('zh-CN');
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimText, setInterimText] = useState('');
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [windowMinutes, setWindowMinutes] = useState(3);

  // Screen Vision state
  const [isVisionActive, setIsVisionActive] = useState(false);
  const [screenFrames, setScreenFrames] = useState<ScreenFrame[]>([]);

  // Prep Docs & Drawers
  const [prepDocs, setPrepDocs] = useState<PrepDocument[]>([]);
  const [docsDrawerOpen, setDocsDrawerOpen] = useState(false);
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [isRecordingKey, setIsRecordingKey] = useState(false);
  const [compactMode, setCompactMode] = useState(false);

  // Teleprompter Stage state
  const [mode, setMode] = useState<PromptMode>('reply');
  const [customFocus, setCustomFocus] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [history, setHistory] = useState<CueRecord[]>([]);
  const [activeCueId, setActiveCueId] = useState<string | null>(null);

  // Engine refs
  const speechEngineRef = useRef<SpeechEngine | null>(null);
  const visionEngineRef = useRef<ScreenVisionEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastTapAtRef = useRef<number>(0);

  // Persist user settings
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.trigger, JSON.stringify(triggerBinding));
    } catch {
      // ignore
    }
  }, [triggerBinding]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.role, userRole);
    } catch {
      // ignore
    }
  }, [userRole]);

  // Check backend health & API key presence on startup
  useEffect(() => {
    void fetchServerHealth().then((health) => {
      if (!health) {
        setNotice({
          kind: 'error',
          text: '未能连接到本地 API 代理服务（port 3001），请确认已通过 npm run dev 启动。',
        });
        return;
      }
      setHasServerApiKey(health.hasServerApiKey);
    });
  }, []);

  // Initialize SpeechEngine
  useEffect(() => {
    const engine = new SpeechEngine({
      onFinalSegment: (text) => {
        setSegments((prev) => [
          ...prev,
          {
            id: `mic-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            text,
            timestamp: Date.now(),
            source: 'mic',
          },
        ]);
      },
      onInterimText: setInterimText,
      onAudioLevel: setAudioLevel,
      onStateChange: (listening, err) => {
        setIsListening(listening);
        if (err) {
          setNotice({ kind: 'error', text: err });
        }
      },
    });
    speechEngineRef.current = engine;
    return () => {
      engine.stop();
    };
  }, []);

  // Initialize ScreenVisionEngine
  useEffect(() => {
    const vision = new ScreenVisionEngine(
      {
        onFrameCaptured: (frame) => {
          setScreenFrames((prev) => [...prev, frame].slice(-6));
        },
        onStateChange: (active, err) => {
          setIsVisionActive(active);
          if (err) {
            setNotice({ kind: 'error', text: err });
          }
        },
      },
      { intervalMs: settings.visionIntervalMs },
    );
    visionEngineRef.current = vision;
    return () => {
      vision.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    visionEngineRef.current?.updateOptions({ intervalMs: settings.visionIntervalMs });
  }, [settings.visionIntervalMs]);

  const handleToggleListen = useCallback(async () => {
    const engine = speechEngineRef.current;
    if (!engine) return;
    if (isListening) {
      engine.stop();
    } else {
      setNotice(null);
      engine.setLanguage(speechLang);
      await engine.start();
    }
  }, [isListening, speechLang]);

  const handleChangeSpeechLang = useCallback((lang: SpeechLanguage) => {
    setSpeechLang(lang);
    speechEngineRef.current?.setLanguage(lang);
  }, []);

  const handleToggleVision = useCallback(async () => {
    const vision = visionEngineRef.current;
    if (!vision) return;
    if (isVisionActive) {
      vision.stop();
    } else {
      setNotice(null);
      await vision.start();
    }
  }, [isVisionActive]);

  const handleCaptureSnapshotNow = useCallback(() => {
    visionEngineRef.current?.captureFrame('trigger', true);
  }, []);

  const handleAddManualLine = useCallback((text: string) => {
    setSegments((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text,
        timestamp: Date.now(),
        source: 'manual',
      },
    ]);
  }, []);

  const handleLoadDemoScenario = useCallback(() => {
    setSegments(createSampleSegments());
    setPrepDocs((prev) =>
      prev.some((d) => d.id === SAMPLE_PREP_DOC.id) ? prev : [SAMPLE_PREP_DOC, ...prev],
    );
    setUserRole((prev) =>
      prev.trim()
        ? prev
        : '我是该项目的技术负责人，目标是说服评审组先通过 4 周 Web/PWA 原型立项，并打消他们对延迟与视觉成本的顾虑。',
    );
    if (!settings.apiKey.trim() && !hasServerApiKey && !settings.demoMode) {
      setSettings((prev) => ({ ...prev, demoMode: true }));
      setNotice({
        kind: 'info',
        text: '已载入模拟会议场景并自动开启「演示模式」（随时可在右上角设置填入 Gemini API Key 切换真实 Gemini 4 Neon）。',
      });
    } else {
      setNotice({
        kind: 'info',
        text: '已载入模拟评审对话与立项备忘资料，点击「立即提词」或按触发快捷键即可测试！',
      });
    }
  }, [settings.apiKey, settings.demoMode, hasServerApiKey]);

  const handleStopStreaming = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  }, []);

  const handleTriggerCue = useCallback(async () => {
    // Cancel any in-flight stream cleanly so rapid button presses stay ultra-responsive
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setNotice(null);
    setIsStreaming(true);

    // Filter rolling transcript to configured window + include live interim text
    const cutoff = Date.now() - windowMinutes * 60 * 1000;
    const recentSegments = segments.filter((s) => s.timestamp >= cutoff);
    if (interimText.trim()) {
      recentSegments.push({
        id: 'interim-live',
        text: interimText.trim(),
        timestamp: Date.now(),
        source: 'mic',
        speaker: '正在说',
      });
    }

    // Grab an up-to-the-second screen snapshot if screen vision is active
    let framesToSend = [...screenFrames];
    if (visionEngineRef.current?.isActive()) {
      const fresh = visionEngineRef.current.captureFrame('trigger', true);
      if (fresh) {
        framesToSend = [...framesToSend, fresh];
      }
    }
    framesToSend = framesToSend.slice(-settings.visionMaxFrames);

    // Auto-fallback hint if user hasn't configured an API key and demoMode is off
    const effectiveDemo = settings.demoMode;
    const cueId = `cue-${Date.now()}`;
    const placeholder: CueRecord = {
      id: cueId,
      createdAt: Date.now(),
      mode,
      text: '',
      model: effectiveDemo ? `${settings.model} (Demo)` : settings.model,
      thinkingLevel: settings.thinkingLevel,
      ttftMs: null,
      totalMs: null,
      frameCount: framesToSend.length,
      docCount: prepDocs.filter((d) => d.enabled).length,
      isDemo: effectiveDemo,
    };

    setHistory((prev) => [placeholder, ...prev].slice(0, 20));
    setActiveCueId(cueId);

    const startedAt = Date.now();
    let firstTokenMs: number | null = null;

    try {
      await streamTeleprompterCue(
        {
          apiKey: settings.apiKey.trim() || undefined,
          model: settings.model,
          thinkingLevel: settings.thinkingLevel,
          mode,
          demoMode: effectiveDemo,
          userRole,
          replyLanguage: settings.replyLanguage,
          prepDocs,
          transcript: recentSegments,
          customFocus: customFocus.trim() || undefined,
          screenFrames: framesToSend,
        },
        (event) => {
          if (event.type === 'meta') {
            setHistory((prev) =>
              prev.map((item) =>
                item.id === cueId
                  ? {
                      ...item,
                      model: event.model,
                      thinkingLevel: event.thinkingLevel,
                      frameCount: event.frameCount,
                      docCount: event.docCount,
                      isDemo: event.isDemo,
                    }
                  : item,
              ),
            );
          } else if (event.type === 'text') {
            if (firstTokenMs === null) {
              firstTokenMs = Date.now() - startedAt;
            }
            const measuredTtft = firstTokenMs;
            setHistory((prev) =>
              prev.map((item) =>
                item.id === cueId
                  ? {
                      ...item,
                      text: item.text + event.delta,
                      ttftMs: item.ttftMs ?? measuredTtft,
                    }
                  : item,
              ),
            );
          } else if (event.type === 'done') {
            setHistory((prev) =>
              prev.map((item) =>
                item.id === cueId
                  ? {
                      ...item,
                      totalMs: event.totalMs,
                      ttftMs: event.ttftMs ?? item.ttftMs,
                      usage: event.usage,
                    }
                  : item,
              ),
            );
          } else if (event.type === 'error') {
            setNotice({ kind: 'error', text: event.message });
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : '流式请求中断',
        });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsStreaming(false);
      }
    }
  }, [
    windowMinutes,
    segments,
    interimText,
    screenFrames,
    settings,
    mode,
    userRole,
    prepDocs,
    customFocus,
  ]);

  // Global keyboard & Bluetooth HID button listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isRecordingKey) return;
      if (!matchesBinding(e, triggerBinding)) return;

      // Allow plain keys (without modifiers) to work inside inputs only if it's a hardware media/volume key
      const isHardwareOnlyKey =
        triggerBinding.code.startsWith('AudioVolume') ||
        triggerBinding.code.startsWith('Media') ||
        triggerBinding.code === 'PageDown' ||
        triggerBinding.code === 'PageUp';

      const hasModifier = triggerBinding.ctrlKey || triggerBinding.metaKey || triggerBinding.altKey;
      if (!hasModifier && !isHardwareOnlyKey && isEditableTarget(e.target)) {
        return;
      }

      e.preventDefault();

      if (triggerBinding.requireDoubleTap) {
        const now = Date.now();
        if (now - lastTapAtRef.current > 450) {
          lastTapAtRef.current = now;
          return;
        }
        lastTapAtRef.current = 0;
      }

      void handleTriggerCue();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRecordingKey, triggerBinding, handleTriggerCue]);

  // Optional Bluetooth earbud / remote MediaSession hook
  useEffect(() => {
    if (!triggerBinding.enableMediaSession || !('mediaSession' in navigator)) return;
    const triggerFromMedia = () => {
      void handleTriggerCue();
    };
    try {
      navigator.mediaSession.setActionHandler('nexttrack', triggerFromMedia);
    } catch {
      // unsupported on some browsers
    }
    return () => {
      try {
        navigator.mediaSession.setActionHandler('nexttrack', null);
      } catch {
        // ignore
      }
    };
  }, [triggerBinding.enableMediaSession, handleTriggerCue]);

  const activeCue = useMemo(() => {
    if (!activeCueId) return history[0] ?? null;
    return history.find((item) => item.id === activeCueId) ?? history[0] ?? null;
  }, [history, activeCueId]);

  const enabledDocCount = useMemo(
    () => prepDocs.filter((d) => d.enabled).length,
    [prepDocs],
  );

  return (
    <div className="app-shell">
      <TopBar
        isListening={isListening}
        audioLevel={audioLevel}
        speechLang={speechLang}
        onToggleListen={() => void handleToggleListen()}
        onChangeSpeechLang={handleChangeSpeechLang}
        isVisionActive={isVisionActive}
        visionFrameCount={screenFrames.length}
        onToggleVision={() => void handleToggleVision()}
        compactMode={compactMode}
        onToggleCompact={() => setCompactMode((v) => !v)}
        docCount={enabledDocCount}
        onOpenDocs={() => setDocsDrawerOpen(true)}
        triggerLabel={triggerBinding.label}
        onOpenSettings={() => setSettingsDrawerOpen(true)}
        model={settings.model}
        thinkingLevel={settings.thinkingLevel}
        demoMode={settings.demoMode}
      />

      {notice && (
        <div className={`status-strip ${notice.kind === 'info' ? 'is-info' : ''}`} role="status">
          <span>{notice.text}</span>
          <button
            type="button"
            className="status-strip-dismiss"
            onClick={() => setNotice(null)}
            aria-label="关闭提示"
          >
            ✕
          </button>
        </div>
      )}

      <div className={`workspace ${compactMode ? 'is-compact' : ''}`}>
        {!compactMode && (
          <LiveStreamPanel
            segments={segments}
            interimText={interimText}
            windowMinutes={windowMinutes}
            onChangeWindowMinutes={setWindowMinutes}
            onClearTranscript={() => {
              setSegments([]);
              setInterimText('');
            }}
            onAddManualLine={handleAddManualLine}
            onLoadDemoScenario={handleLoadDemoScenario}
            screenFrames={screenFrames}
            isVisionActive={isVisionActive}
            onCaptureSnapshotNow={handleCaptureSnapshotNow}
            onClearFrames={() => setScreenFrames([])}
          />
        )}

        <TeleprompterStage
          mode={mode}
          onChangeMode={setMode}
          customFocus={customFocus}
          onChangeCustomFocus={setCustomFocus}
          isStreaming={isStreaming}
          triggerLabel={triggerBinding.label}
          onTrigger={() => void handleTriggerCue()}
          onStop={handleStopStreaming}
          activeCue={activeCue}
          history={history}
          onSelectHistory={setActiveCueId}
        />
      </div>

      <PrepDocsDrawer
        open={docsDrawerOpen}
        onClose={() => setDocsDrawerOpen(false)}
        userRole={userRole}
        onChangeUserRole={setUserRole}
        docs={prepDocs}
        onAddDoc={(doc) => setPrepDocs((prev) => [doc, ...prev])}
        onToggleDoc={(id) =>
          setPrepDocs((prev) =>
            prev.map((d) => (d.id === id ? { ...d, enabled: !d.enabled } : d)),
          )
        }
        onRemoveDoc={(id) =>
          setPrepDocs((prev) => prev.filter((d) => d.id !== id))
        }
        onError={(msg) => setNotice({ kind: 'error', text: msg })}
      />

      <SettingsDrawer
        open={settingsDrawerOpen}
        onClose={() => setSettingsDrawerOpen(false)}
        hasServerApiKey={hasServerApiKey}
        settings={settings}
        onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        triggerBinding={triggerBinding}
        onUpdateTriggerBinding={setTriggerBinding}
        isRecordingKey={isRecordingKey}
        onSetRecordingKey={setIsRecordingKey}
      />
    </div>
  );
}
