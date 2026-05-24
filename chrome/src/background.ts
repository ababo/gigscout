import { JsonRpcClient } from "./json-rpc-client";
import {
  JobFormat,
  MessageType,
  isContentMessage,
  type JobDiscoveredMessage,
  type Message,
  type OtherJobItemDiscoveredMessage,
  type WorkHistoryItemDiscoveredMessage,
} from "./message";
import { getBackendUrl } from "./storage";

console.info("starting gigscout background worker");

let rpcClientReady: Promise<JsonRpcClient>;

void startBackgroundWorker();

async function startBackgroundWorker(): Promise<void> {
  rpcClientReady = getBackendUrl().then((backendUrl) => {
    const client = new JsonRpcClient(backendUrl);
    client.start();
    return client;
  });

  await rpcClientReady;
}

function isDetailJobFormat(format: JobDiscoveredMessage["format"]): boolean {
  return (
    format === JobFormat.BEST_MATCHES_DETAILS || format === JobFormat.DETAILS
  );
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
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
    if (job != null) {
      console.info(`job ${msg.id} already exists in backend`);
      return;
    }

    await rpcClient.request("job.add", {
      id: msg.id,
      observed_data: {
        format: msg.format,
        text: msg.text,
      },
    });
    console.info(`job ${msg.id} added to backend`);
  } catch (error) {
    console.error(`failed to handle job ${msg.id}`, error);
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
    if (item !== null) {
      return;
    }

    await rpcClient.request("workHistoryItem.add", {
      fingerprint: msg.fingerprint,
      job: msg.jobId,
      freelancer_id: msg.freelancerId,
      is_job_hidden: msg.isJobHidden,
      observed_data: { text: msg.text },
    });
    console.info(`work history item ${msg.fingerprint} added to backend`);
  } catch (error) {
    console.error(
      `failed to handle work history item ${msg.fingerprint}`,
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
