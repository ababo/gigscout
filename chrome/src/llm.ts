import type {
  AssetsPathConfig,
  ChatCompletionParams,
  EmbeddingCreateParams,
  LoadModelParams,
  Wllama,
  WllamaConfig,
} from "@wllama/wllama/esm/index.js";
import { getFile } from "./opfs";

type CompletionParams = Omit<ChatCompletionParams, "messages" | "stream">;
type EmbeddingParams = Omit<EmbeddingCreateParams, "input">;

interface LlmModelLoadSpec {
  modelPath: string;
  options?: LoadLlmModelOptions;
}

interface LoadLlmModelOptions {
  loadModelParams?: LoadModelParams;
  completionParams?: CompletionParams;
  wasmPaths?: AssetsPathConfig;
  wllamaConfig?: WllamaConfig;
}

type LlmRequest =
  | {
      target: "llm";
      type: "load-models";
      tokensModel: LlmModelLoadSpec | null;
      embeddingsModel: LlmModelLoadSpec | null;
    }
  | { target: "llm"; type: "unload-models" }
  | { target: "llm"; type: "are-models-loaded" }
  | {
      target: "llm";
      type: "generate-message";
      prompt: string;
      params?: CompletionParams;
    }
  | {
      target: "llm";
      type: "generate-embedding";
      input: string;
      params?: EmbeddingParams;
    };

interface LlmModelLoadedState {
  message: boolean;
  embedding: boolean;
}

type LlmResponse<T> = { ok: true; value: T } | { ok: false; error: string };

let offscreenDocumentReady: Promise<void> | undefined = isBackgroundContext()
  ? ensureLlmOffscreenDocument()
  : undefined;

let loadedMessageModel: LoadedLlmModels | undefined;
let loadedEmbeddingModel: LoadedLlmModels | undefined;

if (isOffscreenContext()) {
  registerLlmOffscreenMessageHandler();
}

export async function loadModels(
  tokensModel: LlmModelLoadSpec | null,
  embeddingsModel: LlmModelLoadSpec | null,
): Promise<void> {
  await requestLlms<void>({
    target: "llm",
    type: "load-models",
    tokensModel,
    embeddingsModel,
  });
}

export async function unloadModels(): Promise<void> {
  if (!offscreenDocumentReady) {
    return;
  }

  try {
    await requestLlms<void>({ target: "llm", type: "unload-models" });
  } finally {
    await closeLlmOffscreenDocument();
    offscreenDocumentReady = undefined;
  }
}

export async function isModelLoaded(): Promise<LlmModelLoadedState> {
  if (!offscreenDocumentReady) {
    return { message: false, embedding: false };
  }

  return requestLlms<LlmModelLoadedState>({
    target: "llm",
    type: "are-models-loaded",
  });
}

export async function generateMessage(
  prompt: string,
  params: CompletionParams = {},
): Promise<string> {
  return requestLlms<string>({
    target: "llm",
    type: "generate-message",
    prompt,
    params,
  });
}

export async function generateEmbedding(
  input: string,
  params: EmbeddingParams = {},
): Promise<number[] | string> {
  return requestLlms<number[] | string>({
    target: "llm",
    type: "generate-embedding",
    input,
    params,
  });
}

async function requestLlms<T>(request: LlmRequest): Promise<T> {
  offscreenDocumentReady ??= ensureLlmOffscreenDocument();
  await offscreenDocumentReady;

  const response = (await chrome.runtime.sendMessage(request)) as unknown;

  if (!isLlmResponse<T>(response)) {
    throw new Error("LLM offscreen document returned an invalid response");
  }

  if (!response.ok) {
    throw new Error(response.error);
  }

  return response.value;
}

function registerLlmOffscreenMessageHandler(): void {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isLlmRequest(message)) {
      return false;
    }

    void handleLlmRequest(message).then(sendResponse);

    return true;
  });
}

async function handleLlmRequest(
  request: LlmRequest,
): Promise<LlmResponse<unknown>> {
  try {
    switch (request.type) {
      case "load-models":
        await destroyLoadedModels();

        try {
          loadedMessageModel = request.tokensModel
            ? await LoadedLlmModels.create(
                request.tokensModel.modelPath,
                request.tokensModel.options,
              )
            : undefined;
          loadedEmbeddingModel = request.embeddingsModel
            ? await LoadedLlmModels.create(
                request.embeddingsModel.modelPath,
                request.embeddingsModel.options,
              )
            : undefined;
        } catch (error) {
          await destroyLoadedModels();
          throw error;
        }

        return { ok: true, value: undefined };

      case "unload-models":
        await destroyLoadedModels();
        return { ok: true, value: undefined };

      case "are-models-loaded":
        return {
          ok: true,
          value: {
            message: loadedMessageModel !== undefined,
            embedding: loadedEmbeddingModel !== undefined,
          },
        };

      case "generate-message":
        if (!loadedMessageModel) {
          throw new Error("LLM message model is not loaded");
        }

        return {
          ok: true,
          value: await loadedMessageModel.generateMessage(
            request.prompt,
            request.params,
          ),
        };

      case "generate-embedding":
        if (!loadedEmbeddingModel) {
          throw new Error("LLM embedding model is not loaded");
        }

        return {
          ok: true,
          value: await loadedEmbeddingModel.generateEmbedding(
            request.input,
            request.params,
          ),
        };
    }
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error ? (error.stack ?? error.message) : String(error),
    };
  }
}

async function destroyLoadedModels(): Promise<void> {
  await loadedMessageModel?.destroy();
  loadedMessageModel = undefined;

  await loadedEmbeddingModel?.destroy();
  loadedEmbeddingModel = undefined;
}

class LoadedLlmModels {
  private destroyed = false;

  private constructor(
    private readonly wllama: Wllama,
    private readonly completionParams: CompletionParams,
  ) {}

  static async create(
    modelPath: string,
    options: LoadLlmModelOptions = {},
  ): Promise<LoadedLlmModels> {
    const modelFile = await getFile(modelPath);

    if (!modelFile) {
      throw new Error(`Model file ${modelPath} was not found in OPFS`);
    }

    const { LoggerWithoutDebug, Wllama } =
      await import("@wllama/wllama/esm/index.js");
    const wllama = new Wllama(options.wasmPaths ?? defaultWasmPaths(), {
      logger: LoggerWithoutDebug,
      suppressNativeLog: true,
      ...options.wllamaConfig,
    });

    await wllama.loadModel([modelFile], options.loadModelParams);

    return new LoadedLlmModels(wllama, options.completionParams ?? {});
  }

  async generateMessage(
    prompt: string,
    params: CompletionParams = {},
  ): Promise<string> {
    this.assertAlive();

    const response = await this.wllama.createChatCompletion({
      messages: [{ role: "user", content: prompt }],
      ...this.completionParams,
      ...params,
    });

    return response.choices[0]?.message.content?.trim() ?? "";
  }

  async generateEmbedding(
    input: string,
    params: EmbeddingParams = {},
  ): Promise<number[] | string> {
    this.assertAlive();

    const response = await this.wllama.createEmbedding({
      input,
      ...params,
    });
    const embedding = response.data[0]?.embedding;

    if (!embedding) {
      throw new Error("LLM embedding model returned no embedding");
    }

    return embedding;
  }

  async destroy(): Promise<void> {
    if (this.destroyed) {
      return;
    }

    this.destroyed = true;
    await this.wllama.exit();
  }

  private assertAlive(): void {
    if (this.destroyed) {
      throw new Error("LLM model has been unloaded");
    }
  }
}

async function ensureLlmOffscreenDocument(): Promise<void> {
  const offscreen = chrome.offscreen as unknown as {
    createDocument(options: {
      url: string;
      reasons: string[];
      justification: string;
    }): Promise<void>;
  };

  try {
    await offscreen.createDocument({
      url: "llm.html",
      reasons: ["BLOBS"],
      justification: "Run wllama in a document context for model inference.",
    });
  } catch (error) {
    if (!isExistingOffscreenDocumentError(error)) {
      throw error;
    }
  }
}

async function closeLlmOffscreenDocument(): Promise<void> {
  const offscreen = chrome.offscreen as unknown as {
    closeDocument(): Promise<void>;
  };

  try {
    await offscreen.closeDocument();
  } catch (error) {
    if (!isNoOffscreenDocumentError(error)) {
      throw error;
    }
  }
}

function defaultWasmPaths(): AssetsPathConfig {
  return {
    default: chrome.runtime.getURL("wllama/wllama.wasm"),
  };
}

function isLlmRequest(value: unknown): value is LlmRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "target" in value &&
    value.target === "llm" &&
    "type" in value
  );
}

function isLlmResponse<T>(value: unknown): value is LlmResponse<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "ok" in value &&
    typeof value.ok === "boolean"
  );
}

function isBackgroundContext(): boolean {
  return typeof document === "undefined" && Boolean(chrome.offscreen);
}

function isOffscreenContext(): boolean {
  return (
    typeof document !== "undefined" &&
    globalThis.location.pathname.endsWith("/llm.html")
  );
}

function isExistingOffscreenDocumentError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes("Only a single offscreen document")
  );
}

function isNoOffscreenDocumentError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.includes("No current offscreen document") ||
      error.message.includes("Extension context invalidated"))
  );
}
