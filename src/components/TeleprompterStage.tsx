import { Check, Copy, Minus, Plus, Square, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { parseTeleprompterMarkdown } from '../core/apiClient';
import type { PromptMode } from '../shared/types';

export interface CueRecord {
  id: string;
  createdAt: number;
  mode: PromptMode;
  text: string;
  model: string;
  thinkingLevel: string;
  ttftMs: number | null;
  totalMs: number | null;
  frameCount: number;
  docCount: number;
  isDemo: boolean;
  usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
}

interface TeleprompterStageProps {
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

function renderBoldInline(text: string) {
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

  const parsed = useMemo(
    () => (activeCue ? parseTeleprompterMarkdown(activeCue.text) : null),
    [activeCue],
  );

  const hasStructuredContent = Boolean(
    parsed && (parsed.leadIn || parsed.bullets.length > 0 || parsed.grounding.length > 0),
  );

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
    <main className="stage-panel" aria-label="AI 实时提词主舞台">
      <div className="stage-toolbar">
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

        <button
          id="btn-trigger-cue"
          type="button"
          className={`trigger-cta ${isStreaming ? 'is-streaming' : ''}`}
          onClick={isStreaming ? onStop : onTrigger}
        >
          {isStreaming ? (
            <>
              <Square size={14} fill="currentColor" />
              <span>停止生成</span>
            </>
          ) : (
            <>
              <Zap size={15} fill="currentColor" />
              <span>立即提词</span>
              <span className="trigger-kbd">{triggerLabel}</span>
            </>
          )}
        </button>
      </div>

      <div className="focus-row">
        <input
          id="input-custom-focus"
          type="text"
          className="focus-input"
          value={customFocus}
          onChange={(e) => onChangeCustomFocus(e.target.value)}
          placeholder="可选补充指向（例如：强调我们的预算优势 / 帮我婉拒加需求）…"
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
          {activeCue && (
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

      <div className="cue-viewport">
        {!activeCue ? (
          <div className="cue-empty">
            <h2 className="cue-empty-title">按下提词键，0.5 秒扫一眼立刻接话</h2>
            <p className="cue-empty-desc">
              CueFlow 会将你提前导入的会议资料、最近几分钟的语音对话与共享屏幕关键帧合并送入
              Gemini 4 Neon（Low Thinking），流式给出「可直接开口说」的话术与核心要点。
            </p>
            <div className="cue-shortcuts-hint">
              <span className="hint-chip">触发键：{triggerLabel}</span>
              <span className="hint-chip">支持蓝牙自拍器 / 翻页笔映射</span>
              <span className="hint-chip">可安装为桌面独立小窗 PWA</span>
            </div>
          </div>
        ) : (
          <div className="cue-content" style={{ fontSize: `${fontSize}px` }}>
            {hasStructuredContent && parsed ? (
              <>
                {parsed.leadIn && (
                  <section>
                    <div className="cue-section-label">立刻开口 · SPOKEN LEAD-IN</div>
                    <div className="cue-lead">
                      {renderBoldInline(parsed.leadIn)}
                      {isStreaming && parsed.bullets.length === 0 && (
                        <span className="streaming-caret" />
                      )}
                    </div>
                  </section>
                )}

                {parsed.bullets.length > 0 && (
                  <section>
                    <div className="cue-section-label">核心要点 · KEY POINTS</div>
                    <ul className="cue-bullets">
                      {parsed.bullets.map((b, idx) => (
                        <li key={idx} className="cue-bullet-item">
                          <span className="cue-bullet-dot" aria-hidden="true" />
                          <span>
                            {renderBoldInline(b)}
                            {isStreaming &&
                              parsed.grounding.length === 0 &&
                              idx === parsed.bullets.length - 1 && (
                                <span className="streaming-caret" />
                              )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {parsed.grounding.length > 0 && (
                  <section>
                    <div className="cue-section-label">资料 / 屏幕依据 · GROUNDING</div>
                    <div className="cue-grounding">
                      <ul>
                        {parsed.grounding.map((g, idx) => (
                          <li key={idx}>
                            {renderBoldInline(g)}
                            {isStreaming && idx === parsed.grounding.length - 1 && (
                              <span className="streaming-caret" />
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </section>
                )}
              </>
            ) : (
              <div className="cue-raw-fallback">
                {activeCue.text || '正在结合会议资料与实时上下文思考…'}
                {isStreaming && <span className="streaming-caret" />}
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="stage-footer">
        <div className="telemetry-row">
          {activeCue ? (
            <>
              <span>{activeCue.model}</span>
              <span>thinking:{activeCue.thinkingLevel}</span>
              {activeCue.ttftMs !== null && (
                <span className="telemetry-highlight">
                  首字 {(activeCue.ttftMs / 1000).toFixed(2)}s
                </span>
              )}
              {activeCue.totalMs !== null && (
                <span>总耗时 {(activeCue.totalMs / 1000).toFixed(2)}s</span>
              )}
              <span>资料 {activeCue.docCount} 份</span>
              {activeCue.frameCount > 0 && <span>视觉 {activeCue.frameCount} 帧</span>}
              {activeCue.usage?.cachedTokens ? (
                <span className="telemetry-highlight">
                  命中缓存 {activeCue.usage.cachedTokens} tok
                </span>
              ) : null}
            </>
          ) : (
            <span>就绪 · 资料前缀自动排序以利用 Gemini 4 隐式缓存</span>
          )}
        </div>

        {history.length > 1 && (
          <div className="history-strip" aria-label="本次会议提词历史">
            {history.slice(0, 6).map((item, idx) => {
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
    </main>
  );
}
