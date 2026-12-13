import { FileUp, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  estimateDocEncodedBytes,
  estimateDocsTokenCount,
  fileToPrepDocument,
  formatMiB,
} from '../core/docLoader';
import type { PrepDocument } from '../shared/types';

interface PrepDocsDrawerProps {
  open: boolean;
  onClose: () => void;
  userRole: string;
  onChangeUserRole: (role: string) => void;
  docs: PrepDocument[];
  maxPayloadBytes: number;
  onAddDoc: (doc: PrepDocument) => void;
  onToggleDoc: (id: string) => void;
  onRemoveDoc: (id: string) => void;
  onError: (msg: string) => void;
}

export function PrepDocsDrawer({
  open,
  onClose,
  userRole,
  onChangeUserRole,
  docs,
  maxPayloadBytes,
  onAddDoc,
  onToggleDoc,
  onRemoveDoc,
  onError,
}: PrepDocsDrawerProps) {
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const estTokens = estimateDocsTokenCount(docs);
  const enabledEncodedBytes = docs
    .filter((d) => d.enabled)
    .reduce((sum, d) => sum + estimateDocEncodedBytes(d), 0);
  const isOverBudget = enabledEncodedBytes > maxPayloadBytes;

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let runningBytes = enabledEncodedBytes;

    for (const file of Array.from(files)) {
      try {
        const doc = await fileToPrepDocument(file);
        const docBytes = estimateDocEncodedBytes(doc);
        if (runningBytes + docBytes > maxPayloadBytes) {
          // Import as disabled so user sees why and can choose which files to enable
          onAddDoc({ ...doc, enabled: false });
          onError(
            `已导入「${doc.name}」，但启用后编码总大小（约 ${formatMiB(runningBytes + docBytes)}）将超过单次请求上限（${formatMiB(maxPayloadBytes)}），已自动设为停用状态。`,
          );
        } else {
          runningBytes += docBytes;
          onAddDoc(doc);
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : '导入文件失败');
      }
    }
  };

  const handleAddNote = () => {
    const content = noteBody.trim();
    if (!content) return;
    const title = noteTitle.trim() || `会前备注 ${docs.length + 1}`;
    onAddDoc({
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: title,
      mimeType: 'text/plain',
      textContent: content,
      sizeBytes: new Blob([content]).size,
      addedAt: Date.now(),
      enabled: true,
    });
    setNoteTitle('');
    setNoteBody('');
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div
        className="drawer-panel"
        role="dialog"
        aria-label="会议资料与角色背景"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <h2 className="drawer-title">会议资料库（仅本次会话生效）</h2>
          <button type="button" className="ghost-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="drawer-body">
          <div className="field-group">
            <label htmlFor="input-user-role" className="field-label">
              <span>本场会议角色与目标</span>
            </label>
            <textarea
              id="input-user-role"
              className="text-area"
              style={{ minHeight: 72 }}
              value={userRole}
              onChange={(e) => onChangeUserRole(e.target.value)}
              placeholder="例如：我是算法负责人，本场为组会同步，要求严格按实测口径回答，不夸大未测指标。"
            />
          </div>

          <div className="field-group">
            <div className="field-label">
              <span>导入文件（MD / TXT / PDF / DOCX / 图片）</span>
            </div>
            <div
              className={`dropzone ${dragging ? 'is-dragging' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void handleFiles(e.dataTransfer.files);
              }}
            >
              <FileUp size={20} style={{ marginBottom: 6, opacity: 0.75 }} />
              <div style={{ fontSize: 13, fontWeight: 500 }}>
                点击选择或拖拽会议文档到这里
              </div>
              <div className="field-help" style={{ marginTop: 4 }}>
                单文件上限 12 MiB；所有已勾选文件编码合计建议 ≤ {formatMiB(maxPayloadBytes)}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.md,.markdown,.json,.csv,.pdf,.docx,.png,.jpg,.jpeg,.webp"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="input-paste-note" className="field-label">
              <span>快速粘贴议程 / 关键数据 / 备忘</span>
            </label>
            <input
              type="text"
              className="text-input"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="资料标题（可选，例如：实验指标与边界）"
            />
            <textarea
              id="input-paste-note"
              className="text-area"
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="把会议议程、核心数字或边界条件贴在这里…"
            />
            <button
              id="btn-add-note"
              type="button"
              className="ctrl-btn"
              onClick={handleAddNote}
              style={{ alignSelf: 'flex-start' }}
            >
              <Plus size={14} />
              <span>添加到本次会议资料</span>
            </button>
          </div>

          <div className="field-group">
            <div className="field-label">
              <span>已载入资料（{docs.length}）</span>
              <span className={`doc-meta ${isOverBudget ? 'is-over-budget' : ''}`}>
                已启用约 {formatMiB(enabledEncodedBytes)} / {formatMiB(maxPayloadBytes)} ·{' '}
                {estTokens.toLocaleString()} tok
              </span>
            </div>

            {isOverBudget && (
              <div className="cue-inline-badge is-warn">
                当前勾选的附件编码体积已超过单次传输上限，请先取消勾选部分大文件（停用文件不会上传）。
              </div>
            )}

            {docs.length === 0 ? (
              <p className="field-help">暂无资料。提前导入资料后，提词会严格基于你的数据作答。</p>
            ) : (
              <div className="doc-list">
                {docs.map((doc) => (
                  <div
                    key={doc.id}
                    className={`doc-item ${doc.enabled ? '' : 'is-disabled'}`}
                  >
                    <input
                      type="checkbox"
                      checked={doc.enabled}
                      onChange={() => onToggleDoc(doc.id)}
                      aria-label={`启用 ${doc.name}`}
                    />
                    <div className="doc-info">
                      <div className="doc-name">{doc.name}</div>
                      <div className="doc-meta">
                        {(doc.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                        {doc.textContent ? '文本' : doc.mimeType}
                        {!doc.enabled ? ' · 已停用（不上传）' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="ghost-btn"
                      onClick={() => onRemoveDoc(doc.id)}
                      title="移除"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="inline-note">
              <strong>提示：</strong>停用的资料不会上传到后端。已启用资料会固定排在 Prompt
              前缀，方便 Gemini 隐式缓存（官方最低门槛 4,096 tokens，实际是否命中以响应统计为准）。
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
