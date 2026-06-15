import { updateConfig } from "./config-updater";
import {
  JsonRpcClient,
  isRetryableInsightRpcError,
} from "./json-rpc-client";
import {
  MessageType,
  isContentMessage,
  type BackgroundMessage,
  type Insight,
  type InsightRequestMessage,
  type JobDiscoveredMessage,
  type Message,
  type OtherJobItemDiscoveredMessage,
  type WorkHistoryItemDiscoveredMessage,
} from "./message";
import { getBackendUrl } from "./storage";

const CONFIG_UPDATE_ALARM = "config-update";
const CONFIG_UPDATE_PERIOD_MINUTES = 5;

const ONBOARDING_URL = chrome.runtime.getURL("onboarding.html");

function openOnboardingTab(): void {
  void chrome.tabs.create({ url: ONBOARDING_URL });
}

console.info("starting gigscout background worker");

let rpcClientReady: Promise<JsonRpcClient>;

void startBackgroundWorker();

async function startBackgroundWorker(): Promise<void> {
  rpcClientReady = getBackendUrl().then((backendUrl) => {
    const client = new JsonRpcClient(backendUrl);
    client.start();
    return client;
  });

  chrome.alarms.create(CONFIG_UPDATE_ALARM, {
    periodInMinutes: CONFIG_UPDATE_PERIOD_MINUTES,
  });
  void updateConfig();

  await rpcClientReady;
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CONFIG_UPDATE_ALARM) {
    void updateConfig();
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    openOnboardingTab();
  }
});

chrome.action.onClicked.addListener(() => {
  openOnboardingTab();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!isContentMessage(msg)) {
    return false;
  }

  const tab = sender.tab?.index ?? "?";
  console.debug(`received from tab ${tab} ${JSON.stringify(msg)}`);

  void handleContentMessage(msg, sender.tab?.id)
    .then(() => sendResponse({ ok: true }))
    .catch((error: unknown) => {
      console.error("failed to handle content message", error);
      sendResponse({ ok: false });
    });

  return true;
});

/** Single place where messages are sent to (and logged toward) a content script. */
function sendMessageToContent(tabId: number, msg: BackgroundMessage): void {
  console.info(`sent to tab ${tabId} ${JSON.stringify(msg)}`);
  void chrome.tabs.sendMessage(tabId, msg);
}

async function handleContentMessage(
  msg: Message,
  tabId: number | undefined,
): Promise<void> {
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
    case MessageType.JOB_INSIGHT_REQUESTED:
    case MessageType.WORK_HISTORY_ITEM_INSIGHT_REQUESTED:
      await handleInsightRequested(msg, tabId);
      break;
    default:
      break;
  }
}

async function handleJobDiscovered(msg: JobDiscoveredMessage): Promise<void> {
  if (msg.preview) {
    return;
  }

  const rpcClient = await rpcClientReady;

  try {
    await rpcClient.request("job.submit_job", {
      id: msg.id,
      data: msg.data,
      activity_observation: msg.activityObservation,
    });
    console.info(`job ${msg.id} submitted to backend`);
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
    await rpcClient.request("job.submit_work_history_item", {
      fingerprint: msg.fingerprint,
      job: msg.jobId,
      freelancer_id: msg.freelancerId,
      is_job_hidden: msg.isJobHidden,
      data: msg.data,
    });
    console.info(`work history item ${msg.fingerprint} submitted to backend`);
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
    await rpcClient.request("job.submit_other_job_relation", {
      src_job_id: msg.srcJobId,
      dst_job_id: msg.dstJobId,
    });
    console.info(
      `other job relation ${msg.srcJobId} -> ${msg.dstJobId} submitted to backend`,
    );
  } catch (error) {
    console.error(
      `failed to add other job relation ${msg.srcJobId} -> ${msg.dstJobId}`,
      error,
    );
  }
}

async function fetchInsight(
  source: InsightRequestMessage,
): Promise<Insight> {
  const rpcClient = await rpcClientReady;

  for (;;) {
    try {
      if (source.type === MessageType.JOB_INSIGHT_REQUESTED) {
        return (
          (await rpcClient.request<Insight>("job.get_job_insight", {
            id: source.id,
          })) ?? {}
        );
      }

      return (
        (await rpcClient.request<Insight>("job.get_work_history_item_insight", {
          fingerprint: source.fingerprint,
        })) ?? {}
      );
    } catch (error) {
      if (!isRetryableInsightRpcError(error)) {
        throw error;
      }
      console.info("insight request retrying after rate limit or disconnect");
    }
  }
}

async function handleInsightRequested(
  source: InsightRequestMessage,
  tabId: number | undefined,
): Promise<void> {
  try {
    const insight = await fetchInsight(source);
    deliverInsight(tabId, source, insight);
  } catch (error) {
    console.error("failed to fetch insight", source, error);
  }
}

function deliverInsight(
  tabId: number | undefined,
  source: InsightRequestMessage,
  insight: Insight,
): void {
  if (tabId === undefined) {
    console.error("cannot deliver insight: missing tab id", source);
    return;
  }

  sendMessageToContent(tabId, {
    type: MessageType.INSIGHT_RECEIVED,
    source,
    insight,
  });
}
