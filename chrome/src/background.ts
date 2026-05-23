import { JsonRpcClient } from "./json-rpc-client";
import {
  JobFormat,
  MessageType,
  type JobDiscoveredMessage,
  type Message,
  type OtherJobItemDiscoveredMessage,
  type WorkHistoryItemDiscoveredMessage,
} from "./message";
import {
  generateEmbedding,
  generateMessage,
  loadModels,
  unloadModels,
} from "./llm";
import { createDirectory, downloadFile, getFile } from "./opfs";
import { getBackendUrl } from "./storage";

console.info("starting gigscout background worker");

const TOKENS_MODEL_NAME = "Qwen3-1.7B-Q4_K_M.gguf";
const TOKENS_MODEL_PATH = `models/${TOKENS_MODEL_NAME}`;
const TOKENS_MODEL_Url =
  "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf";
const EMBEDDINGS_MODEL_NAME = "embeddinggemma-300M-qat-Q4_0.gguf";
const EMBEDDINGS_MODEL_PATH = `models/${EMBEDDINGS_MODEL_NAME}`;
const EMBEDDINGS_MODEL_Url =
  "https://huggingface.co/ggml-org/embeddinggemma-300M-qat-q4_0-GGUF/resolve/main/embeddinggemma-300M-qat-Q4_0.gguf";

let rpcClientReady: Promise<JsonRpcClient>;

void startBackgroundWorker();

async function startBackgroundWorker(): Promise<void> {
  rpcClientReady = getBackendUrl().then((backendUrl) => {
    const client = new JsonRpcClient(backendUrl);
    client.start();
    return client;
  });

  await rpcClientReady;
  void runStartupLlmSanityTest();
}

function isDetailJobFormat(format: JobDiscoveredMessage["format"]): boolean {
  return (
    format === JobFormat.BEST_MATCHES_DETAILS || format === JobFormat.DETAILS
  );
}

chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse) => {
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
      extractJob(msg);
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
    console.error(
      "work history fingerprint must be a string",
      msg.fingerprint,
    );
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
    console.error(
      `failed to get work history item ${msg.fingerprint}`,
      error,
    );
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

function extractJob(msg: JobDiscoveredMessage): void {
  console.info(`job ${msg.id} is going to be extracted using LLM`);
}

function extractWorkHistoryItem(msg: WorkHistoryItemDiscoveredMessage): void {
  console.info(
    `work history item ${msg.fingerprint} is going to be extracted using LLM`,
  );
}

async function runStartupLlmSanityTest(): Promise<void> {
  try {
    await ensureModelAvailable(
      TOKENS_MODEL_NAME,
      TOKENS_MODEL_PATH,
      TOKENS_MODEL_Url,
    );
    await ensureModelAvailable(
      EMBEDDINGS_MODEL_NAME,
      EMBEDDINGS_MODEL_PATH,
      EMBEDDINGS_MODEL_Url,
    );
    await loadModels(
      {
        modelPath: TOKENS_MODEL_PATH,
        options: {
          loadModelParams: {
            n_ctx: 1024,
            n_threads: 1,
            n_gpu_layers: 0,
          },
          completionParams: {
            max_tokens: 32,
            temperature: 0,
          },
        },
      },
      {
        modelPath: EMBEDDINGS_MODEL_PATH,
        options: {
          loadModelParams: {
            embeddings: true,
            n_ctx: 512,
            n_threads: 1,
            n_gpu_layers: 0,
          },
        },
      },
    );

    const result = await generateMessage(
      "Compute 5!. Reply with only the number. /no_think",
    );
    console.info("LLM sanity test result:", result);

    const embedding = await generateEmbedding("backend rust json-rpc job");
    console.info(
      "LLM embedding sanity test dimensions:",
      Array.isArray(embedding) ? embedding.length : "base64",
    );
  } catch (error) {
    console.error("LLM sanity test failed", error);
  } finally {
    await unloadModels();
    console.info("LLM sanity test resources freed");
  }
}

async function ensureModelAvailable(
  modelName: string,
  modelPath: string,
  modelUrl: string,
): Promise<void> {
  if (await getFile(modelPath)) {
    console.info(`${modelPath} already exists in OPFS`);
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
