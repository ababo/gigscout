import { fnv1aHash, stableStringify } from "./hash";
import { JobFormat, MessageType } from "./message";
import type { Message } from "./message";

console.info("starting gigscout content script");

type ElementState = {
  element: HTMLElement;
  timer?: number;
  send: (id: string) => void;
};

const elements = new Map<string, ElementState>();
const sentHashes = new Set<number>();

const WORK_HISTORY_ELEMENT_PREFIX = "wh:";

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
  id: string,
  send: (id: string) => void,
  element: HTMLElement,
) {
  const state = elements.get(id) ?? { element, send };
  state.element = element;
  state.send = send;

  if (state.timer) {
    clearTimeout(state.timer);
  }

  state.timer = window.setTimeout(() => {
    state.send(id);
  }, 1000);

  elements.set(id, state);
}

function mutationRoots(mutation: MutationRecord): Node[] {
  const roots = [mutation.target];
  for (const node of mutation.addedNodes) {
    if (node instanceof HTMLElement) {
      roots.push(node);
    }
  }
  return roots;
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

function sendToBackground(storageKey: string, msg: Message) {
  const hash = fnv1aHash(stableStringify(msg as Record<string, unknown>));
  if (sentHashes.has(hash)) {
    return;
  }
  sentHashes.add(hash);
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

type ExtractionRule = {
  match: (path: string) => boolean;
  selector: string;
  extractId: (element: HTMLElement) => string | null;
  send: (id: string) => void;
};

const JOB_DETAILS_CONTENT_REMOVAL =
  '.extra-jobs-cards, [data-test="LocalTime"], [data-qa="client-location"] div span:last-child, li.ca-item:has(#last-viewed) span.value';

const JOB_DETAILS_VIEWER_REMOVAL =
  '.client-history-section, [data-test="about-client-location"] span:last-child, [data-test="activity-last-viewed"] .client-activity-value';

function createJobSend(format: JobFormat, removalSelector?: string) {
  return (id: string) => {
    const state = elements.get(id);
    if (!state) {
      return;
    }

    const text = getTextForMessage(state.element, removalSelector);

    sendToBackground(id, {
      type: MessageType.JOB,
      id: Number(id),
      format,
      text,
    });
  };
}

function createWorkHistorySend() {
  return (id: string) => {
    const state = elements.get(id);
    if (!state) {
      return;
    }

    const ids = extractWorkHistoryIds(state.element);
    if (!ids) {
      return;
    }

    const text = getTextForMessage(state.element);

    sendToBackground(id, {
      type: MessageType.WORK_HISTORY_ITEM,
      jobId: ids.jobId,
      freelancerId: ids.freelancerId,
      isJobHidden: ids.isJobHidden,
      text,
    });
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

function matchesWorkHistoryPath(path: string): boolean {
  return WORK_HISTORY_PATHS.some((pattern) => pattern.test(path));
}

const PATH_EXTRACTOR_RULES: ExtractionRule[] = [
  {
    match: (path: string) => path === PATH_BEST_MATCHES,
    selector: "[data-ev-opening_uid]:not(button)",
    extractId: (job: HTMLElement) => job.getAttribute("data-ev-opening_uid"),
    send: createJobSend(JobFormat.BEST_MATCHES),
  },
  {
    match: (path: string) => PATH_BEST_MATCHES_DETAILS.test(path),
    selector: ".job-details-content",
    extractId: (job: HTMLElement) => extractJobIdFromPath(getUrlPath()),
    send: createJobSend(
      JobFormat.BEST_MATCHES_DETAILS,
      JOB_DETAILS_CONTENT_REMOVAL,
    ),
  },
  {
    match: (path: string) => path === PATH_SEARCH_JOBS,
    selector: "[data-ev-job-uid]",
    extractId: (job: HTMLElement) => job.getAttribute("data-ev-job-uid"),
    send: createJobSend(JobFormat.SEARCH),
  },
  {
    match: (path: string) => PATH_SEARCH_JOBS_DETAILS.test(path),
    selector: ".job-details-content",
    extractId: (job: HTMLElement) => extractJobIdFromPath(getUrlPath()),
    send: createJobSend(JobFormat.SEARCH_DETAILS, JOB_DETAILS_CONTENT_REMOVAL),
  },
  {
    match: (path: string) => PATH_JOB_DETAILS_VIEWER.test(path),
    selector: ".job-details-viewer-content",
    extractId: (job: HTMLElement) => extractJobIdFromPath(getUrlPath()),
    send: createJobSend(JobFormat.DETAILS, JOB_DETAILS_VIEWER_REMOVAL),
  },
  {
    match: matchesWorkHistoryPath,
    selector:
      ".extra-jobs-cards .item, .client-history-section .item, .history-item",
    extractId: (item: HTMLElement) => {
      const ids = extractWorkHistoryIds(item);
      return ids
        ? `${WORK_HISTORY_ELEMENT_PREFIX}${ids.jobId}:${ids.freelancerId ?? "null"}`
        : null;
    },
    send: createWorkHistorySend(),
  },
];

function scanMatchingElements(path: string) {
  const rules = PATH_EXTRACTOR_RULES.filter((r) => r.match(path));
  for (const rule of rules) {
    for (const element of document.querySelectorAll<HTMLElement>(
      rule.selector,
    )) {
      const id = rule.extractId(element);
      if (!id) {
        continue;
      }
      updateElement(id, rule.send, element);
    }
  }
}

const elementObserver = new MutationObserver((mutations) => {
  const path = getUrlPath();
  const rules = PATH_EXTRACTOR_RULES.filter((r) => r.match(path));
  if (rules.length === 0) {
    return;
  }

  for (const m of mutations) {
    for (const root of mutationRoots(m)) {
      for (const rule of rules) {
        const element = getOutermostMatch(root, rule.selector);
        if (!element) {
          continue;
        }

        const id = rule.extractId(element);
        if (!id) {
          continue;
        }

        updateElement(id, rule.send, element);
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
