import { hashToDecimalString, stableStringify } from "./hash";
import {
  JOB_ACTIVITY_OBSERVATION_SCHEMA_FILE,
  JOB_SCHEMA_FILE,
  WORK_HISTORY_ITEM_SCHEMA_FILE,
  buildJobExtractionRules,
  clearJobHoverState,
  handleJobHover,
  type JobExtractionRule,
  type JobSelectors,
} from "./job";
import { MessageType, isBackgroundMessage } from "./message";
import type {
  BackgroundMessage,
  Insight,
  JobInsightRequestedMessage,
  Message,
  WorkHistoryItemInsightRequestedMessage,
} from "./message";
import * as panel from "./panel";
import { getConfigData } from "./storage";
import type { JsonObjectSchema } from "./data-extractor";

console.info("starting gigscout content script");

const LAYOUT_FILE = "layout.json";

type ExtractionRule = JobExtractionRule;

let jobSelectors: JobSelectors | undefined;
let EXTRACTION_RULES: ExtractionRule[] = [];

type ElementState = {
  element: HTMLElement;
  timer?: number;
  send: (key: string) => void;
};

const elements = new Map<string, ElementState>();
const sentHashes = new Set<string>();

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
const INSIGHT_PENDING_TIMEOUT_MS = 3000;
const pendingInsightTimers = new Map<string, ReturnType<typeof setTimeout>>();
let activePendingInsightKey: string | null = null;

function clearPendingInsightWait(key: string): void {
  const timer = pendingInsightTimers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingInsightTimers.delete(key);
  }
}

function schedulePendingInsightWait(key: string): void {
  clearPendingInsightWait(key);
  activePendingInsightKey = key;
  panel.showPanelLoading();
  pendingInsightTimers.set(
    key,
    setTimeout(() => {
      pendingInsightTimers.delete(key);
      if (activePendingInsightKey === key && !insightCache.has(key)) {
        panel.showPanelUnavailable();
      }
    }, INSIGHT_PENDING_TIMEOUT_MS),
  );
}

function insightCacheKey(request: InsightRequest): string {
  if (request.type === MessageType.JOB_INSIGHT_REQUESTED) {
    return `job:${request.id}`;
  }
  return `work_history:${request.fingerprint}`;
}

function requestInsight(request: InsightRequest): void {
  const key = insightCacheKey(request);
  if (insightCache.has(key)) {
    clearPendingInsightWait(key);
    if (activePendingInsightKey === key) {
      activePendingInsightKey = null;
    }
    panel.updateInsight({
      type: MessageType.INSIGHT_RECEIVED,
      source: request,
      insight: insightCache.get(key) ?? EMPTY_INSIGHT,
    });
    return;
  }
  schedulePendingInsightWait(key);
  sendMessageToBackground(request);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!isBackgroundMessage(msg)) {
    return;
  }
  console.info(`received from background worker ${JSON.stringify(msg)}`);
  handleBackgroundMessage(msg);
});

function handleBackgroundMessage(msg: BackgroundMessage): void {
  switch (msg.type) {
    case MessageType.INSIGHT_RECEIVED: {
      const key = insightCacheKey(msg.source);
      clearPendingInsightWait(key);
      if (activePendingInsightKey === key) {
        activePendingInsightKey = null;
      }
      insightCache.set(key, msg.insight);
      panel.updateInsight(msg);
      break;
    }
    default:
      break;
  }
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

let ctrlHeld = false;
let lastResolvedHitElement: Element | null = null;

function clearHoverState() {
  clearJobHoverState();
  lastResolvedHitElement = null;
}

/** Resolves insight target at viewport coordinates while Ctrl insight mode is active. */
function resolveInsightAtPoint(clientX: number, clientY: number): boolean {
  if (!jobSelectors) {
    return false;
  }

  if (panel.isPointerOverPanelAt(clientX, clientY)) {
    return false;
  }

  const hit = panel.hitTestPageTarget(clientX, clientY);
  if (!hit) {
    clearHoverState();
    return false;
  }

  if (hit === lastResolvedHitElement) {
    return true;
  }

  const result = findWinningRule(hit);
  if (!result) {
    clearHoverState();
    return false;
  }

  const handled = handleJobHover(
    result.rule,
    result.element,
    jobSelectors,
    requestInsight,
  );
  if (!handled) {
    clearHoverState();
    return false;
  }

  lastResolvedHitElement = hit;
  return true;
}

function syncPanelVisibility(resolved: boolean): void {
  if (resolved) {
    if (!panel.isPanelShown()) {
      void panel.showPanel();
    }
    return;
  }
  if (ctrlHeld) {
    panel.tryHidePanel();
  }
}

function handleKeyDown(event: KeyboardEvent) {
  if (event.key === "Control" && !event.repeat) {
    ctrlHeld = true;
    const { x, y } = panel.getLastPointer();
    syncPanelVisibility(resolveInsightAtPoint(x, y));
  }
}

function handlePointerMove(event: PointerEvent) {
  panel.trackPointerAndPanelVisibility(event);
  ctrlHeld = event.ctrlKey;

  if (!event.ctrlKey) {
    clearHoverState();
    return;
  }

  syncPanelVisibility(
    resolveInsightAtPoint(event.clientX, event.clientY),
  );
}

function handleScroll(): void {
  if (!ctrlHeld) {
    return;
  }
  const { x, y } = panel.getLastPointer();
  syncPanelVisibility(resolveInsightAtPoint(x, y));
}

function handleKeyUp(event: KeyboardEvent) {
  if (event.key === "Control") {
    ctrlHeld = false;
    clearHoverState();
    panel.tryHidePanel();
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

function registerPanelAndHoverListeners(): void {
  document.addEventListener("keydown", handleKeyDown);
  document.addEventListener("pointermove", handlePointerMove);
  document.addEventListener("keyup", handleKeyUp);
  document.addEventListener("scroll", handleScroll, {
    capture: true,
    passive: true,
  });
  document.addEventListener("mousemove", (event) => {
    panel.handlePanelDragMove(event);
  });
  document.addEventListener("mouseup", () => {
    void panel.handlePanelDragEnd();
  });
  document.addEventListener("contextmenu", panel.handleDocumentContextMenu, true);
}

async function init(): Promise<void> {
  registerPanelAndHoverListeners();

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

  jobSelectors = rawSelectors as JobSelectors;

  EXTRACTION_RULES = buildJobExtractionRules({
    selectors: jobSelectors,
    schemas: {
      job: rawJobSchema as JsonObjectSchema,
      jobActivity: rawJobActivitySchema as JsonObjectSchema,
      workHistory: rawWorkHistorySchema as JsonObjectSchema,
    },
    getElementState: (key) => elements.get(key),
    send: sendMessageToBackground,
  });

  initialScan();

  elementObserver.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
}

void init();
