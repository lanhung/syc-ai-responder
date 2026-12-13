import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { LiveStreamPanel } from './components/LiveStreamPanel';
import { PrepDocsDrawer } from './components/PrepDocsDrawer';
import {
  SettingsDrawer,
  type AppSettings,
  type SettingsTab,
} from './components/SettingsDrawer';
import { TeleprompterStage } from './components/TeleprompterStage';
import { TopBar } from './components/TopBar';
import {
  fetchServerHealth,
  serializeAndMeasureRequest,
  streamTeleprompterCueJson,
} from './core/apiClient';
import { cueReducer, INITIAL_CUE_STATE } from './core/cueReducer';
import {
  createSampleSegments,
  formatMiB,
  MAX_REQUEST_PAYLOAD_BYTES,
  SAMPLE_PREP_DOC,
} from './core/docLoader';
import { dedupeScreenFrames, ScreenVisionEngine } from './core/screenVision';
import {
  SpeechEngine,
  type SpeechLanguage,
  type SpeechStatus,
} from './core/speechEngine';
import {
  DEFAULT_TRIGGER_BINDING,
  DoubleTapGate,
  isEditableTarget,
  matchesBinding,
  type TriggerBinding,
} from './core/triggerManager';
import {
  DEFAULT_MODEL_ID,
  getModelSpec,
  normalizeModelId,
  normalizeThinkingLevel,
} from './shared/models';
import type {
  ModelId,
  PrepDocument,
  PromptMode,
  RespondRequest,
  ScreenFrame,
  TranscriptSegment,
} from './shared/types';

const STORAGE_KEYS = {
  prefs: 'cueflow.prefs.v2',
  trigger: 'cueflow.trigger.v1',
  savedKeys: 'cueflow.keys.v1',
  legacySettings: 'cueflow.settings.v1',
  legacyRole: 'cueflow.role.v1',
};

const MAX_RETAIN_MS = 15 * 60 * 1000;
const MAX_RETAIN_ITEMS = 200;

const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  deepseekApiKey: '',
  rememberKeysLocally: false,
  model: DEFAULT_MODEL_ID,
  thinkingLevel: getModelSpec(DEFAULT_MODEL_ID).defaultThinkingLevel,
  replyLanguage: 'auto',
  visionIntervalMs: 5000,
  visionMaxFrames: 1,
};

interface PersistedPrefs {
  model?: string;
  thinkingLevel?: AppSettings['thinkingLevel'];
  replyLanguage?: AppSettings['replyLanguage'];
  visionIntervalMs?: number;
  visionMaxFrames?: number;
  rememberKeysLocally?: boolean;
  userCustomizedModel?: boolean;
}

function loadInitialSettings(): { settings: AppSettings; userCustomizedModel: boolean } {
  try {
    // One-time cleanup of legacy v1 keys that previously persisted plaintext API key & demo role
    localStorage.removeItem(STORAGE_KEYS.legacySettings);
    localStorage.removeItem(STORAGE_KEYS.legacyRole);

    const rawPrefs = localStorage.getItem(STORAGE_KEYS.prefs);
    const prefs: PersistedPrefs = rawPrefs ? JSON.parse(rawPrefs) : {};
    const normalizedModel = normalizeModelId(prefs.model);
    const normalizedThinking = normalizeThinkingLevel(normalizedModel, prefs.thinkingLevel);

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
        model: normalizedModel,
        thinkingLevel: normalizedThinking,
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
  manualDraft: string;
  customFocus: string;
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
  const [userRole, setUserRole] = useState<string>('');

  // Ephemeral demo state — completely isolated from real meeting fields & never persisted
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

  // Audio & Speech state (single recognition path, race-safe status)
  const [speechStatus, setSpeechStatus] = useState<SpeechStatus>('idle');
  const [speechLang, setSpeechLang] = useState<SpeechLanguage>('zh-CN');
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

  // Teleprompter Stage state managed by single pure reducer
  const [mode, setMode] = useState<PromptMode>('reply');
  const [customFocus, setCustomFocus] = useState('');
  const [cueState, dispatchCue] = useReducer(cueReducer, INITIAL_CUE_STATE);

  // Engine refs
  const speechEngineRef = useRef<SpeechEngine | null>(null);
  const visionEngineRef = useRef<ScreenVisionEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const doubleTapGateRef = useRef(new DoubleTapGate(450));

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
        setMaxPayloadBytes(
          Math.min(MAX_REQUEST_PAYLOAD_BYTES, health.maxPayloadBytes - 2 * 1024 * 1024),
        );
      }
      if (!userCustomizedModelRef.current && health.defaultModel) {
        const nextModel: ModelId = normalizeModelId(health.defaultModel);
        setSettings((prev) => ({
          ...prev,
          model: nextModel,
          thinkingLevel: normalizeThinkingLevel(nextModel, undefined),
        }));
      }
    });
  }, []);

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
      onStateChange: (status, err) => {
        setSpeechStatus(status);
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

  useEffect(() => {
    const vision = new ScreenVisionEngine(
      {
        onFrameCaptured: (frame) => {
          setScreenFrames((prev) => [...prev, frame].slice(-4));
        },
        onStateChange: (active, err) => {
          setIsVisionActive(active);
          if (!active) {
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

  const cancelInFlightRequest = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    dispatchCue({ type: 'ABORT' });
  }, []);

  const handleToggleListen = useCallback(() => {
    const engine = speechEngineRef.current;
    if (!engine) return;
    // If already starting or listening, stop cleanly (prevents double-start races)
    if (engine.getStatus() !== 'idle') {
      engine.stop();
      return;
    }
    setNotice(null);
    engine.setLanguage(speechLang);
    engine.start();
  }, [speechLang]);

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
      setScreenFrames([]);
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

  // Strict Demo Isolation: cancels active stream & isolates draft, focus, role, docs, segments
  const handleEnterDemoMode = useCallback(() => {
    cancelInFlightRequest();
    if (!isDemoMode) {
      realSessionBackupRef.current = {
        userRole,
        prepDocs,
        segments,
        manualDraft,
        customFocus,
      };
    }
    setIsDemoMode(true);
    setSegments(createSampleSegments());
    setPrepDocs([SAMPLE_PREP_DOC]);
    setUserRole('演示体验角色（退出演示后自动恢复原有设置）');
    setManualDraft('');
    setCustomFocus('');
    setNotice({
      kind: 'info',
      text: '已进入「排版演示模式」（不带真实密钥与截屏，不会混入正式会议资料）。',
      showExitDemo: true,
    });
  }, [cancelInFlightRequest, isDemoMode, userRole, prepDocs, segments, manualDraft, customFocus]);

  const handleExitDemoMode = useCallback(() => {
    cancelInFlightRequest();
    const backup = realSessionBackupRef.current;
    setIsDemoMode(false);
    if (backup) {
      setUserRole(backup.userRole);
      setPrepDocs(backup.prepDocs);
      setSegments(backup.segments);
      setManualDraft(backup.manualDraft);
      setCustomFocus(backup.customFocus);
      realSessionBackupRef.current = null;
    } else {
      setUserRole('');
      setPrepDocs((prev) => prev.filter((d) => d.id !== SAMPLE_PREP_DOC.id));
      setSegments((prev) => prev.filter((s) => s.source !== 'demo'));
      setManualDraft('');
      setCustomFocus('');
    }
    dispatchCue({ type: 'CLEAR_DEMO' });
    setNotice(null);
  }, [cancelInFlightRequest]);

  const handleUpdateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      if (patch.model !== undefined) {
        setUserCustomizedModel(true);
      }
      setSettings((prev) => ({ ...prev, ...patch }));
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

  const handleTriggerCue = useCallback(async () => {
    const pressStartedAt = performance.now();

    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    const controller = new AbortController();
    abortRef.current = controller;

    // Commit any uncommitted manual draft once into the active stream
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

    const cutoff = Date.now() - windowMinutes * 60 * 1000;
    const recentSegments = workingSegments.filter((s) => s.timestamp >= cutoff);
    if (!isDemoMode && interimText.trim()) {
      recentSegments.push({
        id: 'interim-live',
        text: interimText.trim(),
        timestamp: Date.now(),
        source: 'mic',
        speaker: '正在说',
      });
    }

    const spec = getModelSpec(settings.model);
    let requestPayload: RespondRequest;
    let localNote: string | undefined;

    if (isDemoMode) {
      // Strictly demo-only payload: NEVER attach real API keys, real screen frames, or non-demo metadata
      const demoDocs = prepDocs.filter((d) => d.enabled);
      requestPayload = {
        model: settings.model,
        thinkingLevel: settings.thinkingLevel,
        mode,
        demoMode: true,
        replyLanguage: settings.replyLanguage,
        prepDocs: demoDocs,
        transcript: recentSegments,
        screenFrames: [],
      };
    } else {
      const enabledDocs = prepDocs.filter((d) => d.enabled);
      let docsToSend = enabledDocs;
      let framesToSend: ScreenFrame[] = [];

      if (spec.supportsMultimodal) {
        if (visionEngineRef.current?.isActive()) {
          const fresh = visionEngineRef.current.captureFrame('trigger', true);
          const combined = fresh ? [...screenFrames, fresh] : [...screenFrames];
          framesToSend = dedupeScreenFrames(combined, settings.visionMaxFrames);
        }
      } else {
        // Pure-text model: filter binary docs & skip screen capture directly in the browser
        const skippedParts: string[] = [];
        docsToSend = enabledDocs.filter((d) => Boolean(d.textContent));
        const skippedBinary = enabledDocs.length - docsToSend.length;
        if (visionEngineRef.current?.isActive()) {
          skippedParts.push('共享屏幕画面');
        }
        if (skippedBinary > 0) {
          skippedParts.push(`${skippedBinary} 份非文本附件`);
        }
        if (skippedParts.length > 0) {
          localNote = `${spec.shortLabel} 当前仅发送纯文本，浏览器端已自动跳过 ${skippedParts.join('、')}（需看图/PDF 请切换 Gemini）。`;
        }
      }

      const activeApiKey =
        spec.provider === 'deepseek'
          ? settings.deepseekApiKey.trim() || undefined
          : settings.geminiApiKey.trim() || undefined;

      requestPayload = {
        apiKey: activeApiKey,
        model: settings.model,
        thinkingLevel: settings.thinkingLevel,
        mode,
        demoMode: false,
        userRole,
        replyLanguage: settings.replyLanguage,
        prepDocs: docsToSend,
        transcript: recentSegments,
        customFocus: customFocus.trim() || undefined,
        screenFrames: framesToSend,
      };
    }

    // Single-pass JSON serialization + exact UTF-8 byte check (catches dense newline escaping accurately)
    const { bodyJson, byteLength } = serializeAndMeasureRequest(requestPayload);
    if (byteLength > maxPayloadBytes) {
      abortRef.current = null;
      setNotice({
        kind: 'error',
        text: `本次请求序列化后为 ${formatMiB(byteLength)}，超过传输上限（${formatMiB(maxPayloadBytes)}）。请在「会议资料」中取消勾选部分大文件或减少截屏帧数后重试。`,
      });
      return;
    }

    setNotice((prev) => (prev?.showExitDemo ? prev : null));

    const cueId = `cue-${Date.now()}`;
    dispatchCue({
      type: 'START',
      cue: {
        id: cueId,
        createdAt: Date.now(),
        mode,
        status: 'streaming',
        text: '',
        note: localNote,
        model: isDemoMode ? `${settings.model} (演示排版)` : settings.model,
        thinkingLevel: spec.supportsThinkingLevel ? settings.thinkingLevel : 'OFF',
        ttftMs: null,
        totalMs: null,
        frameCount: requestPayload.screenFrames.length,
        docCount: requestPayload.prepDocs.length,
        isDemo: isDemoMode,
      },
    });

    let browserTtftMs: number | null = null;

    try {
      await streamTeleprompterCueJson(
        bodyJson,
        (event) => {
          if (controller.signal.aborted) return;

          if (event.type === 'meta') {
            dispatchCue({
              type: 'META',
              id: cueId,
              model: event.model,
              thinkingLevel: event.thinkingLevel,
              frameCount: event.frameCount,
              docCount: event.docCount,
              isDemo: event.isDemo,
              note: event.note || localNote,
            });
          } else if (event.type === 'text') {
            if (browserTtftMs === null && event.delta.trim().length > 0) {
              browserTtftMs = Math.round(performance.now() - pressStartedAt);
            }
            dispatchCue({
              type: 'DELTA',
              id: cueId,
              delta: event.delta,
              ttftMs: browserTtftMs,
            });
          } else if (event.type === 'done') {
            dispatchCue({
              type: 'DONE',
              id: cueId,
              ttftMs: browserTtftMs,
              totalMs: Math.round(performance.now() - pressStartedAt),
              truncated: event.truncated,
              usage: event.usage,
            });
          } else if (event.type === 'error') {
            setNotice({ kind: 'error', text: event.message });
            dispatchCue({ type: 'ERROR', id: cueId, message: event.message });
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        dispatchCue({ type: 'ABORT', id: cueId });
      } else {
        const msg = err instanceof Error ? err.message : '流式请求中断';
        setNotice({ kind: 'error', text: msg });
        dispatchCue({ type: 'ERROR', id: cueId, message: msg });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [
    segments,
    manualDraft,
    windowMinutes,
    isDemoMode,
    interimText,
    settings,
    prepDocs,
    mode,
    screenFrames,
    userRole,
    customFocus,
    maxPayloadBytes,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
    if (!cueState.activeCueId) return cueState.history[0] ?? null;
    return (
      cueState.history.find((item) => item.id === cueState.activeCueId) ??
      cueState.history[0] ??
      null
    );
  }, [cueState.history, cueState.activeCueId]);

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
        speechStatus={speechStatus}
        speechLang={speechLang}
        onToggleListen={handleToggleListen}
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
        onExitDemoMode={handleExitDemoMode}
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
          isStreaming={cueState.isStreaming}
          triggerLabel={triggerBinding.label}
          onTrigger={() => void handleTriggerCue()}
          onStop={cancelInFlightRequest}
          activeCue={activeCue}
          history={cueState.history}
          onSelectHistory={(id) => dispatchCue({ type: 'SELECT', id })}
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
