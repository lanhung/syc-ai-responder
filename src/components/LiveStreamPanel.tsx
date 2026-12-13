import { Camera, Send, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenFrame, TranscriptSegment } from '../shared/types';

interface LiveStreamPanelProps {
  segments: TranscriptSegment[];
  interimText: string;
  windowMinutes: number;
  onChangeWindowMinutes: (mins: number) => void;
  onClearTranscript: () => void;
  manualDraft: string;
  onChangeManualDraft: (val: string) => void;
  onAddManualLine: (text: string) => void;
  onEnterDemoMode: () => void;
  isDemoMode: boolean;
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
  manualDraft,
  onChangeManualDraft,
  onAddManualLine,
  onEnterDemoMode,
  isDemoMode,
  screenFrames,
  isVisionActive,
  onCaptureSnapshotNow,
  onClearFrames,
}: LiveStreamPanelProps) {
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const latestSegmentTs =
    segments.length > 0 ? segments[segments.length - 1].timestamp : 0;

  const { visibleSegments, archivedCount } = useMemo(() => {
    const referenceNow = Math.max(nowMs, latestSegmentTs);
    const cutoff = referenceNow - windowMinutes * 60 * 1000;
    const inWindow = segments.filter((s) => s.timestamp >= cutoff);
    return {
      visibleSegments: inWindow,
      archivedCount: Math.max(0, segments.length - inWindow.length),
    };
  }, [segments, windowMinutes, nowMs, latestSegmentTs]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [visibleSegments.length, interimText]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualDraft.trim();
    if (!cleaned) return;
    onAddManualLine(cleaned);
    onChangeManualDraft('');
  };

  return (
    <aside className="stream-panel" aria-label="实时语音与视觉上下文流">
      <div className="panel-header">
        <div className="panel-heading">
          <span>实时对话流</span>
          <span className="badge-count">{visibleSegments.length}</span>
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

      {isVisionActive && (
        <div className="vision-strip">
          <div className="vision-strip-header">
            <span>共享屏幕已开启（缓冲 {screenFrames.length} 帧）</span>
            <div className="panel-controls">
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
              {screenFrames.length > 0 && (
                <button type="button" className="ghost-btn" onClick={onClearFrames}>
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
            <div className="field-help">待命：按提词键瞬间或画面变化时自动截屏</div>
          )}
        </div>
      )}

      <div className="transcript-feed">
        {archivedCount > 0 && (
          <div className="archived-hint">
            已隐藏 {archivedCount} 条超出「最近 {windowMinutes} 分钟」窗口的较早记录（不随本次提词发送）
          </div>
        )}

        {visibleSegments.length === 0 && !interimText ? (
          <div className="empty-stream">
            <p>
              点击顶部「麦克风转写」实时收音（戴耳机开会若未录到远端声音，可直接用下方手动补录）。
            </p>
            {!isDemoMode && (
              <button
                id="btn-load-demo"
                type="button"
                className="ctrl-btn"
                onClick={onEnterDemoMode}
              >
                <Sparkles size={14} />
                <span>体验排版演示（不消耗 Key）</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {visibleSegments.map((seg) => (
              <div key={seg.id} className="transcript-row">
                <div className="transcript-meta">
                  <span>
                    {seg.speaker ||
                      (seg.source === 'mic'
                        ? '麦克风转写'
                        : seg.source === 'manual'
                          ? '手动补录'
                          : '示例对话')}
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
          value={manualDraft}
          onChange={(e) => onChangeManualDraft(e.target.value)}
          placeholder="手动补录对方提问（回车加入流，直接按提词键也会自动带入）…"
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
