import { JobFormat } from "./message";

console.info("loading content script");

type JobState = {
  element: HTMLElement;
  hash: string;
  timer?: number;
};

const jobs = new Map<string, JobState>();

function hashElement(element: Element) {
  return element.textContent;
}

function sendJob(id: string, format: JobFormat) {
  console.info(
    `sending ${format} job ${id}: ${jobs.get(id)?.element.outerHTML}`,
  );
}

function updateJob(id: string, format: JobFormat, element: HTMLElement) {
  const hash = hashElement(element);
  const existing = jobs.get(id);
  if (existing?.hash === hash) {
    return;
  }

  const state: JobState = existing ?? { element, hash };
  state.element = element;
  state.hash = hash;

  if (state.timer) {
    clearTimeout(state.timer);
  }
  state.timer = window.setTimeout(() => {
    sendJob(id, format);
  }, 1000);

  jobs.set(id, state);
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
  const match = path.match(/~(\d+)/);
  if (!match || !match[1]) {
    console.log("1");
    return null;
  }

  const EXPECTED_LENGTH = 19;

  const raw = match[1];
  if (raw.length < EXPECTED_LENGTH) {
    console.log("2");
    return null;
  }

  return raw.slice(-EXPECTED_LENGTH);
}

type ExtractionRule = {
  match: (path: string) => boolean;
  selector: string;
  extractID: (job: HTMLElement) => string | null;
  format: JobFormat;
};

const PATH_EXTRACTOR_RULES: ExtractionRule[] = [
  {
    format: JobFormat.BEST_MATCHES,
    match: (path: string) => path == "/nx/find-work/best-matches",
    selector: "[data-ev-opening_uid]:not(button)",
    extractID: (job: HTMLElement) => job.getAttribute("data-ev-opening_uid"),
  },
  {
    format: JobFormat.BEST_MATCHES_DETAILS,
    match: (path: string) =>
      /^\/nx\/find-work\/best-matches\/details\//.test(path),
    selector: ".job-details-content",
    extractID: (job: HTMLElement) => extractJobIdFromPath(getUrlPath()),
  },
  {
    format: JobFormat.SEARCH,
    match: (path: string) => path == "/nx/search/jobs",
    selector: "[data-ev-job-uid]",
    extractID: (job: HTMLElement) => job.getAttribute("data-ev-job-uid"),
  },
  {
    format: JobFormat.SEARCH_DETAILS,
    match: (path: string) => /^\/nx\/search\/jobs\/details\//.test(path),
    selector: ".job-details-content",
    extractID: (job: HTMLElement) => extractJobIdFromPath(getUrlPath()),
  },
  {
    format: JobFormat.DETAILS,
    match: (path: string) => /^\/nx\/s\/job-details-viewer\/jobs\//.test(path),
    selector: ".job-details-viewer-content",
    extractID: (job: HTMLElement) => extractJobIdFromPath(getUrlPath()),
  },
];

const jobObserver = new MutationObserver((mutations) => {
  const path = getUrlPath();
  const rule = PATH_EXTRACTOR_RULES.find((r) => r.match(path)) ?? null;
  if (!rule) {
    return;
  }

  for (const m of mutations) {
    const job = getOutermostMatch(m.target, rule.selector);
    if (!job) {
      continue;
    }

    const id = rule.extractID(job);
    if (!id) {
      continue;
    }

    updateJob(id, rule.format, job);
  }
});

jobObserver.observe(document.body, {
  subtree: true,
  childList: true,
  attributes: true,
  characterData: true,
});
