import { Camera, Send, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ScreenFrame, TranscriptSegment } from '../shared/types';

interface LiveStreamPanelProps {
  segments: TranscriptSegment[];
  interimText: string;
  windowMinutes: number;
  onChangeWindowMinutes: (mins: number) => void;
  onClearTranscript: () => void;
  onAddManualLine: (text: string) => void;
  onLoadDemoScenario: () => void;
  screenFrames: ScreenFrame[];
  isVisionActive: boolean;
  onCaptureSnapshotNow: () => void;
  onClearFrames: () => void;
}

export function LiveStreamPanel({
  segments,
  interimText,
  windowMinutes,
  onChangeWindowMinutes,
  onClearTranscript,
  onAddManualLine,
  onLoadDemoScenario,
  screenFrames,
  isVisionActive,
  onCaptureSnapshotNow,
  onClearFrames,
}: LiveStreamPanelProps) {
  const [draft, setDraft] = useState('');
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [segments.length, interimText]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    onAddManualLine(cleaned);
    setDraft('');
  };

  return (
    <aside className="stream-panel" aria-label="实时语音与视觉上下文流">
      <div className="panel-header">
        <div className="panel-heading">
          <span>实时多模态缓冲池</span>
          <span className="badge-count">{segments.length}</span>
        </div>
        <div className="panel-controls">
          <select
            id="select-window-minutes"
            aria-label="上下文时间窗口"
            className="mini-select"
            value={windowMinutes}
            onChange={(e) => onChangeWindowMinutes(Number(e.target.value))}
          >
            <option value={1}>最近 1 分钟</option>
            <option value={3}>最近 3 分钟</option>
            <option value={5}>最近 5 分钟</option>
            <option value={15}>最近 15 分钟</option>
          </select>
          <button
            id="btn-clear-transcript"
            type="button"
            className="ghost-btn"
            onClick={onClearTranscript}
            title="清空实时转写"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {(isVisionActive || screenFrames.length > 0) && (
        <div className="vision-strip">
          <div className="vision-strip-header">
            <span>
              屏幕视觉关键帧（{screenFrames.length} 帧在缓冲中）
            </span>
            <div className="panel-controls">
              {isVisionActive && (
                <button
                  id="btn-snap-now"
                  type="button"
                  className="ghost-btn"
                  onClick={onCaptureSnapshotNow}
                  title="立刻截取当前画面"
                >
                  <Camera size={12} />
                  <span>立刻抓帧</span>
                </button>
              )}
              {screenFrames.length > 0 && (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={onClearFrames}
                >
                  清空
                </button>
              )}
            </div>
          </div>
          {screenFrames.length > 0 ? (
            <div className="vision-thumbs">
              {screenFrames.map((frame) => (
                <div key={frame.id} className="vision-thumb-item">
                  <img
                    src={`data:image/jpeg;base64,${frame.base64Jpeg}`}
                    alt="共享屏幕关键帧"
                  />
                  <span className="vision-thumb-meta">
                    {new Date(frame.timestamp).toLocaleTimeString('zh-CN', {
                      hour12: false,
                    })}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="field-help">等待画面变化或触发瞬间自动采样…</div>
          )}
        </div>
      )}

      <div className="transcript-feed">
        {segments.length === 0 && !interimText ? (
          <div className="empty-stream">
            <p>
              点击顶部「开始监听」实时转写会议对话，或直接在下方输入对方刚说的话。
            </p>
            <button
              id="btn-load-demo"
              type="button"
              className="ctrl-btn"
              onClick={onLoadDemoScenario}
            >
              <Sparkles size={14} />
              <span>载入模拟评审场景（含会议资料）</span>
            </button>
          </div>
        ) : (
          <>
            {segments.map((seg) => (
              <div key={seg.id} className="transcript-row">
                <div className="transcript-meta">
                  <span>
                    {seg.speaker ||
                      (seg.source === 'mic'
                        ? '语音监听'
                        : seg.source === 'manual'
                          ? '手动记录'
                          : '模拟对话')}
                  </span>
                  <span>
                    {new Date(seg.timestamp).toLocaleTimeString('zh-CN', {
                      hour12: false,
                    })}
                  </span>
                </div>
                <div className="transcript-text">{seg.text}</div>
              </div>
            ))}

            {interimText && (
              <div className="transcript-row is-interim">
                <div className="transcript-meta">
                  <span>正在识别…</span>
                  <span>LIVE</span>
                </div>
                <div className="transcript-text">{interimText}</div>
              </div>
            )}
          </>
        )}
        <div ref={feedEndRef} />
      </div>

      <form className="manual-input-bar" onSubmit={submitManual}>
        <input
          id="input-manual-utterance"
          type="text"
          className="manual-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="手动补录对方提问或备注（回车加入流）…"
        />
        <button
          id="btn-send-manual"
          type="submit"
          className="ctrl-btn is-icon-only"
          title="加入对话流"
        >
          <Send size={14} />
        </button>
      </form>
    </aside>
  );
}
