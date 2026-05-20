import { hashToDecimalString, stableStringify } from "./hash";
import { JobFormat, MessageType } from "./message";
import type { Message } from "./message";

console.info("starting gigscout content script");

type ElementState = {
  element: HTMLElement;
  timer?: number;
  send: (key: string) => void;
};

const elements = new Map<string, ElementState>();
const sentHashes = new Set<string>();

let lastHoveredJobId: string | null = null;
let lastHoveredWorkFingerprint: string | null = null;
let lastHoveredWorkElement: HTMLElement | null = null;

function getTextForMessage(
  element: HTMLElement,
  removalSelector?: string,
): string {
  if (!removalSelector || element.querySelector(removalSelector) === null) {
    return element.innerText;
  }
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(removalSelector).forEach((el) => el.remove());
  return clone.innerText;
}

function updateElement(
  key: string,
  send: (key: string) => void,
  element: HTMLElement,
) {
  const state = elements.get(key) ?? { element, send };
  state.element = element;
  state.send = send;

  if (state.timer) {
    clearTimeout(state.timer);
  }

  state.timer = window.setTimeout(() => {
    state.send(key);
  }, 1000);

  elements.set(key, state);
}

function getUrlPath() {
  return window.location.pathname.replace(/\/$/, "");
}

function getOutermostMatch(node: Node, selector: string): HTMLElement | null {
  let el: HTMLElement | null =
    node instanceof HTMLElement ? node : node.parentElement;

  let result: HTMLElement | null = null;

  while (el) {
    if (el.matches(selector)) {
      result = el;
    }
    el = el.parentElement;
  }

  return result;
}

function getInnermostMatch(node: Node, selector: string): HTMLElement | null {
  const el = node instanceof Element ? node : node.parentElement;
  return (el?.closest(selector) as HTMLElement | null) ?? null;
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

  const jobId = extractJobIdFromPath(getUrlPath());
  if (!jobId) {
    return null;
  }

  return { jobId, freelancerId, isJobHidden: true };
}

function extractStartDateFromInnerText(innerText: string): string | null {
  const match = innerText.match(
    /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+\d{4})\s+-\s+/,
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

type ExtractionRule = {
  match: (path: string) => boolean;
  selector: string;
  extractKey: (element: HTMLElement) => string | null;
  send: (key: string) => void;
  jobHover?: true;
};

const JOB_DETAILS_CONTENT_REMOVAL =
  '.extra-jobs-cards, [data-test="LocalTime"], [data-qa="client-location"] div span:last-child, li.ca-item:has(#last-viewed) span.value';

const JOB_DETAILS_VIEWER_REMOVAL =
  '.client-history-section, [data-test="about-client-location"] span:last-child, [data-test="activity-last-viewed"] .client-activity-value';

function createJobSend(format: JobFormat, removalSelector?: string) {
  return (key: string) => {
    const state = elements.get(key);
    if (!state) {
      return;
    }

    const text = getTextForMessage(state.element, removalSelector);

    sendMessageToBackground(
      {
        type: MessageType.JOB_DISCOVERED,
        id: key,
        format,
        text,
      },
      true,
    );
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

    const text = getTextForMessage(state.element);

    sendMessageToBackground(
      {
        type: MessageType.WORK_HISTORY_ITEM_DISCOVERED,
        fingerprint: key,
        jobId: ids.jobId,
        freelancerId: ids.freelancerId,
        isJobHidden: ids.isJobHidden,
        text,
      },
      true,
    );
  };
}

const PATH_BEST_MATCHES = "/nx/find-work/best-matches";
const PATH_BEST_MATCHES_DETAILS = /^\/nx\/find-work\/best-matches\/details\//;
const PATH_SEARCH_JOBS = "/nx/search/jobs";
const PATH_SEARCH_JOBS_DETAILS = /^\/nx\/search\/jobs\/details\//;
const PATH_JOB_DETAILS_VIEWER = /^\/nx\/s\/job-details-viewer\/jobs\//;

const JOB_DETAILS_FORMAT_PATHS = [
  PATH_BEST_MATCHES_DETAILS,
  PATH_SEARCH_JOBS_DETAILS,
];

const WORK_HISTORY_PATHS = [
  ...JOB_DETAILS_FORMAT_PATHS,
  PATH_JOB_DETAILS_VIEWER,
];

const WORK_ITEM_HOVER_SELECTOR =
  ".extra-jobs-cards .item, .client-history-section .item, .history-item";

function matchesWorkHistoryPath(path: string): boolean {
  return WORK_HISTORY_PATHS.some((pattern) => pattern.test(path));
}

const PATH_EXTRACTOR_RULES: ExtractionRule[] = [
  {
    match: (path: string) => path === PATH_BEST_MATCHES,
    selector: "[data-ev-opening_uid]:not(button)",
    extractKey: (job: HTMLElement) => job.getAttribute("data-ev-opening_uid"),
    send: createJobSend(JobFormat.BEST_MATCHES),
    jobHover: true,
  },
  {
    match: (path: string) => PATH_BEST_MATCHES_DETAILS.test(path),
    selector: ".job-details-content",
    extractKey: () => extractJobIdFromPath(getUrlPath()),
    send: createJobSend(
      JobFormat.BEST_MATCHES_DETAILS,
      JOB_DETAILS_CONTENT_REMOVAL,
    ),
    jobHover: true,
  },
  {
    match: (path: string) => path === PATH_SEARCH_JOBS,
    selector: "[data-ev-job-uid]",
    extractKey: (job: HTMLElement) => job.getAttribute("data-ev-job-uid"),
    send: createJobSend(JobFormat.SEARCH),
    jobHover: true,
  },
  {
    match: (path: string) => PATH_SEARCH_JOBS_DETAILS.test(path),
    selector: ".job-details-content",
    extractKey: () => extractJobIdFromPath(getUrlPath()),
    send: createJobSend(JobFormat.SEARCH_DETAILS, JOB_DETAILS_CONTENT_REMOVAL),
    jobHover: true,
  },
  {
    match: (path: string) => PATH_JOB_DETAILS_VIEWER.test(path),
    selector: ".job-details-viewer-content",
    extractKey: () => extractJobIdFromPath(getUrlPath()),
    send: createJobSend(JobFormat.DETAILS, JOB_DETAILS_VIEWER_REMOVAL),
    jobHover: true,
  },
  {
    match: matchesWorkHistoryPath,
    selector: WORK_ITEM_HOVER_SELECTOR,
    extractKey: workItemFingerprint,
    send: createWorkHistorySend(),
  },
];

function rulesForPath(path: string, jobHoverOnly = false): ExtractionRule[] {
  return PATH_EXTRACTOR_RULES.filter(
    (r) => r.match(path) && (!jobHoverOnly || r.jobHover),
  );
}

function processElementForRules(element: HTMLElement, rules: ExtractionRule[]) {
  for (const rule of rules) {
    for (const match of element.querySelectorAll<HTMLElement>(rule.selector)) {
      const key = rule.extractKey(match);
      if (key === null) {
        continue;
      }
      updateElement(key, rule.send, match);
    }
  }
}

function scanMatchingElements(path: string) {
  processElementForRules(document.body, rulesForPath(path));
}

function clearHoverState() {
  lastHoveredJobId = null;
  lastHoveredWorkFingerprint = null;
  lastHoveredWorkElement = null;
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

  const path = getUrlPath();

  if (matchesWorkHistoryPath(path)) {
    const workEl = getInnermostMatch(target, WORK_ITEM_HOVER_SELECTOR);
    if (workEl) {
      if (workEl === lastHoveredWorkElement) {
        return;
      }
      const key = workItemFingerprint(workEl);
      if (key === null) {
        return;
      }
      lastHoveredWorkElement = workEl;
      if (lastHoveredWorkFingerprint !== key) {
        lastHoveredWorkFingerprint = key;
        lastHoveredJobId = null;
        sendMessageToBackground({
          type: MessageType.WORK_HISTORY_ITEM_HOVERED,
          fingerprint: key,
        });
      }
      return;
    }
  }

  const rules = rulesForPath(path, true);
  for (const rule of rules) {
    const element = getInnermostMatch(target, rule.selector);
    if (!element) {
      continue;
    }

    const key = rule.extractKey(element);
    if (key === null) {
      continue;
    }

    if (lastHoveredJobId === key) {
      return;
    }
    lastHoveredJobId = key;
    lastHoveredWorkFingerprint = null;
    sendMessageToBackground({
      type: MessageType.JOB_HOVERED,
      id: key,
    });
    return;
  }

  clearHoverState();
}

function handleKeyUp(event: KeyboardEvent) {
  if (event.key === "Control") {
    clearHoverState();
  }
}

const elementObserver = new MutationObserver((mutations) => {
  const path = getUrlPath();
  const rules = PATH_EXTRACTOR_RULES.filter((r) => r.match(path));
  if (rules.length === 0) {
    return;
  }

  for (const m of mutations) {
    for (const rule of rules) {
      const element = getOutermostMatch(m.target, rule.selector);
      if (!element) {
        continue;
      }

      const key = rule.extractKey(element);
      if (key === null) {
        continue;
      }

      updateElement(key, rule.send, element);
    }

    for (const node of m.addedNodes) {
      if (node instanceof HTMLElement) {
        processElementForRules(node, rules);
      }
    }
  }
});

scanMatchingElements(getUrlPath());

elementObserver.observe(document.body, {
  subtree: true,
  childList: true,
  attributes: true,
  characterData: true,
});

document.addEventListener("pointermove", handlePointerMove);
document.addEventListener("keyup", handleKeyUp);
