import { Check, ChevronDown, ChevronUp, Copy, Minus, Plus, Square, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { parseTeleprompterMarkdown } from '../core/apiClient';
import type { PromptMode } from '../shared/types';

export type CueStatus = 'streaming' | 'done' | 'aborted' | 'error' | 'empty';

export interface CueRecord {
  id: string;
  createdAt: number;
  mode: PromptMode;
  status: CueStatus;
  text: string;
  errorMessage?: string;
  note?: string;
  model: string;
  thinkingLevel: string;
  /** End-to-end browser-measured TTFT starting from button/key press */
  ttftMs: number | null;
  /** End-to-end browser-measured total duration starting from button/key press */
  totalMs: number | null;
  frameCount: number;
  docCount: number;
  isDemo: boolean;
  usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
}

interface TeleprompterStageProps {
  compactMode: boolean;
  mode: PromptMode;
  onChangeMode: (mode: PromptMode) => void;
  customFocus: string;
  onChangeCustomFocus: (v: string) => void;
  isStreaming: boolean;
  triggerLabel: string;
  onTrigger: () => void;
  onStop: () => void;
  activeCue: CueRecord | null;
  history: CueRecord[];
  onSelectHistory: (id: string) => void;
}

const MODE_LABELS: Array<{ id: PromptMode; label: string }> = [
  { id: 'reply', label: '直接接话' },
  { id: 'deepen', label: '深入补充' },
  { id: 'question', label: '巧妙反问' },
  { id: 'recap', label: '总结对齐' },
];

function renderInlineFormatting(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={idx} className="inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function TeleprompterStage({
  compactMode,
  mode,
  onChangeMode,
  customFocus,
  onChangeCustomFocus,
  isStreaming,
  triggerLabel,
  onTrigger,
  onStop,
  activeCue,
  history,
  onSelectHistory,
}: TeleprompterStageProps) {
  const [fontSize, setFontSize] = useState(19);
  const [copied, setCopied] = useState(false);
  const [showCompactGrounding, setShowCompactGrounding] = useState(false);

  const activeText = activeCue?.text ?? '';
  const parsed = useMemo(
    () => (activeText ? parseTeleprompterMarkdown(activeText) : null),
    [activeText],
  );

  const isActiveStreaming = activeCue?.status === 'streaming';
  const effectiveFontSize = compactMode ? Math.min(fontSize, 17) : fontSize;

  const handleCopy = async () => {
    if (!activeCue?.text) return;
    try {
      await navigator.clipboard.writeText(activeCue.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <main className={`stage-panel ${compactMode ? 'is-compact' : ''}`} aria-label="AI 实时提词主舞台">
      <div className="stage-toolbar">
        {compactMode ? (
          <select
            id="select-compact-mode"
            aria-label="提词模式"
            className="mini-select"
            value={mode}
            onChange={(e) => onChangeMode(e.target.value as PromptMode)}
          >
            {MODE_LABELS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        ) : (
          <div className="mode-tabs" role="tablist" aria-label="提词模式">
            {MODE_LABELS.map((item) => (
              <button
                key={item.id}
                id={`tab-mode-${item.id}`}
                type="button"
                role="tab"
                aria-selected={mode === item.id}
                className={`mode-tab ${mode === item.id ? 'is-active' : ''}`}
                onClick={() => onChangeMode(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        <div className="stage-toolbar-right">
          {compactMode && activeCue?.ttftMs !== null && activeCue?.ttftMs !== undefined && (
            <span className="compact-latency">
              {(activeCue.ttftMs / 1000).toFixed(2)}s
            </span>
          )}
          <button
            id="btn-trigger-cue"
            type="button"
            className={`trigger-cta ${isStreaming ? 'is-streaming' : ''}`}
            onClick={isStreaming ? onStop : onTrigger}
          >
            {isStreaming ? (
              <>
                <Square size={14} fill="currentColor" />
                <span>停止</span>
              </>
            ) : (
              <>
                <Zap size={15} fill="currentColor" />
                <span>立即提词</span>
                {!compactMode && <span className="trigger-kbd">{triggerLabel}</span>}
              </>
            )}
          </button>
        </div>
      </div>

      {!compactMode && (
        <div className="focus-row">
          <input
            id="input-custom-focus"
            type="text"
            className="focus-input"
            value={customFocus}
            onChange={(e) => onChangeCustomFocus(e.target.value)}
            placeholder="可选补充指向（例如：强调我们的口径边界 / 帮我婉拒加需求）…"
          />
          <div className="font-controls">
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setFontSize((s) => Math.max(15, s - 2))}
              title="缩小提词字号"
            >
              <Minus size={13} />
            </button>
            <span className="doc-meta">{fontSize}px</span>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setFontSize((s) => Math.min(28, s + 2))}
              title="放大提词字号"
            >
              <Plus size={13} />
            </button>
            {activeCue?.text && (
              <button
                type="button"
                className="ghost-btn"
                onClick={handleCopy}
                title="复制提词文本"
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>{copied ? '已复制' : '复制'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="cue-viewport">
        {!activeCue ? (
          <div className="cue-empty">
            <h2 className="cue-empty-title">按下提词键，先看到能直接说出口的第一句话</h2>
            <p className="cue-empty-desc">
              CueFlow 会结合预载会议资料、最近对话与共享屏幕（若开启），流式给出有依据的极简口语开头与要点。
            </p>
            <div className="cue-shortcuts-hint">
              <span className="hint-chip">触发键：{triggerLabel}</span>
              <span className="hint-chip">默认极速首字 ~0.4s</span>
              <span className="hint-chip">仅页面获焦时响应普通快捷键</span>
            </div>
          </div>
        ) : (
          <div className="cue-content" style={{ fontSize: `${effectiveFontSize}px` }}>
            {activeCue.note && (
              <div className="cue-inline-badge is-info">{activeCue.note}</div>
            )}

            {activeCue.status === 'aborted' && (
              <div className="cue-inline-badge is-warn">已停止生成（以下内容未完整）</div>
            )}

            {activeCue.status === 'error' && !activeCue.text && (
              <div className="cue-state-card is-error">
                <div className="cue-section-label">本次提词失败</div>
                <div>{activeCue.errorMessage || '请求失败，请检查模型配置或网络后重试。'}</div>
              </div>
            )}

            {activeCue.status === 'empty' && !activeCue.text && (
              <div className="cue-state-card">
                <div className="cue-section-label">未收到有效回复</div>
                <div>模型返回了空内容，请补充一句对话或再次触发提词。</div>
              </div>
            )}

            {activeCue.status === 'streaming' && !activeCue.text && (
              <div className="cue-raw-fallback">
                正在结合会议资料与实时上下文生成提词…
                <span className="streaming-caret" />
              </div>
            )}

            {activeCue.text && parsed && parsed.isReliableStructured ? (
              <>
                {parsed.leadIn && (
                  <section>
                    {!compactMode && (
                      <div className="cue-section-label">立刻开口 · SPOKEN LEAD-IN</div>
                    )}
                    <div className="cue-lead">
                      {renderInlineFormatting(parsed.leadIn)}
                      {isActiveStreaming && parsed.bullets.length === 0 && (
                        <span className="streaming-caret" />
                      )}
                    </div>
                  </section>
                )}

                {parsed.bullets.length > 0 && (
                  <section>
                    {!compactMode && (
                      <div className="cue-section-label">核心要点 · KEY POINTS</div>
                    )}
                    <ul className="cue-bullets">
                      {(compactMode ? parsed.bullets.slice(0, 2) : parsed.bullets).map(
                        (b, idx, arr) => (
                          <li key={idx} className="cue-bullet-item">
                            <span className="cue-bullet-dot" aria-hidden="true" />
                            <span>
                              {renderInlineFormatting(b)}
                              {isActiveStreaming &&
                                parsed.grounding.length === 0 &&
                                idx === arr.length - 1 && (
                                  <span className="streaming-caret" />
                                )}
                            </span>
                          </li>
                        ),
                      )}
                    </ul>
                  </section>
                )}

                {parsed.grounding.length > 0 && (
                  <section>
                    {compactMode ? (
                      <>
                        <button
                          type="button"
                          className="ghost-btn"
                          onClick={() => setShowCompactGrounding((v) => !v)}
                        >
                          {showCompactGrounding ? (
                            <ChevronUp size={13} />
                          ) : (
                            <ChevronDown size={13} />
                          )}
                          <span>资料依据（{parsed.grounding.length}）</span>
                        </button>
                        {showCompactGrounding && (
                          <div className="cue-grounding" style={{ marginTop: 6 }}>
                            <ul>
                              {parsed.grounding.map((g, idx) => (
                                <li key={idx}>{renderInlineFormatting(g)}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="cue-section-label">资料 / 屏幕依据 · GROUNDING</div>
                        <div className="cue-grounding">
                          <ul>
                            {parsed.grounding.map((g, idx) => (
                              <li key={idx}>
                                {renderInlineFormatting(g)}
                                {isActiveStreaming && idx === parsed.grounding.length - 1 && (
                                  <span className="streaming-caret" />
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </>
                    )}
                  </section>
                )}
              </>
            ) : activeCue.text ? (
              <div className="cue-raw-fallback">
                {renderInlineFormatting(activeCue.text)}
                {isActiveStreaming && <span className="streaming-caret" />}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {!compactMode && (
        <footer className="stage-footer">
          <div className="telemetry-row">
            {activeCue ? (
              <>
                <span>{activeCue.model}</span>
                {activeCue.ttftMs !== null && (
                  <span className="telemetry-highlight">
                    首字 {(activeCue.ttftMs / 1000).toFixed(2)}s
                  </span>
                )}
                {activeCue.totalMs !== null && (
                  <span>共 {(activeCue.totalMs / 1000).toFixed(2)}s</span>
                )}
                {activeCue.docCount > 0 && <span>资料 {activeCue.docCount} 份</span>}
                {activeCue.frameCount > 0 && <span>截屏 {activeCue.frameCount} 帧</span>}
                {!activeCue.isDemo && activeCue.usage?.cachedTokens ? (
                  <span className="telemetry-highlight">
                    缓存命中 {activeCue.usage.cachedTokens} tok
                  </span>
                ) : null}
              </>
            ) : (
              <span>就绪 · 首字耗时从按下提词键起全程计时</span>
            )}
          </div>

          {history.length > 1 && (
            <div className="history-strip" aria-label="本次会议提词历史">
              {history.slice(0, 8).map((item, idx) => {
                const label =
                  MODE_LABELS.find((m) => m.id === item.mode)?.label || item.mode;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`history-pill ${activeCue?.id === item.id ? 'is-active' : ''}`}
                    onClick={() => onSelectHistory(item.id)}
                  >
                    #{history.length - idx} {label}
                  </button>
                );
              })}
            </div>
          )}
        </footer>
      )}
    </main>
  );
}
