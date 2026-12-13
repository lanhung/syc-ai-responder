import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LiveStreamPanel } from './components/LiveStreamPanel';
import { PrepDocsDrawer } from './components/PrepDocsDrawer';
import {
  SettingsDrawer,
  type AppSettings,
  type SettingsTab,
} from './components/SettingsDrawer';
import { TeleprompterStage, type CueRecord } from './components/TeleprompterStage';
import { TopBar } from './components/TopBar';
import { fetchServerHealth, streamTeleprompterCue } from './core/apiClient';
import {
  createSampleSegments,
  estimateRequestPayloadBytes,
  formatMiB,
  MAX_REQUEST_PAYLOAD_BYTES,
  SAMPLE_PREP_DOC,
} from './core/docLoader';
import { dedupeScreenFrames, ScreenVisionEngine } from './core/screenVision';
import { SpeechEngine, type SpeechLanguage } from './core/speechEngine';
import {
  DEFAULT_TRIGGER_BINDING,
  DoubleTapGate,
  isEditableTarget,
  matchesBinding,
  type TriggerBinding,
} from './core/triggerManager';
import type {
  ModelId,
  PrepDocument,
  PromptMode,
  ScreenFrame,
  TranscriptSegment,
} from './shared/types';

const STORAGE_KEYS = {
  prefs: 'cueflow.prefs.v2',
  trigger: 'cueflow.trigger.v1',
  savedKeys: 'cueflow.keys.v1',
};

const MAX_RETAIN_MS = 15 * 60 * 1000; // Keep at most 15 minutes in memory
const MAX_RETAIN_ITEMS = 200;

const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  deepseekApiKey: '',
  rememberKeysLocally: false,
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'MINIMAL',
  replyLanguage: 'auto',
  visionIntervalMs: 5000,
  visionMaxFrames: 1,
};

interface PersistedPrefs {
  model?: ModelId;
  thinkingLevel?: AppSettings['thinkingLevel'];
  replyLanguage?: AppSettings['replyLanguage'];
  visionIntervalMs?: number;
  visionMaxFrames?: number;
  rememberKeysLocally?: boolean;
  userCustomizedModel?: boolean;
}

function loadInitialSettings(): { settings: AppSettings; userCustomizedModel: boolean } {
  try {
    const rawPrefs = localStorage.getItem(STORAGE_KEYS.prefs);
    const prefs: PersistedPrefs = rawPrefs ? JSON.parse(rawPrefs) : {};
    let geminiApiKey = '';
    let deepseekApiKey = '';

    if (prefs.rememberKeysLocally) {
      const rawKeys = localStorage.getItem(STORAGE_KEYS.savedKeys);
      if (rawKeys) {
        const parsed = JSON.parse(rawKeys) as {
          geminiApiKey?: string;
          deepseekApiKey?: string;
        };
        geminiApiKey = parsed.geminiApiKey || '';
        deepseekApiKey = parsed.deepseekApiKey || '';
      }
    }

    return {
      settings: {
        ...DEFAULT_SETTINGS,
        model: prefs.model || DEFAULT_SETTINGS.model,
        thinkingLevel: prefs.thinkingLevel || DEFAULT_SETTINGS.thinkingLevel,
        replyLanguage: prefs.replyLanguage || DEFAULT_SETTINGS.replyLanguage,
        visionIntervalMs:
          typeof prefs.visionIntervalMs === 'number'
            ? prefs.visionIntervalMs
            : DEFAULT_SETTINGS.visionIntervalMs,
        visionMaxFrames:
          typeof prefs.visionMaxFrames === 'number'
            ? prefs.visionMaxFrames
            : DEFAULT_SETTINGS.visionMaxFrames,
        rememberKeysLocally: Boolean(prefs.rememberKeysLocally),
        geminiApiKey,
        deepseekApiKey,
      },
      userCustomizedModel: Boolean(prefs.userCustomizedModel),
    };
  } catch {
    return { settings: DEFAULT_SETTINGS, userCustomizedModel: false };
  }
}

function loadTriggerBinding(): TriggerBinding {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.trigger);
    if (!raw) return DEFAULT_TRIGGER_BINDING;
    return { ...DEFAULT_TRIGGER_BINDING, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_TRIGGER_BINDING;
  }
}

function pruneSegments(list: TranscriptSegment[]): TranscriptSegment[] {
  const cutoff = Date.now() - MAX_RETAIN_MS;
  const fresh = list.filter((s) => s.timestamp >= cutoff);
  return fresh.length > MAX_RETAIN_ITEMS ? fresh.slice(-MAX_RETAIN_ITEMS) : fresh;
}

interface RealSessionBackup {
  userRole: string;
  prepDocs: PrepDocument[];
  segments: TranscriptSegment[];
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(
    () => loadInitialSettings().settings,
  );
  const [userCustomizedModel, setUserCustomizedModel] = useState<boolean>(
    () => loadInitialSettings().userCustomizedModel,
  );
  const userCustomizedModelRef = useRef(userCustomizedModel);
  useEffect(() => {
    userCustomizedModelRef.current = userCustomizedModel;
  }, [userCustomizedModel]);
  const [triggerBinding, setTriggerBinding] = useState<TriggerBinding>(loadTriggerBinding);

  // Per-session meeting role (never polluted across meetings by demo mode)
  const [userRole, setUserRole] = useState<string>('');

  // Ephemeral demo state — NEVER persisted to localStorage
  const [isDemoMode, setIsDemoMode] = useState(false);
  const realSessionBackupRef = useRef<RealSessionBackup | null>(null);

  const [hasServerGeminiKey, setHasServerGeminiKey] = useState(false);
  const [hasServerDeepSeekKey, setHasServerDeepSeekKey] = useState(false);
  const [maxPayloadBytes, setMaxPayloadBytes] = useState(MAX_REQUEST_PAYLOAD_BYTES);

  const [notice, setNotice] = useState<{
    text: string;
    kind: 'error' | 'info';
    showExitDemo?: boolean;
  } | null>(null);

  // Audio & Speech state
  const [isListening, setIsListening] = useState(false);
  const [speechLang, setSpeechLang] = useState<SpeechLanguage>('zh-CN');
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimText, setInterimText] = useState('');
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [manualDraft, setManualDraft] = useState('');
  const [windowMinutes, setWindowMinutes] = useState(3);

  // Screen Vision state
  const [isVisionActive, setIsVisionActive] = useState(false);
  const [screenFrames, setScreenFrames] = useState<ScreenFrame[]>([]);

  // Prep Docs & Drawers
  const [prepDocs, setPrepDocs] = useState<PrepDocument[]>([]);
  const [docsDrawerOpen, setDocsDrawerOpen] = useState(false);
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('model');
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
  const doubleTapGateRef = useRef(new DoubleTapGate(450));

  // Persist non-secret preferences; only persist keys when user explicitly opts in
  useEffect(() => {
    try {
      const prefs: PersistedPrefs = {
        model: settings.model,
        thinkingLevel: settings.thinkingLevel,
        replyLanguage: settings.replyLanguage,
        visionIntervalMs: settings.visionIntervalMs,
        visionMaxFrames: settings.visionMaxFrames,
        rememberKeysLocally: settings.rememberKeysLocally,
        userCustomizedModel,
      };
      localStorage.setItem(STORAGE_KEYS.prefs, JSON.stringify(prefs));

      if (settings.rememberKeysLocally) {
        localStorage.setItem(
          STORAGE_KEYS.savedKeys,
          JSON.stringify({
            geminiApiKey: settings.geminiApiKey,
            deepseekApiKey: settings.deepseekApiKey,
          }),
        );
      } else {
        localStorage.removeItem(STORAGE_KEYS.savedKeys);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [settings, userCustomizedModel]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.trigger, JSON.stringify(triggerBinding));
    } catch {
      // ignore
    }
  }, [triggerBinding]);

  // Check backend health & sync server default model if user hasn't customized one
  useEffect(() => {
    void fetchServerHealth().then((health) => {
      if (!health) {
        setNotice({
          kind: 'error',
          text: '未能连接到本地 API 代理服务，请确认后端服务已启动。',
        });
        return;
      }
      setHasServerGeminiKey(health.hasServerApiKey);
      setHasServerDeepSeekKey(Boolean(health.hasServerDeepSeekKey));
      if (health.maxPayloadBytes) {
        setMaxPayloadBytes(Math.min(MAX_REQUEST_PAYLOAD_BYTES, health.maxPayloadBytes - 2 * 1024 * 1024));
      }
      if (!userCustomizedModelRef.current && health.defaultModel) {
        const defaultThinking =
          health.defaultModel === 'gemini-3.5-flash-lite' ? 'MINIMAL' : 'LOW';
        setSettings((prev) => ({
          ...prev,
          model: health.defaultModel,
          thinkingLevel: defaultThinking,
        }));
      }
    });
  }, []);

  // Initialize SpeechEngine
  useEffect(() => {
    const engine = new SpeechEngine({
      onFinalSegment: (text) => {
        setSegments((prev) =>
          pruneSegments([
            ...prev,
            {
              id: `mic-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              text,
              timestamp: Date.now(),
              source: 'mic',
            },
          ]),
        );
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

  // Initialize ScreenVisionEngine — ALWAYS clear cached frames on stop!
  useEffect(() => {
    const vision = new ScreenVisionEngine(
      {
        onFrameCaptured: (frame) => {
          setScreenFrames((prev) => [...prev, frame].slice(-4));
        },
        onStateChange: (active, err) => {
          setIsVisionActive(active);
          if (!active) {
            // Guarantees stopped sharing (manual or browser bar) never leaks old screenshots
            setScreenFrames([]);
          }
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
      setScreenFrames([]);
    } else {
      setNotice(null);
      setScreenFrames([]); // Fresh share never inherits previous frames
      await vision.start();
    }
  }, [isVisionActive]);

  const handleCaptureSnapshotNow = useCallback(() => {
    visionEngineRef.current?.captureFrame('trigger', true);
  }, []);

  const handleAddManualLine = useCallback((text: string) => {
    setSegments((prev) =>
      pruneSegments([
        ...prev,
        {
          id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text,
          timestamp: Date.now(),
          source: 'manual',
        },
      ]),
    );
  }, []);

  // Isolated Demo Mode: snapshots real session on enter, restores cleanly on exit
  const handleEnterDemoMode = useCallback(() => {
    if (!isDemoMode) {
      realSessionBackupRef.current = {
        userRole,
        prepDocs,
        segments,
      };
    }
    setIsDemoMode(true);
    setSegments(createSampleSegments());
    setPrepDocs([SAMPLE_PREP_DOC]);
    setUserRole('演示体验角色（退出演示后自动恢复原有设置）');
    setNotice({
      kind: 'info',
      text: '已进入「排版演示模式」（不消耗真实 API Key，不会混入正式会议资料）。点击「立即提词」即可预览排版。',
      showExitDemo: true,
    });
  }, [isDemoMode, userRole, prepDocs, segments]);

  const handleExitDemoMode = useCallback(() => {
    const backup = realSessionBackupRef.current;
    setIsDemoMode(false);
    if (backup) {
      setUserRole(backup.userRole);
      setPrepDocs(backup.prepDocs);
      setSegments(backup.segments);
      realSessionBackupRef.current = null;
    } else {
      setUserRole('');
      setPrepDocs((prev) => prev.filter((d) => d.id !== SAMPLE_PREP_DOC.id));
      setSegments((prev) => prev.filter((s) => s.source !== 'demo'));
    }
    setHistory((prev) => prev.filter((c) => !c.isDemo));
    setNotice(null);
  }, []);

  const handleUpdateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      if (patch.model !== undefined) {
        setUserCustomizedModel(true);
      }
      setSettings((prev) => ({ ...prev, ...patch }));
      // Auto-exit demo mode as soon as user enters a real API key
      if (
        isDemoMode &&
        ((patch.geminiApiKey && patch.geminiApiKey.trim().length > 8) ||
          (patch.deepseekApiKey && patch.deepseekApiKey.trim().length > 8))
      ) {
        handleExitDemoMode();
      }
    },
    [isDemoMode, handleExitDemoMode],
  );

  const handleStopStreaming = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);

    // Finalize or drop empty aborted placeholder so UI never hangs on "思考中..."
    setHistory((prev) => {
      const next: CueRecord[] = [];
      for (const item of prev) {
        if (item.status === 'streaming') {
          if (item.text.trim()) {
            next.push({ ...item, status: 'aborted' });
          }
          // Empty canceled placeholder is removed cleanly
        } else {
          next.push(item);
        }
      }
      return next;
    });
  }, []);

  const handleTriggerCue = useCallback(async () => {
    // End-to-end browser-side timer starts immediately on press (before screen snapshot or fetch)
    const pressStartedAt = performance.now();

    // Cancel any previous in-flight stream and clean up empty placeholder
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    // If user typed a question in the manual box without hitting Enter yet, commit it once
    let workingSegments = segments;
    const pendingDraft = manualDraft.trim();
    if (pendingDraft) {
      const committed: TranscriptSegment = {
        id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: pendingDraft,
        timestamp: Date.now(),
        source: 'manual',
      };
      workingSegments = pruneSegments([...segments, committed]);
      setSegments(workingSegments);
      setManualDraft('');
    }

    // Filter recent rolling transcript window + live interim text
    const cutoff = Date.now() - windowMinutes * 60 * 1000;
    const recentSegments = workingSegments.filter((s) => s.timestamp >= cutoff);
    if (interimText.trim()) {
      recentSegments.push({
        id: 'interim-live',
        text: interimText.trim(),
        timestamp: Date.now(),
        source: 'mic',
        speaker: '正在说',
      });
    }

    // Strictly include screen frames ONLY while sharing is actively live, and deduplicate
    let framesToSend: ScreenFrame[] = [];
    if (visionEngineRef.current?.isActive()) {
      const fresh = visionEngineRef.current.captureFrame('trigger', true);
      const combined = fresh ? [...screenFrames, fresh] : [...screenFrames];
      framesToSend = dedupeScreenFrames(combined, settings.visionMaxFrames);
    }

    // Filter out disabled docs BEFORE encoding / sending to backend
    const enabledDocs = prepDocs.filter((d) => d.enabled);

    // Pre-submit encoded payload size guard (avoids hitting 413 HTML errors)
    const estBytes = estimateRequestPayloadBytes(enabledDocs, recentSegments, framesToSend);
    if (estBytes > maxPayloadBytes) {
      abortRef.current = null;
      setNotice({
        kind: 'error',
        text: `本次请求总大小约 ${formatMiB(estBytes)}，超过传输上限（${formatMiB(maxPayloadBytes)}）。请在「会议资料」中取消勾选部分大文件或减少截屏帧数后重试。`,
      });
      return;
    }

    setNotice((prev) => (prev?.showExitDemo ? prev : null));
    setIsStreaming(true);

    const cueId = `cue-${Date.now()}`;
    const placeholder: CueRecord = {
      id: cueId,
      createdAt: Date.now(),
      mode,
      status: 'streaming',
      text: '',
      model: isDemoMode ? `${settings.model} (演示排版)` : settings.model,
      thinkingLevel: settings.model === 'deepseek-chat' ? 'OFF' : settings.thinkingLevel,
      ttftMs: null,
      totalMs: null,
      frameCount: framesToSend.length,
      docCount: enabledDocs.length,
      isDemo: isDemoMode,
    };

    // Clean any stale empty streaming item before prepending the new one
    setHistory((prev) => [
      placeholder,
      ...prev.filter((item) => !(item.status === 'streaming' && !item.text.trim())),
    ].slice(0, 20));
    setActiveCueId(cueId);

    const activeApiKey =
      settings.model === 'deepseek-chat'
        ? settings.deepseekApiKey.trim() || undefined
        : settings.geminiApiKey.trim() || undefined;

    let browserTtftMs: number | null = null;
    let receivedAnyText = false;
    let encounteredError: string | null = null;

    try {
      await streamTeleprompterCue(
        {
          apiKey: activeApiKey,
          model: settings.model,
          thinkingLevel: settings.thinkingLevel,
          mode,
          demoMode: isDemoMode,
          userRole,
          replyLanguage: settings.replyLanguage,
          prepDocs: enabledDocs,
          transcript: recentSegments,
          customFocus: customFocus.trim() || undefined,
          screenFrames: framesToSend,
        },
        (event) => {
          if (controller.signal.aborted) return;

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
                      note: event.note,
                    }
                  : item,
              ),
            );
          } else if (event.type === 'text') {
            if (!receivedAnyText) {
              receivedAnyText = true;
              browserTtftMs = Math.round(performance.now() - pressStartedAt);
            }
            const measuredTtft = browserTtftMs;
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
            const browserTotalMs = Math.round(performance.now() - pressStartedAt);
            setHistory((prev) =>
              prev.map((item) =>
                item.id === cueId
                  ? {
                      ...item,
                      status: item.text.trim() ? 'done' : 'empty',
                      // Always keep browser-measured end-to-end TTFT & total duration
                      ttftMs: browserTtftMs ?? item.ttftMs,
                      totalMs: browserTotalMs,
                      usage: event.usage,
                    }
                  : item,
              ),
            );
          } else if (event.type === 'error') {
            encounteredError = event.message;
            setNotice({ kind: 'error', text: event.message });
          }
        },
        controller.signal,
      );

      // Finalize error state cleanly: if no text arrived and we had a previous valid cue, stay on it
      if (encounteredError && !controller.signal.aborted) {
        const errMsg = encounteredError;
        setHistory((prev) => {
          const target = prev.find((i) => i.id === cueId);
          if (target && !target.text.trim()) {
            const others = prev.filter((i) => i.id !== cueId);
            if (others.length > 0) {
              setActiveCueId(others[0].id);
              return others;
            }
            return prev.map((i) =>
              i.id === cueId ? { ...i, status: 'error', errorMessage: errMsg } : i,
            );
          }
          return prev.map((i) =>
            i.id === cueId ? { ...i, status: 'aborted', errorMessage: errMsg } : i,
          );
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setHistory((prev) => {
          const target = prev.find((i) => i.id === cueId);
          if (target && !target.text.trim()) {
            const others = prev.filter((i) => i.id !== cueId);
            if (others.length > 0) setActiveCueId(others[0].id);
            return others;
          }
          return prev.map((i) => (i.id === cueId ? { ...i, status: 'aborted' } : i));
        });
      } else {
        const msg = err instanceof Error ? err.message : '流式请求中断';
        setNotice({ kind: 'error', text: msg });
        setHistory((prev) => {
          const others = prev.filter((i) => i.id !== cueId);
          if (others.length > 0 && !receivedAnyText) {
            setActiveCueId(others[0].id);
            return others;
          }
          return prev.map((i) =>
            i.id === cueId
              ? { ...i, status: receivedAnyText ? 'aborted' : 'error', errorMessage: msg }
              : i,
          );
        });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsStreaming(false);
      }
    }
  }, [
    segments,
    manualDraft,
    windowMinutes,
    interimText,
    screenFrames,
    settings,
    prepDocs,
    maxPayloadBytes,
    mode,
    isDemoMode,
    userRole,
    customFocus,
  ]);

  // Global keyboard & Bluetooth HID button listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Pause trigger hotkey when drawers are open, while recording a key, or on key-hold repeat
      if (isRecordingKey || docsDrawerOpen || settingsDrawerOpen || e.repeat) return;
      if (!matchesBinding(e, triggerBinding)) return;

      const isHardwareOnlyKey =
        triggerBinding.code.startsWith('AudioVolume') ||
        triggerBinding.code.startsWith('Media') ||
        triggerBinding.code === 'PageDown' ||
        triggerBinding.code === 'PageUp';

      const hasModifier =
        triggerBinding.ctrlKey || triggerBinding.metaKey || triggerBinding.altKey;

      if (!hasModifier && !isHardwareOnlyKey && isEditableTarget(e.target)) {
        return;
      }

      e.preventDefault();

      if (!doubleTapGateRef.current.shouldFire(triggerBinding.requireDoubleTap)) {
        return;
      }

      void handleTriggerCue();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRecordingKey, docsDrawerOpen, settingsDrawerOpen, triggerBinding, handleTriggerCue]);

  // Bluetooth MediaSession shares the exact same DoubleTapGate and drawer pause guard
  useEffect(() => {
    if (!triggerBinding.enableMediaSession || !('mediaSession' in navigator)) return;
    const triggerFromMedia = () => {
      if (isRecordingKey || docsDrawerOpen || settingsDrawerOpen) return;
      if (!doubleTapGateRef.current.shouldFire(triggerBinding.requireDoubleTap)) return;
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
  }, [
    triggerBinding.enableMediaSession,
    triggerBinding.requireDoubleTap,
    isRecordingKey,
    docsDrawerOpen,
    settingsDrawerOpen,
    handleTriggerCue,
  ]);

  const activeCue = useMemo(() => {
    if (!activeCueId) return history[0] ?? null;
    return history.find((item) => item.id === activeCueId) ?? history[0] ?? null;
  }, [history, activeCueId]);

  const enabledDocCount = useMemo(
    () => prepDocs.filter((d) => d.enabled).length,
    [prepDocs],
  );

  const openSettingsTab = useCallback((tab: SettingsTab) => {
    setSettingsTab(tab);
    setSettingsDrawerOpen(true);
  }, []);

  return (
    <div className={`app-shell ${compactMode ? 'is-compact-shell' : ''}`}>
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
        onOpenSettings={openSettingsTab}
        model={settings.model}
        thinkingLevel={settings.thinkingLevel}
        demoMode={isDemoMode}
      />

      {notice && (
        <div
          className={`status-strip ${notice.kind === 'info' ? 'is-info' : ''}`}
          role="status"
        >
          <span>{notice.text}</span>
          <div className="status-strip-actions">
            {notice.showExitDemo && (
              <button
                id="btn-exit-demo"
                type="button"
                className="status-action-btn"
                onClick={handleExitDemoMode}
              >
                退出演示模式
              </button>
            )}
            <button
              type="button"
              className="status-strip-dismiss"
              onClick={() => setNotice(null)}
              aria-label="关闭提示"
            >
              ✕
            </button>
          </div>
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
            manualDraft={manualDraft}
            onChangeManualDraft={setManualDraft}
            onAddManualLine={handleAddManualLine}
            onEnterDemoMode={handleEnterDemoMode}
            isDemoMode={isDemoMode}
            screenFrames={screenFrames}
            isVisionActive={isVisionActive}
            onCaptureSnapshotNow={handleCaptureSnapshotNow}
            onClearFrames={() => setScreenFrames([])}
          />
        )}

        <TeleprompterStage
          compactMode={compactMode}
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
        maxPayloadBytes={maxPayloadBytes}
        onAddDoc={(doc) => setPrepDocs((prev) => [doc, ...prev])}
        onToggleDoc={(id) =>
          setPrepDocs((prev) =>
            prev.map((d) => (d.id === id ? { ...d, enabled: !d.enabled } : d)),
          )
        }
        onRemoveDoc={(id) => setPrepDocs((prev) => prev.filter((d) => d.id !== id))}
        onError={(msg) => setNotice({ kind: 'error', text: msg })}
      />

      <SettingsDrawer
        open={settingsDrawerOpen}
        activeTab={settingsTab}
        onChangeTab={setSettingsTab}
        onClose={() => setSettingsDrawerOpen(false)}
        hasServerGeminiKey={hasServerGeminiKey}
        hasServerDeepSeekKey={hasServerDeepSeekKey}
        isDemoMode={isDemoMode}
        onEnterDemoMode={handleEnterDemoMode}
        onExitDemoMode={handleExitDemoMode}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        triggerBinding={triggerBinding}
        onUpdateTriggerBinding={setTriggerBinding}
        isRecordingKey={isRecordingKey}
        onSetRecordingKey={setIsRecordingKey}
      />
    </div>
  );
}
