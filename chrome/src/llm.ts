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

type LlmProgressMessage = {
  target: "llm";
  type: "progress";
  tokens: number;
  done?: boolean;
};

type LlmRequest =
  | {
      target: "llm";
      type: "load-models";
      tokensModel: LlmModelLoadSpec | null;
      embeddingsModel: LlmModelLoadSpec | null;
    }
  | { target: "llm"; type: "unload-models" }
  | { target: "llm"; type: "ping" }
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
let llmOperationQueue: Promise<unknown> = Promise.resolve();

if (isOffscreenContext()) {
  registerLlmOffscreenMessageHandler();
}

export { isLlmProgressMessage };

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

export function resolveLlmThreadCount(): number {
  const cpus = globalThis.navigator.hardwareConcurrency ?? 4;
  return Math.max(1, cpus - 1);
}

async function requestLlms<T>(request: LlmRequest): Promise<T> {
  offscreenDocumentReady ??= ensureLlmOffscreenDocument();
  await offscreenDocumentReady;
  await waitForOffscreenRuntimeReady();

  const response = (await chrome.runtime.sendMessage(request)) as unknown;

  if (!isLlmResponse<T>(response)) {
    throw new Error("LLM offscreen document returned an invalid response");
  }

  if (!response.ok) {
    throw new Error(response.error);
  }

  return response.value as T;
}

async function waitForOffscreenRuntimeReady(): Promise<void> {
  const deadlineMs = Date.now() + 30_000;

  while (Date.now() < deadlineMs) {
    try {
      const response = (await chrome.runtime.sendMessage({
        target: "llm",
        type: "ping",
      })) as unknown;

      if (
        isLlmResponse<"pong">(response) &&
        response.ok &&
        response.value === "pong"
      ) {
        return;
      }
    } catch {
      // offscreen script is still starting
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error("LLM offscreen runtime is not ready");
}

function registerLlmOffscreenMessageHandler(): void {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isLlmRequest(message)) {
      return false;
    }

    void enqueueLlmOperation(() => handleLlmRequest(message)).then(sendResponse);

    return true;
  });
}

function enqueueLlmOperation<T>(operation: () => Promise<T>): Promise<T> {
  const next = llmOperationQueue.then(operation, operation);
  llmOperationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function handleLlmRequest(
  request: LlmRequest,
): Promise<LlmResponse<unknown>> {
  try {
    switch (request.type) {
      case "ping":
        return { ok: true, value: "pong" };

      case "load-models":
        if (request.tokensModel) {
          await loadedMessageModel?.destroy();
          loadedMessageModel = await LoadedLlmModels.create(
            request.tokensModel.modelPath,
            request.tokensModel.options,
          );
        }

        if (request.embeddingsModel) {
          await loadedEmbeddingModel?.destroy();
          loadedEmbeddingModel = await LoadedLlmModels.create(
            request.embeddingsModel.modelPath,
            request.embeddingsModel.options,
          );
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

        console.info(
          `offscreen LLM generate-message started (${request.prompt.length} chars)`,
        );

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
    private readonly modelPath: string,
    private readonly loadModelParams: LoadModelParams | undefined,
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

    return new LoadedLlmModels(
      wllama,
      options.completionParams ?? {},
      modelPath,
      options.loadModelParams,
    );
  }

  async generateMessage(
    prompt: string,
    params: CompletionParams = {},
  ): Promise<string> {
    this.assertAlive();

    reportLlmProgress(0);

    const stream = await this.wllama.createChatCompletion({
      messages: [{ role: "user", content: prompt }],
      stream: true,
      onData: () => {},
      ...this.completionParams,
      ...params,
    });

    let result = "";
    let chunks = 0;

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content ?? "";
      if (delta.length === 0) {
        continue;
      }

      result += delta;
      chunks += 1;

      if (chunks === 1 || chunks % 32 === 0) {
        reportLlmProgress(chunks);
      }
    }

    reportLlmProgress(chunks, true);

    if (result.length === 0) {
      throw new Error("LLM message model returned no content");
    }

    await this.resetContext();
    return result.trim();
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

    await this.resetContext();
    return embedding;
  }

  async destroy(): Promise<void> {
    if (this.destroyed) {
      return;
    }

    this.destroyed = true;
    await this.wllama.exit();
  }

  private async resetContext(): Promise<void> {
    this.assertAlive();

    const modelFile = await getFile(this.modelPath);
    if (!modelFile) {
      throw new Error(`Model file ${this.modelPath} was not found in OPFS`);
    }

    await this.wllama.exit();
    await this.wllama.loadModel([modelFile], this.loadModelParams);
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

function reportLlmProgress(tokens: number, done = false): void {
  if (!isOffscreenContext()) {
    return;
  }

  const message: LlmProgressMessage = {
    target: "llm",
    type: "progress",
    tokens,
    ...(done ? { done: true } : {}),
  };

  void chrome.runtime.sendMessage(message);
}

function isLlmProgressMessage(msg: unknown): msg is LlmProgressMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    "target" in msg &&
    msg.target === "llm" &&
    "type" in msg &&
    msg.type === "progress" &&
    "tokens" in msg &&
    typeof msg.tokens === "number"
  );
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
  if (typeof value !== "object" || value === null || !("ok" in value)) {
    return false;
  }

  if (typeof value.ok !== "boolean") {
    return false;
  }

  // JSON messaging drops undefined `value`, so void successes arrive as `{ ok: true }`.
  return value.ok ? true : "error" in value;
}

function isBackgroundContext(): boolean {
  return typeof document === "undefined" && Boolean(chrome.offscreen);
}

function isOffscreenContext(): boolean {
  return (
    typeof document !== "undefined" &&
    globalThis.location.href.includes("llm.html")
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
