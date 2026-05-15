console.info("loading content script");

type JobState = {
  element: Element;
  hash: string;
  timer?: number;
};

const jobs = new Map<string, JobState>();

function hashElement(element: Element) {
  return element.textContent;
}

function sendJob(id: string) {
  console.info(`sending job ${jobs.get(id)?.element.outerHTML}`);
}

function updateJob(id: string, element: Element) {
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
    sendJob(id);
  }, 1000);

  jobs.set(id, state);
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

type ExtractionRule = {
  attribute: string;
  selector: string;
};

const ROUTE_EXTRACTOR_RULES: Record<string, ExtractionRule> = {
  "/nx/find-work/best-matches": {
    attribute: "data-ev-opening_uid",
    selector: "[data-ev-opening_uid]:not(button)",
  },
  "/nx/search/jobs": {
    attribute: "data-ev-job-uid",
    selector: "[data-ev-job-uid]",
  },
};

const observer = new MutationObserver((mutations) => {
  const route = window.location.pathname.replace(/\/$/, "");
  const rule = ROUTE_EXTRACTOR_RULES[route];
  if (!rule) {
    return;
  }

  for (const m of mutations) {
    const job = getOutermostMatch(m.target, rule.selector);
    if (!job) {
      continue;
    }

    const id = job.getAttribute(rule.attribute);
    if (!id) {
      continue;
    }

    updateJob(id, job);
  }
});

observer.observe(document.body, {
  subtree: true,
  childList: true,
  attributes: true,
  characterData: true,
});
