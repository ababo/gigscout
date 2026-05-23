export const BACKEND_URL_STORAGE_KEY = "backendUrl";
export const DEFAULT_BACKEND_URL = "ws://127.0.0.1:3000";

export const LLM_CONFIG_STORAGE_KEY = "llmConfig";

export type LlmLoadModelParams = {
  n_ctx?: number;
  n_threads?: number;
  n_gpu_layers?: number;
  embeddings?: boolean;
};

export type LlmCompletionParams = {
  max_tokens?: number;
  temperature?: number;
  response_format?: {
    type: "text" | "json_object";
  };
};

export type LlmEmbeddingParams = Record<string, never>;

export type LlmModelConfig = {
  modelName: string;
  modelPath: string;
  modelUrl: string;
  loadModelParams: LlmLoadModelParams;
};

export type LlmTokensModelConfig = LlmModelConfig & {
  completionParams: LlmCompletionParams;
};

export type LlmEmbeddingsModelConfig = LlmModelConfig;

export type LlmConfig = {
  deallocationDelayMs: number;
  tokens: LlmTokensModelConfig;
  embeddings: LlmEmbeddingsModelConfig;
};

export const DEFAULT_LLM_DEALLOCATION_DELAY_MS = 5 * 60 * 1000;

export const DEFAULT_LLM_CONFIG: LlmConfig = {
  deallocationDelayMs: DEFAULT_LLM_DEALLOCATION_DELAY_MS,
  tokens: {
    modelName: "Qwen3-1.7B-Q4_K_M.gguf",
    modelPath: "models/Qwen3-1.7B-Q4_K_M.gguf",
    modelUrl:
      "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf",
    loadModelParams: {
      n_ctx: 16384,
      n_gpu_layers: 0,
    },
    completionParams: {
      max_tokens: 4096,
      temperature: 0,
      response_format: { type: "json_object" },
    },
  },
  embeddings: {
    modelName: "embeddinggemma-300M-qat-Q4_0.gguf",
    modelPath: "models/embeddinggemma-300M-qat-Q4_0.gguf",
    modelUrl:
      "https://huggingface.co/ggml-org/embeddinggemma-300M-qat-q4_0-GGUF/resolve/main/embeddinggemma-300M-qat-Q4_0.gguf",
    loadModelParams: {
      embeddings: true,
      n_ctx: 512,
      n_gpu_layers: 0,
    },
  },
};

export async function getBackendUrl(): Promise<string> {
  const result = await chrome.storage.local.get(BACKEND_URL_STORAGE_KEY);
  const url = result[BACKEND_URL_STORAGE_KEY];

  return typeof url === "string" && url.length > 0 ? url : DEFAULT_BACKEND_URL;
}

export async function getLlmConfig(): Promise<LlmConfig> {
  const result = await chrome.storage.local.get(LLM_CONFIG_STORAGE_KEY);
  const stored = result[LLM_CONFIG_STORAGE_KEY];

  if (!isLlmConfig(stored)) {
    return DEFAULT_LLM_CONFIG;
  }

  return mergeLlmConfig(DEFAULT_LLM_CONFIG, stored);
}

export async function getLlmDeallocationDelayMs(): Promise<number> {
  const config = await getLlmConfig();
  return config.deallocationDelayMs;
}

function isLlmConfig(value: unknown): value is Partial<LlmConfig> {
  return typeof value === "object" && value !== null;
}

function mergeLlmConfig(defaults: LlmConfig, stored: Partial<LlmConfig>): LlmConfig {
  const deallocationDelayMs =
    typeof stored.deallocationDelayMs === "number" &&
    stored.deallocationDelayMs >= 0
      ? stored.deallocationDelayMs
      : defaults.deallocationDelayMs;

  return {
    deallocationDelayMs,
    tokens: {
      ...defaults.tokens,
      ...stored.tokens,
      loadModelParams: {
        ...defaults.tokens.loadModelParams,
        ...stored.tokens?.loadModelParams,
      },
      completionParams: {
        ...defaults.tokens.completionParams,
        ...stored.tokens?.completionParams,
      },
    },
    embeddings: {
      ...defaults.embeddings,
      ...stored.embeddings,
      loadModelParams: {
        ...defaults.embeddings.loadModelParams,
        ...stored.embeddings?.loadModelParams,
      },
    },
  };
}
