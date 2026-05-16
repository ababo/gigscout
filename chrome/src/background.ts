import { MessageType, type Message } from "./message";
import {
  generateEmbedding,
  generateMessage,
  loadModels,
  unloadModels,
} from "./llm";
import { createDirectory, downloadFile, getFile } from "./opfs";

console.info("starting gigscout background worker");

const TOKENS_MODEL_NAME = "Qwen3-1.7B-Q4_K_M.gguf";
const TOKENS_MODEL_PATH = `models/${TOKENS_MODEL_NAME}`;
const TOKENS_MODEL_URL =
  "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf";
const EMBEDDINGS_MODEL_NAME = "embeddinggemma-300M-qat-Q4_0.gguf";
const EMBEDDINGS_MODEL_PATH = `models/${EMBEDDINGS_MODEL_NAME}`;
const EMBEDDINGS_MODEL_URL =
  "https://huggingface.co/ggml-org/embeddinggemma-300M-qat-q4_0-GGUF/resolve/main/embeddinggemma-300M-qat-Q4_0.gguf";

chrome.runtime.onMessage.addListener((msg: Message, sender) => {
  if (msg.type === MessageType.JOB) {
    console.debug(
      `received ${msg.format} job ${msg.id} from tab ${sender.tab?.index}`,
    );
  }
});

void runStartupLLMSanityTest();

async function runStartupLLMSanityTest(): Promise<void> {
  try {
    await ensureModelAvailable(
      TOKENS_MODEL_NAME,
      TOKENS_MODEL_PATH,
      TOKENS_MODEL_URL,
    );
    await ensureModelAvailable(
      EMBEDDINGS_MODEL_NAME,
      EMBEDDINGS_MODEL_PATH,
      EMBEDDINGS_MODEL_URL,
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
