import {
  DataExtractionError,
  extractAndValidate,
  jobActivityObservationValidator,
  jobDataValidator,
  logExtractedValidationFailure,
  workHistoryItemDataValidator,
} from "./data-extractor";
import type { JsonObjectSchema } from "./data-extractor";
import jobActivityObservationSchema from "../generated/schemas/job-activity-observation.schema.json";
import jobDataSchema from "../generated/schemas/job.schema.json";
import workHistoryItemDataSchema from "../generated/schemas/work-history-item.schema.json";
import { hashToDecimalString, stableStringify } from "./hash";
import { MessageType } from "./message";
import type {
  JobActivityObservation,
  JobData,
  Message,
  WorkHistoryItemData,
} from "./message";

console.info("starting gigscout content script");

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
  const input = document.querySelector<HTMLInputElement>("#job-link-input");
  if (!input?.value) {
    return null;
  }

  return extractJobIdFromPath(input.value);
}

function extractJobIdFromPage(): string | null {
  return extractJobIdFromJobLinkInput() ?? extractJobIdFromPath(getUrlPath());
}

function getUserId(): string | null {
  const link = document.querySelector<HTMLAnchorElement>(".nav-user-info-link");
  if (!link) {
    return null;
  }

  return extractJobIdFromPath(link.getAttribute("href") ?? link.href);
}

function extractFreelancerIdFromWorkItem(item: HTMLElement): string | null {
  const link = item.querySelector<HTMLAnchorElement>(
    'a[href*="/freelancers/~"]',
  );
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

function extractWorkHistoryIds(
  item: HTMLElement,
): { jobId: string; freelancerId: string | null; isJobHidden: boolean } | null {
  const freelancerId = extractFreelancerIdFromWorkItem(item);

  const jobLink = item.querySelector<HTMLAnchorElement>(
    'a.js-job-link, a[href*="/jobs/~"]',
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
  const dateRange = item.querySelector('[data-test="history-item-date-range"]');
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

  const link = item.querySelector<HTMLAnchorElement>('a[href*="/jobs/~"]');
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
        jobDataSchema as JsonObjectSchema,
        jobDataValidator,
      ) as JobData;

      const activityObservation = extractAndValidate(
        state.element,
        jobActivityObservationSchema as JsonObjectSchema,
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
        workHistoryItemDataSchema as JsonObjectSchema,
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

const workHistoryItemRule: ExtractionRule = {
  selector: ".extra-jobs-cards .item, .client-history-section .history-item",
  itemKind: "work_history",
  extractKey: workItemFingerprint,
  send: createWorkHistorySend(),
};

const otherJobItemRule: ExtractionRule = {
  selector: ".other-jobs li, .other-open-jobs li",
  itemKind: "other_job_item",
  extractKey: otherJobItemFingerprint,
  send: createOtherJobItemSend(),
};

const bestMatchesJobTileRule: ExtractionRule = {
  selector: "[data-ev-opening_uid]:not(button)",
  itemKind: "job",
  extractKey: (job) => job.getAttribute("data-ev-opening_uid"),
};

const searchJobTileRule: ExtractionRule = {
  selector: "article.job-tile[data-ev-job-uid]",
  itemKind: "job",
  extractKey: (job) => job.getAttribute("data-ev-job-uid"),
};

const jobDetailsContentRule: ExtractionRule = {
  selector: ".job-details-content",
  itemKind: "job",
  extractKey: () => extractJobIdFromPage(),
  send: createJobSend(),
};

const jobDetailsViewerRule: ExtractionRule = {
  selector: ".job-details-viewer-content",
  itemKind: "job",
  extractKey: () => extractJobIdFromPage(),
  send: createJobSend(),
};

const EXTRACTION_RULES = [
  workHistoryItemRule,
  otherJobItemRule,
  bestMatchesJobTileRule,
  searchJobTileRule,
  jobDetailsContentRule,
  jobDetailsViewerRule,
];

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
    sendMessageToBackground({
      type: MessageType.JOB_HOVERED,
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
    sendMessageToBackground({
      type: MessageType.OTHER_JOB_ITEM_HOVERED,
      srcJobId: ids.srcJobId,
      dstJobId: ids.dstJobId,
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
    sendMessageToBackground({
      type: MessageType.WORK_HISTORY_ITEM_HOVERED,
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

initialScan();

elementObserver.observe(document.body, {
  subtree: true,
  childList: true,
  attributes: true,
  characterData: true,
});

document.addEventListener("pointermove", handlePointerMove);
document.addEventListener("keyup", handleKeyUp);
