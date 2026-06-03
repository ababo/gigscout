import {
  DataExtractionError,
  extractAndValidate,
  jobActivityObservationValidator,
  jobDataValidator,
  logExtractedValidationFailure,
  workHistoryItemDataValidator,
} from "./data-extractor";
import type { JsonObjectSchema } from "./data-extractor";
import { hashToDecimalString, stableStringify } from "./hash";
import { MessageType, isBackgroundMessage } from "./message";
import type {
  BackgroundMessage,
  Insight,
  InsightReceivedMessage,
  JobActivityObservation,
  JobData,
  JobInsightRequestedMessage,
  Message,
  WorkHistoryItemData,
  WorkHistoryItemInsightRequestedMessage,
} from "./message";
import { getConfigData } from "./storage";

console.info("starting gigscout content script");

const JOB_SCHEMA_FILE = "schemas/job.schema.json";
const JOB_ACTIVITY_OBSERVATION_SCHEMA_FILE =
  "schemas/job-activity-observation.schema.json";
const WORK_HISTORY_ITEM_SCHEMA_FILE = "schemas/work-history-item.schema.json";
const LAYOUT_FILE = "layout.json";

/** Selector and DOM-attribute names sourced from the downloaded layout.json. */
type Selectors = {
  jobLinkInput: string;
  navUserInfoLink: string;
  freelancerLink: string;
  workItemJobLink: string;
  workItemDateRange: string;
  jobLink: string;
  workHistoryItem: string;
  otherJobItem: string;
  bestMatchesJobTile: string;
  bestMatchesJobTileAttr: string;
  searchJobTile: string;
  searchJobTileAttr: string;
  jobDetailsContent: string;
  jobDetailsViewer: string;
};

// Populated from storage during startup; extraction stays disabled until then.
let selectors: Selectors;
let jobDataSchema: JsonObjectSchema;
let jobActivityObservationSchema: JsonObjectSchema;
let workHistoryItemDataSchema: JsonObjectSchema;
let EXTRACTION_RULES: ExtractionRule[] = [];

type ElementState = {
  element: HTMLElement;
  timer?: number;
  send: (key: string) => void;
};

const elements = new Map<string, ElementState>();
const sentHashes = new Set<string>();

let lastHoveredJobId: string | null = null;
let lastHoveredJobElement: HTMLElement | null = null;
let lastHoveredWorkFingerprint: string | null = null;
let lastHoveredWorkElement: HTMLElement | null = null;
let lastHoveredOtherJobFingerprint: string | null = null;
let lastHoveredOtherJobElement: HTMLElement | null = null;

function updateElement(
  key: string,
  send: (key: string) => void,
  element: HTMLElement,
  resetTimer = true,
) {
  const state = elements.get(key) ?? { element, send };
  state.element = element;
  state.send = send;

  if (resetTimer) {
    if (state.timer) {
      clearTimeout(state.timer);
    }

    state.timer = window.setTimeout(() => {
      state.send(key);
    }, 2000);
  }

  elements.set(key, state);
}

function getUrlPath() {
  return window.location.pathname.replace(/\/$/, "");
}

function extractJobIdFromPath(path: string): string | null {
  const match = path.match(/~0[12]([0-9a-f]+)/i);
  if (!match?.[1]) {
    return null;
  }

  const EXPECTED_LENGTH = 19;
  const raw = match[1];

  if (raw.length >= EXPECTED_LENGTH) {
    return raw.slice(-EXPECTED_LENGTH);
  }

  return raw;
}

function extractJobIdFromJobLinkInput(): string | null {
  const input = document.querySelector<HTMLInputElement>(
    selectors.jobLinkInput,
  );
  if (!input?.value) {
    return null;
  }

  return extractJobIdFromPath(input.value);
}

function extractJobIdFromPage(): string | null {
  return extractJobIdFromJobLinkInput() ?? extractJobIdFromPath(getUrlPath());
}

function getUserId(): string | null {
  const link = document.querySelector<HTMLAnchorElement>(
    selectors.navUserInfoLink,
  );
  if (!link) {
    return null;
  }

  return extractJobIdFromPath(link.getAttribute("href") ?? link.href);
}

function extractFreelancerIdFromWorkItem(item: HTMLElement): string | null {
  const link = item.querySelector<HTMLAnchorElement>(selectors.freelancerLink);
  if (!link) {
    return null;
  }

  return extractJobIdFromPath(link.getAttribute("href") ?? link.href);
}

function sendMessageToBackground(msg: Message, dedupe = false) {
  if (dedupe) {
    const hash = hashToDecimalString(
      stableStringify(msg as Record<string, unknown>),
    );
    if (sentHashes.has(hash)) {
      return;
    }
    sentHashes.add(hash);
  }
  console.debug(`sent to background worker ${JSON.stringify(msg)}`);
  chrome.runtime.sendMessage(msg);
}

type InsightRequest =
  | JobInsightRequestedMessage
  | WorkHistoryItemInsightRequestedMessage;

const EMPTY_INSIGHT: Insight = {};
const insightCache = new Map<string, Insight>();

// Placeholder popup target. Rendering inside it is out of scope for now.
let popupFrame: HTMLIFrameElement | null = null;

function ensurePopupFrame(): HTMLIFrameElement {
  if (popupFrame) {
    return popupFrame;
  }
  const frame = document.createElement("iframe");
  frame.style.display = "none";
  document.documentElement.appendChild(frame);
  popupFrame = frame;
  return frame;
}

function insightCacheKey(request: InsightRequest): string {
  if (request.type === MessageType.JOB_INSIGHT_REQUESTED) {
    return `job:${request.id}`;
  }
  return `work_history:${request.fingerprint}`;
}

function forwardToPopup(msg: InsightReceivedMessage): void {
  console.debug(`sent to panel ${JSON.stringify(msg)}`);
  ensurePopupFrame().contentWindow?.postMessage(msg, "*");
}

function requestInsight(request: InsightRequest): void {
  const key = insightCacheKey(request);
  if (insightCache.has(key)) {
    forwardToPopup({
      type: MessageType.INSIGHT_RECEIVED,
      source: request,
      insight: insightCache.get(key) ?? EMPTY_INSIGHT,
    });
    return;
  }
  sendMessageToBackground(request);
}

// Single place where messages from the background worker are received and logged.
chrome.runtime.onMessage.addListener((msg) => {
  if (!isBackgroundMessage(msg)) {
    return;
  }
  console.info(`received from background worker ${JSON.stringify(msg)}`);
  handleBackgroundMessage(msg);
});

function handleBackgroundMessage(msg: BackgroundMessage): void {
  switch (msg.type) {
    case MessageType.INSIGHT_RECEIVED:
      insightCache.set(insightCacheKey(msg.source), msg.insight);
      forwardToPopup(msg);
      break;
    default:
      break;
  }
}

function extractWorkHistoryIds(
  item: HTMLElement,
): { jobId: string; freelancerId: string | null; isJobHidden: boolean } | null {
  const freelancerId = extractFreelancerIdFromWorkItem(item);

  const jobLink = item.querySelector<HTMLAnchorElement>(
    selectors.workItemJobLink,
  );
  if (jobLink) {
    const jobId = extractJobIdFromPath(
      jobLink.getAttribute("href") ?? jobLink.href,
    );
    if (jobId) {
      return { jobId, freelancerId, isJobHidden: false };
    }
  }

  const jobId = extractJobIdFromPage();
  if (!jobId) {
    return null;
  }

  return { jobId, freelancerId, isJobHidden: true };
}

function extractStartDateFromInnerText(innerText: string): string | null {
  const match = innerText.match(
    /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(?:\d{1,2},\s+)?\d{4})\s+-\s+/,
  );
  return match?.[1] ?? null;
}

function extractStartDateFromWorkItem(item: HTMLElement): string | null {
  const dateRange = item.querySelector(selectors.workItemDateRange);
  const text = dateRange?.textContent?.trim() || item.innerText;
  return extractStartDateFromInnerText(text);
}

function workItemFingerprint(item: HTMLElement): string | null {
  const ids = extractWorkHistoryIds(item);
  if (!ids) {
    return null;
  }

  const input: Record<string, unknown> = {
    jobId: ids.jobId,
    freelancerId: ids.freelancerId,
    isJobHidden: ids.isJobHidden,
  };
  if (ids.isJobHidden || ids.freelancerId === null) {
    const startDate = extractStartDateFromWorkItem(item);
    if (startDate !== null) {
      input.startDate = startDate;
    }
  }

  const inputStr = stableStringify(input);
  const hash = hashToDecimalString(inputStr);
  console.debug(`fingerprint ${hash} components ${inputStr}`);
  return hash;
}

function extractOtherJobItemIds(
  item: HTMLElement,
): { srcJobId: string; dstJobId: string } | null {
  const srcJobId = extractJobIdFromPage();
  if (!srcJobId) {
    return null;
  }

  const link = item.querySelector<HTMLAnchorElement>(selectors.jobLink);
  if (!link) {
    return null;
  }

  const dstJobId = extractJobIdFromPath(link.getAttribute("href") ?? link.href);
  if (!dstJobId) {
    return null;
  }

  return { srcJobId, dstJobId };
}

function otherJobItemFingerprint(item: HTMLElement): string | null {
  const ids = extractOtherJobItemIds(item);
  if (!ids) {
    return null;
  }

  const inputStr = stableStringify({
    srcJobId: ids.srcJobId,
    dstJobId: ids.dstJobId,
  });
  const hash = hashToDecimalString(inputStr);
  console.debug(`other job item fingerprint ${hash} components ${inputStr}`);
  return hash;
}

type ExtractionRule = {
  selector: string;
  itemKind: "job" | "work_history" | "other_job_item";
  extractKey: (element: HTMLElement) => string | null;
  send?: (key: string) => void;
};

function createJobSend() {
  return (key: string) => {
    const state = elements.get(key);
    if (!state) {
      return;
    }

    if (getUserId() === null) {
      return;
    }

    try {
      const observedData = extractAndValidate(
        state.element,
        jobDataSchema,
        jobDataValidator,
      ) as JobData;

      const activityObservation = extractAndValidate(
        state.element,
        jobActivityObservationSchema,
        jobActivityObservationValidator,
      ) as JobActivityObservation;

      sendMessageToBackground(
        {
          type: MessageType.JOB_DISCOVERED,
          id: key,
          data: observedData,
          activityObservation,
        },
        true,
      );
    } catch (error) {
      if (error instanceof DataExtractionError) {
        logExtractedValidationFailure(
          `job ${key}`,
          error.extractedData,
          error.validationErrors,
        );
        return;
      }

      console.error(`failed to extract job ${key}`, error);
    }
  };
}

function createWorkHistorySend() {
  return (key: string) => {
    const state = elements.get(key);
    if (!state) {
      return;
    }

    const ids = extractWorkHistoryIds(state.element);
    if (!ids) {
      return;
    }

    try {
      const data = extractAndValidate(
        state.element,
        workHistoryItemDataSchema,
        workHistoryItemDataValidator,
      ) as WorkHistoryItemData;

      sendMessageToBackground(
        {
          type: MessageType.WORK_HISTORY_ITEM_DISCOVERED,
          fingerprint: key,
          jobId: ids.jobId,
          freelancerId: ids.freelancerId,
          isJobHidden: ids.isJobHidden,
          data,
        },
        true,
      );
    } catch (error) {
      if (error instanceof DataExtractionError) {
        logExtractedValidationFailure(
          `work history item ${key}`,
          error.extractedData,
          error.validationErrors,
        );
        return;
      }

      console.error(`failed to extract work history item ${key}`, error);
    }
  };
}

function createOtherJobItemSend() {
  return (key: string) => {
    const state = elements.get(key);
    if (!state) {
      return;
    }

    const ids = extractOtherJobItemIds(state.element);
    if (!ids) {
      return;
    }

    sendMessageToBackground(
      {
        type: MessageType.OTHER_JOB_ITEM_DISCOVERED,
        srcJobId: ids.srcJobId,
        dstJobId: ids.dstJobId,
      },
      true,
    );
  };
}

function buildExtractionRules(): ExtractionRule[] {
  return [
    {
      selector: selectors.workHistoryItem,
      itemKind: "work_history",
      extractKey: workItemFingerprint,
      send: createWorkHistorySend(),
    },
    {
      selector: selectors.otherJobItem,
      itemKind: "other_job_item",
      extractKey: otherJobItemFingerprint,
      send: createOtherJobItemSend(),
    },
    {
      selector: selectors.bestMatchesJobTile,
      itemKind: "job",
      extractKey: (job) => job.getAttribute(selectors.bestMatchesJobTileAttr),
    },
    {
      selector: selectors.searchJobTile,
      itemKind: "job",
      extractKey: (job) => job.getAttribute(selectors.searchJobTileAttr),
    },
    {
      selector: selectors.jobDetailsContent,
      itemKind: "job",
      extractKey: () => extractJobIdFromPage(),
      send: createJobSend(),
    },
    {
      selector: selectors.jobDetailsViewer,
      itemKind: "job",
      extractKey: () => extractJobIdFromPage(),
      send: createJobSend(),
    },
  ];
}

function findWinningRule(
  node: Node,
): { rule: ExtractionRule; element: HTMLElement } | null {
  let element: HTMLElement | null =
    node instanceof HTMLElement ? node : node.parentElement;

  while (element) {
    for (const rule of EXTRACTION_RULES) {
      if (element.matches(rule.selector)) {
        return { rule, element };
      }
    }
    element = element.parentElement;
  }

  return null;
}

function applyWinningRule(result: {
  rule: ExtractionRule;
  element: HTMLElement;
}) {
  if (!result.rule.send) {
    return;
  }

  const key = result.rule.extractKey(result.element);
  if (key === null) {
    return;
  }

  updateElement(key, result.rule.send, result.element, true);
}

function discoverInSubtree(root: HTMLElement) {
  const rootResult = findWinningRule(root);
  if (rootResult) {
    applyWinningRule(rootResult);
  }

  for (const rule of EXTRACTION_RULES) {
    if (!rule.send) {
      continue;
    }
    for (const element of root.querySelectorAll<HTMLElement>(rule.selector)) {
      const result = findWinningRule(element);
      if (result) {
        applyWinningRule(result);
      }
    }
  }
}

function initialScan() {
  discoverInSubtree(document.body);
}

function clearHoverState() {
  lastHoveredJobId = null;
  lastHoveredJobElement = null;
  lastHoveredWorkFingerprint = null;
  lastHoveredWorkElement = null;
  lastHoveredOtherJobFingerprint = null;
  lastHoveredOtherJobElement = null;
}

function handlePointerMove(event: PointerEvent) {
  if (!event.ctrlKey) {
    clearHoverState();
    return;
  }

  const target = event.target;
  if (!(target instanceof Node)) {
    clearHoverState();
    return;
  }

  const result = findWinningRule(target);
  if (!result) {
    clearHoverState();
    return;
  }

  const { rule, element } = result;

  if (rule.itemKind === "job") {
    if (element === lastHoveredJobElement) {
      return;
    }
    const key = rule.extractKey(element);
    if (key === null) {
      clearHoverState();
      return;
    }
    lastHoveredJobElement = element;
    if (lastHoveredJobId === key) {
      return;
    }
    lastHoveredJobId = key;
    lastHoveredWorkFingerprint = null;
    lastHoveredWorkElement = null;
    lastHoveredOtherJobFingerprint = null;
    lastHoveredOtherJobElement = null;
    requestInsight({
      type: MessageType.JOB_INSIGHT_REQUESTED,
      id: key,
    });
    return;
  }

  if (rule.itemKind === "other_job_item") {
    if (element === lastHoveredOtherJobElement) {
      return;
    }
    const key = rule.extractKey(element);
    if (key === null) {
      clearHoverState();
      return;
    }
    const ids = extractOtherJobItemIds(element);
    if (!ids) {
      clearHoverState();
      return;
    }
    lastHoveredOtherJobElement = element;
    if (lastHoveredOtherJobFingerprint === key) {
      return;
    }
    lastHoveredOtherJobFingerprint = key;
    lastHoveredJobId = null;
    lastHoveredJobElement = null;
    lastHoveredWorkFingerprint = null;
    lastHoveredWorkElement = null;
    requestInsight({
      type: MessageType.JOB_INSIGHT_REQUESTED,
      id: ids.dstJobId,
    });
    return;
  }

  if (element === lastHoveredWorkElement) {
    return;
  }
  const key = rule.extractKey(element);
  if (key === null) {
    clearHoverState();
    return;
  }
  lastHoveredWorkElement = element;
  if (lastHoveredWorkFingerprint !== key) {
    lastHoveredWorkFingerprint = key;
    lastHoveredJobId = null;
    lastHoveredJobElement = null;
    lastHoveredOtherJobFingerprint = null;
    lastHoveredOtherJobElement = null;
    requestInsight({
      type: MessageType.WORK_HISTORY_ITEM_INSIGHT_REQUESTED,
      fingerprint: key,
    });
  }
}

function handleKeyUp(event: KeyboardEvent) {
  if (event.key === "Control") {
    clearHoverState();
  }
}

const elementObserver = new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    const targetResult = findWinningRule(mutation.target);
    if (targetResult) {
      applyWinningRule(targetResult);
    }

    for (const node of mutation.addedNodes) {
      if (node instanceof HTMLElement) {
        discoverInSubtree(node);
      }
    }
  }
});

async function init(): Promise<void> {
  const config = await getConfigData();

  const rawSelectors = config[LAYOUT_FILE];
  const rawJobSchema = config[JOB_SCHEMA_FILE];
  const rawJobActivitySchema = config[JOB_ACTIVITY_OBSERVATION_SCHEMA_FILE];
  const rawWorkHistorySchema = config[WORK_HISTORY_ITEM_SCHEMA_FILE];

  if (
    rawSelectors === undefined ||
    rawJobSchema === undefined ||
    rawJobActivitySchema === undefined ||
    rawWorkHistorySchema === undefined
  ) {
    console.warn(
      "gigscout: config not downloaded yet; extraction disabled until reload",
    );
    return;
  }

  selectors = rawSelectors as Selectors;
  jobDataSchema = rawJobSchema as JsonObjectSchema;
  jobActivityObservationSchema = rawJobActivitySchema as JsonObjectSchema;
  workHistoryItemDataSchema = rawWorkHistorySchema as JsonObjectSchema;

  EXTRACTION_RULES = buildExtractionRules();

  initialScan();

  elementObserver.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });

  document.addEventListener("pointermove", handlePointerMove);
  document.addEventListener("keyup", handleKeyUp);
}

void init();
