export type ModelProvider = 'gemini' | 'deepseek';

export type ModelId =
  | 'gemini-3.5-flash-lite'
  | 'deepseek-flash'
  | 'gemini-4-hydrogen'
  | 'gemini-4-neon';

export type ThinkingLevelOption = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export interface ModelSpec {
  id: ModelId;
  label: string;
  shortLabel: string;
  provider: ModelProvider;
  /** Whether this model accepts images / PDFs in the current client pipeline */
  supportsMultimodal: boolean;
  /** Whether the user can configure thinking levels */
  supportsThinkingLevel: boolean;
  defaultThinkingLevel: ThinkingLevelOption;
  allowedThinkingLevels: ThinkingLevelOption[];
  /** Advanced/slower models grouped separately in Settings */
  tier: 'primary' | 'advanced';
  description: string;
}

export const DEFAULT_MODEL_ID: ModelId = 'gemini-3.5-flash-lite';

export const MODEL_CATALOG: Record<ModelId, ModelSpec> = {
  'gemini-3.5-flash-lite': {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite（默认 · 支持截屏与 PDF）',
    shortLabel: 'Flash-Lite',
    provider: 'gemini',
    supportsMultimodal: true,
    supportsThinkingLevel: true,
    defaultThinkingLevel: 'MINIMAL',
    allowedThinkingLevels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
    tier: 'primary',
    description: '默认多模态实时模型，默认 MINIMAL 档位以压低响应延迟。',
  },
  'deepseek-flash': {
    id: 'deepseek-flash',
    label: 'DeepSeek Flash（纯文本 · 非思考模式）',
    shortLabel: 'DeepSeek',
    provider: 'deepseek',
    supportsMultimodal: false,
    supportsThinkingLevel: false,
    defaultThinkingLevel: 'MINIMAL',
    allowedThinkingLevels: ['MINIMAL'],
    tier: 'primary',
    description: '当前官方推荐模型（显式非思考模式），浏览器端仅发送纯文本资料与对话。',
  },
  'gemini-4-hydrogen': {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen（均衡推理 · 多模态）',
    shortLabel: 'Hydrogen',
    provider: 'gemini',
    supportsMultimodal: true,
    supportsThinkingLevel: true,
    defaultThinkingLevel: 'LOW',
    allowedThinkingLevels: ['LOW', 'MEDIUM', 'HIGH'],
    tier: 'advanced',
    description: '多模态推理能力更强，但思考阶段会增加等待时间。',
  },
  'gemini-4-neon': {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon（深度分析 · 多模态 · 付费层）',
    shortLabel: 'Neon',
    provider: 'gemini',
    supportsMultimodal: true,
    supportsThinkingLevel: true,
    defaultThinkingLevel: 'LOW',
    allowedThinkingLevels: ['LOW', 'MEDIUM', 'HIGH'],
    tier: 'advanced',
    description: '适合复杂资料深度分析，即使在 LOW 档仍可能存在数秒思考延迟。',
  },
};

export const PRIMARY_MODELS: ModelSpec[] = Object.values(MODEL_CATALOG).filter(
  (m) => m.tier === 'primary',
);

export const ADVANCED_MODELS: ModelSpec[] = Object.values(MODEL_CATALOG).filter(
  (m) => m.tier === 'advanced',
);

const LEGACY_MODEL_MAP: Record<string, ModelId> = {
  'deepseek-chat': 'deepseek-flash',
  'deepseek-v4-flash': 'deepseek-flash',
};

/**
 * Normalizes stored or env-configured model IDs, transparently migrating deprecated names.
 */
export function normalizeModelId(raw: string | undefined | null): ModelId {
  if (!raw) return DEFAULT_MODEL_ID;
  const trimmed = raw.trim();
  if (trimmed in MODEL_CATALOG) {
    return trimmed as ModelId;
  }
  if (trimmed in LEGACY_MODEL_MAP) {
    return LEGACY_MODEL_MAP[trimmed];
  }
  return DEFAULT_MODEL_ID;
}

export function getModelSpec(model: string | undefined | null): ModelSpec {
  return MODEL_CATALOG[normalizeModelId(model)];
}

export function normalizeThinkingLevel(
  model: ModelId,
  requested: ThinkingLevelOption | undefined,
): ThinkingLevelOption {
  const spec = MODEL_CATALOG[model];
  if (requested && spec.allowedThinkingLevels.includes(requested)) {
    return requested;
  }
  return spec.defaultThinkingLevel;
}
