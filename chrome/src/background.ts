import { format } from "./format";
import { JsonRpcClient } from "./json-rpc-client";
import {
  generateEmbedding,
  generateMessage,
  isLlmProgressMessage,
  isModelLoaded,
  loadModels,
  resolveLlmThreadCount,
  unloadModels,
} from "./llm";
import {
  JobFormat,
  MessageType,
  isContentMessage,
  type JobDiscoveredMessage,
  type Message,
  type OtherJobItemDiscoveredMessage,
  type WorkHistoryItemDiscoveredMessage,
} from "./message";
import { createDirectory, downloadFile, getFile } from "./opfs";
import jobPrompt from "./prompts/job_extraction.txt?raw";
import {
  getBackendUrl,
  getLlmConfig,
  getLlmDeallocationDelayMs,
} from "./storage";

console.info("starting gigscout background worker");

let rpcClientReady: Promise<JsonRpcClient>;
let llmModelFilesLoading: Promise<void> | undefined;
let llmModelsLoading: Promise<void> | undefined;
let llmDeallocationTimer: ReturnType<typeof setTimeout> | undefined;
let llmDeallocationScheduleId = 0;
const extractionsInFlight = new Set<string>();

void startBackgroundWorker();

async function startBackgroundWorker(): Promise<void> {
  rpcClientReady = getBackendUrl().then((backendUrl) => {
    const client = new JsonRpcClient(backendUrl);
    client.start();
    return client;
  });

  await rpcClientReady;

  void ensureModelFilesAvailable().catch((error: unknown) => {
    console.error("failed to download LLM model files at startup", error);
  });
}

function isDetailJobFormat(format: JobDiscoveredMessage["format"]): boolean {
  return (
    format === JobFormat.BEST_MATCHES_DETAILS || format === JobFormat.DETAILS
  );
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (isLlmProgressMessage(msg)) {
    if (msg.done) {
      console.info(`LLM streaming finished (${msg.tokens} chunks)`);
    } else if (msg.tokens === 0) {
      console.info("LLM streaming started");
    } else {
      console.info(`LLM streaming progress (${msg.tokens} chunks)`);
    }
    return false;
  }

  if (!isContentMessage(msg)) {
    return false;
  }

  const tab = sender.tab?.index ?? "?";
  console.debug(`received from tab ${tab} ${JSON.stringify(msg)}`);

  void handleContentMessage(msg)
    .then(() => sendResponse({ ok: true }))
    .catch((error: unknown) => {
      console.error("failed to handle content message", error);
      sendResponse({ ok: false });
    });

  return true;
});

async function handleContentMessage(msg: Message): Promise<void> {
  switch (msg.type) {
    case MessageType.JOB_DISCOVERED:
      await handleJobDiscovered(msg);
      break;
    case MessageType.WORK_HISTORY_ITEM_DISCOVERED:
      await handleWorkHistoryItemDiscovered(msg);
      break;
    case MessageType.OTHER_JOB_ITEM_DISCOVERED:
      await handleOtherJobItemDiscovered(msg);
      break;
    default:
      break;
  }
}

async function handleJobDiscovered(msg: JobDiscoveredMessage): Promise<void> {
  if (!isDetailJobFormat(msg.format)) {
    return;
  }

  const rpcClient = await rpcClientReady;

  try {
    const job = await rpcClient.request<unknown>("job.get", { id: msg.id });
    if (job == null) {
      await extractJob(msg);
      return;
    }

    console.info(`job ${msg.id} already exists in backend`);
  } catch (error) {
    console.error(`failed to get job ${msg.id}`, error);
  }
}

async function handleWorkHistoryItemDiscovered(
  msg: WorkHistoryItemDiscoveredMessage,
): Promise<void> {
  if (typeof msg.fingerprint !== "string") {
    console.error("work history fingerprint must be a string", msg.fingerprint);
    return;
  }

  const rpcClient = await rpcClientReady;

  try {
    const item = await rpcClient.request<unknown>("workHistoryItem.get", {
      fingerprint: msg.fingerprint,
    });
    if (item === null) {
      extractWorkHistoryItem(msg);
    }
  } catch (error) {
    console.error(`failed to get work history item ${msg.fingerprint}`, error);
  }
}

async function handleOtherJobItemDiscovered(
  msg: OtherJobItemDiscoveredMessage,
): Promise<void> {
  const rpcClient = await rpcClientReady;

  try {
    await rpcClient.request("otherJobItem.addRelation", {
      src_job_id: msg.srcJobId,
      dst_job_id: msg.dstJobId,
    });
  } catch (error) {
    console.error(
      `failed to add other job relation ${msg.srcJobId} -> ${msg.dstJobId}`,
      error,
    );
  }
}

async function extractJob(msg: JobDiscoveredMessage): Promise<void> {
  if (extractionsInFlight.has(msg.id)) {
    console.debug(`job ${msg.id} extraction already in flight, skipping`);
    return;
  }

  extractionsInFlight.add(msg.id);
  console.info(`job ${msg.id} is going to be extracted using LLM`);

  try {
    const prompt = format(jobPrompt, {
      now: new Date().toISOString(),
      text: msg.text,
    });
    console.debug(`job ${msg.id} extraction prompt:\n${prompt}`);
    const result = await generateTokens(prompt);
    console.info(`job ${msg.id} extraction result: ${result}`);
  } catch (error) {
    console.error(`failed to extract job ${msg.id}`, error);
  } finally {
    extractionsInFlight.delete(msg.id);
  }
}

function extractWorkHistoryItem(msg: WorkHistoryItemDiscoveredMessage): void {
  console.info(
    `work history item ${msg.fingerprint} is going to be extracted using LLM`,
  );
}

function cancelScheduledLlmDeallocation(): void {
  llmDeallocationScheduleId += 1;

  if (llmDeallocationTimer === undefined) {
    return;
  }

  clearTimeout(llmDeallocationTimer);
  llmDeallocationTimer = undefined;
}

function scheduleLlmDeallocation(): void {
  cancelScheduledLlmDeallocation();

  const scheduleId = llmDeallocationScheduleId;

  void getLlmDeallocationDelayMs().then((delayMs) => {
    if (scheduleId !== llmDeallocationScheduleId) {
      return;
    }

    llmDeallocationTimer = setTimeout(() => {
      llmDeallocationTimer = undefined;
      void unloadModels().catch((error: unknown) => {
        console.error("failed to unload LLM models", error);
      });
    }, delayMs);
  });
}

async function ensureModelFilesAvailable(): Promise<void> {
  if (llmModelFilesLoading) {
    await llmModelFilesLoading;
    return;
  }

  llmModelFilesLoading = downloadLlmModelFiles();

  try {
    await llmModelFilesLoading;
  } finally {
    llmModelFilesLoading = undefined;
  }
}

async function downloadLlmModelFiles(): Promise<void> {
  const config = await getLlmConfig();

  await ensureModelAvailable(
    config.tokens.modelName,
    config.tokens.modelPath,
    config.tokens.modelUrl,
  );
  await ensureModelAvailable(
    config.embeddings.modelName,
    config.embeddings.modelPath,
    config.embeddings.modelUrl,
  );

  console.info("LLM model files ready in OPFS");
}

async function ensureLlmModelsLoaded(options: {
  message: boolean;
  embedding: boolean;
}): Promise<void> {
  if (llmModelsLoading) {
    await llmModelsLoading;
    return;
  }

  llmModelsLoading = loadLlmModelsIntoMemory(options);

  try {
    await llmModelsLoading;
  } finally {
    llmModelsLoading = undefined;
  }
}

function tokenModelLoadParams(
  config: Awaited<ReturnType<typeof getLlmConfig>>,
): NonNullable<Parameters<typeof loadModels>[0]> {
  const n_threads = resolveLlmThreadCount();

  return {
    modelPath: config.tokens.modelPath,
    options: {
      loadModelParams: {
        ...config.tokens.loadModelParams,
        n_threads,
      },
      completionParams: config.tokens.completionParams,
    },
  };
}

function embeddingModelLoadParams(
  config: Awaited<ReturnType<typeof getLlmConfig>>,
): NonNullable<Parameters<typeof loadModels>[1]> {
  const n_threads = resolveLlmThreadCount();

  return {
    modelPath: config.embeddings.modelPath,
    options: {
      loadModelParams: {
        ...config.embeddings.loadModelParams,
        n_threads,
      },
    },
  };
}

async function loadLlmModelsIntoMemory(options: {
  message: boolean;
  embedding: boolean;
}): Promise<void> {
  await ensureModelFilesAvailable();

  const loaded = await isModelLoaded();
  const needsMessage = options.message && !loaded.message;
  const needsEmbedding = options.embedding && !loaded.embedding;

  if (!needsMessage && !needsEmbedding) {
    return;
  }

  const config = await getLlmConfig();

  await loadModels(
    needsMessage ? tokenModelLoadParams(config) : null,
    needsEmbedding ? embeddingModelLoadParams(config) : null,
  );

  console.info(
    `LLM models loaded into memory (message=${needsMessage}, embedding=${needsEmbedding}, threads=${resolveLlmThreadCount()})`,
  );
}

async function generateTokens(text: string): Promise<string> {
  cancelScheduledLlmDeallocation();

  try {
    await ensureLlmModelsLoaded({ message: true, embedding: false });
    const config = await getLlmConfig();
    const prompt = text.endsWith("/no_think") ? text : `${text}\n/no_think`;
    console.info(`LLM generation started (${prompt.length} chars)`);
    const result = await generateMessage(
      prompt,
      config.tokens.completionParams,
    );
    console.info(`LLM generation finished (${result.length} chars)`);
    return result;
  } finally {
    scheduleLlmDeallocation();
  }
}

async function generateTextEmbedding(text: string): Promise<number[] | string> {
  cancelScheduledLlmDeallocation();

  try {
    await ensureLlmModelsLoaded({ message: false, embedding: true });
    return await generateEmbedding(text);
  } finally {
    scheduleLlmDeallocation();
  }
}

async function ensureModelAvailable(
  modelName: string,
  modelPath: string,
  modelUrl: string,
): Promise<void> {
  if (await getFile(modelPath)) {
    console.debug(`${modelPath} already exists in OPFS`);
    return;
  }

  await createDirectory("models");

  console.info(`Downloading ${modelName} into OPFS`);
  let lastLoggedPercent = -1;

  await downloadFile(modelUrl, modelPath, (downloaded, total) => {
    if (!total) {
      console.debug(`Downloaded ${downloaded} bytes of ${modelName}`);
      return;
    }

    const percent = Math.floor((downloaded / total) * 100);

    if (percent >= lastLoggedPercent + 5 || percent === 100) {
      lastLoggedPercent = percent;
      console.info(`Downloading ${modelName}: ${percent}%`);
    }
  });
}
