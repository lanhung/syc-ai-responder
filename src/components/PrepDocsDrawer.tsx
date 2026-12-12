import { FileUp, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { estimateDocsTokenCount, fileToPrepDocument } from '../core/docLoader';
import type { PrepDocument } from '../shared/types';

interface PrepDocsDrawerProps {
  open: boolean;
  onClose: () => void;
  userRole: string;
  onChangeUserRole: (role: string) => void;
  docs: PrepDocument[];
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

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        const doc = await fileToPrepDocument(file);
        onAddDoc(doc);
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
          <h2 className="drawer-title">会议资料库（会前预载）</h2>
          <button type="button" className="ghost-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="drawer-body">
          <div className="field-group">
            <label htmlFor="input-user-role" className="field-label">
              <span>我的角色与本场目标</span>
            </label>
            <textarea
              id="input-user-role"
              className="text-area"
              style={{ minHeight: 72 }}
              value={userRole}
              onChange={(e) => onChangeUserRole(e.target.value)}
              placeholder="例如：我是技术负责人，本场为 Q2 立项评审，目标是说服管理层先做轻量 Web/PWA 原型并控制 API 成本。"
            />
          </div>

          <div className="field-group">
            <div className="field-label">
              <span>导入文件（支持 MD / TXT / PDF / DOCX / 图片）</span>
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
                PDF / 图片 / Office 将直接作为原生多模态附件送入 Gemini 4 Neon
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
              placeholder="资料标题（可选，例如：报价单与底线）"
            />
            <textarea
              id="input-paste-note"
              className="text-area"
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="把会议议程、核心数字、FAQ 或你想让 AI 记住的要点贴在这里…"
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
              <span className="doc-meta">约 {estTokens.toLocaleString()} tokens</span>
            </div>

            {docs.length === 0 ? (
              <p className="field-help">暂无资料。提前导入资料后，提词会精准引用你的数据与立场。</p>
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
              <strong>缓存提示：</strong>资料会固定排在 Prompt 前缀最上方。当总资料 ≥ 4,096
              tokens 时，Gemini 4 Neon 会自动触发<strong>隐式持久前缀缓存</strong>，连续提问显著降本提速。
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
