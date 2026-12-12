export interface TriggerBinding {
  /** KeyboardEvent.code (e.g. 'Enter', 'Space', 'AudioVolumeUp', 'PageDown') */
  code: string;
  /** KeyboardEvent.key display fallback */
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** Human-readable label shown in UI */
  label: string;
  /** Prevent accidental pocket presses by requiring two taps within 450ms */
  requireDoubleTap: boolean;
  /** Also listen to Bluetooth earbud / remote mediaSession play/pause/next events */
  enableMediaSession: boolean;
}

export const DEFAULT_TRIGGER_BINDING: TriggerBinding = {
  code: 'Enter',
  key: 'Enter',
  metaKey: false,
  ctrlKey: true,
  altKey: false,
  shiftKey: false,
  label: 'Ctrl + Enter',
  requireDoubleTap: false,
  enableMediaSession: true,
};

export const BLUETOOTH_PRESETS: Array<{ name: string; desc: string; binding: Partial<TriggerBinding> }> = [
  {
    name: '桌面默认（Ctrl + Enter）',
    desc: '开会打字不冲突，随手一键触发',
    binding: { code: 'Enter', key: 'Enter', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, label: 'Ctrl + Enter' },
  },
  {
    name: '蓝牙自拍器（音量加）',
    desc: '十几元 BLE 自拍器默认映射 AudioVolumeUp',
    binding: { code: 'AudioVolumeUp', key: 'AudioVolumeUp', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, label: '蓝牙音量+ (VolumeUp)' },
  },
  {
    name: '蓝牙翻页笔（PageDown）',
    desc: '演讲翻页器 / 指环遥控器常用下翻键',
    binding: { code: 'PageDown', key: 'PageDown', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, label: '翻页键 (PageDown)' },
  },
  {
    name: '快捷键（Alt + Space）',
    desc: '单手拇指盲操，适合全屏专注提词',
    binding: { code: 'Space', key: ' ', ctrlKey: false, metaKey: false, altKey: true, shiftKey: false, label: 'Alt + Space' },
  },
];

export function formatKeyboardEventLabel(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.metaKey) parts.push('Cmd');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');

  const friendlyKey =
    e.code === 'Space'
      ? 'Space'
      : e.code === 'AudioVolumeUp' || e.key === 'AudioVolumeUp'
        ? 'VolumeUp'
        : e.code === 'AudioVolumeDown' || e.key === 'AudioVolumeDown'
          ? 'VolumeDown'
          : e.code || e.key;

  if (!['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) {
    parts.push(friendlyKey);
  }
  return parts.join(' + ') || e.code || e.key;
}

export function matchesBinding(e: KeyboardEvent, binding: TriggerBinding): boolean {
  const codeMatch = binding.code ? e.code === binding.code || e.key === binding.key : e.key === binding.key;
  if (!codeMatch) return false;

  // Treat Ctrl and Cmd interchangeably if user bound Ctrl+Enter on macOS or Windows
  const modifierMatch =
    (e.ctrlKey === binding.ctrlKey && e.metaKey === binding.metaKey) ||
    (binding.ctrlKey && !binding.metaKey && e.metaKey && !e.ctrlKey);

  return modifierMatch && e.altKey === binding.altKey && e.shiftKey === binding.shiftKey;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Future extension point for Phase 2 (Auto-Question Detection) & Phase 3 (Web Bluetooth custom ring/button).
 */
export interface TriggerSourceAdapter {
  id: string;
  label: string;
  connect(): Promise<void>;
  disconnect(): void;
}
