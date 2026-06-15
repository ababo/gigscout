import {
  DataExtractionError,
  extractAndValidate,
  logExtractedValidationFailure,
  type JsonObjectSchema,
  type SchemaValidator,
} from "./data-extractor";
import { hashToDecimalString, stableStringify } from "./hash";
import { MessageType } from "./message";
import type {
  JobActivityObservation,
  JobData,
  JobInsightRequestedMessage,
  Message,
  WorkHistoryItemData,
  WorkHistoryItemInsightRequestedMessage,
} from "./message";

export const JOB_SCHEMA_FILE = "schemas/job.schema.json";
export const JOB_ACTIVITY_OBSERVATION_SCHEMA_FILE =
  "schemas/job-activity-observation.schema.json";
export const WORK_HISTORY_ITEM_SCHEMA_FILE =
  "schemas/work-history-item.schema.json";

/** Selector keys from shared layout.json used by job extraction. */
export type JobSelectors = {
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

export type JobSchemas = {
  job: JsonObjectSchema;
  jobActivity: JsonObjectSchema;
  workHistory: JsonObjectSchema;
};

export type JobSchemaValidators = {
  job: SchemaValidator;
  jobActivity: SchemaValidator;
  workHistory: SchemaValidator;
};

export type JobExtractionRule = {
  selector: string;
  itemKind: "job" | "work_history" | "other_job_item";
  extractKey: (element: HTMLElement) => string | null;
  send?: (key: string) => void;
  listTile?: true;
};

type ElementState = {
  element: HTMLElement;
};

export type JobDiscoveryContext = {
  selectors: JobSelectors;
  schemas: JobSchemas;
  validators: JobSchemaValidators;
  getElementState: (key: string) => ElementState | undefined;
  send: (msg: Message, dedupe?: boolean) => void;
};

type InsightRequest =
  | JobInsightRequestedMessage
  | WorkHistoryItemInsightRequestedMessage;

type HoverKind = JobExtractionRule["itemKind"];

type HoverState = {
  kind: HoverKind | null;
  element: HTMLElement | null;
  key: string | null;
};

let hoverState: HoverState = { kind: null, element: null, key: null };

function getUrlPath(): string {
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

function extractJobIdFromJobLinkInput(selectors: JobSelectors): string | null {
  const input = document.querySelector<HTMLInputElement>(
    selectors.jobLinkInput,
  );
  if (!input?.value) {
    return null;
  }

  return extractJobIdFromPath(input.value);
}

function extractJobIdFromPage(selectors: JobSelectors): string | null {
  return (
    extractJobIdFromJobLinkInput(selectors) ??
    extractJobIdFromPath(getUrlPath())
  );
}

function getUserId(selectors: JobSelectors): string | null {
  const link = document.querySelector<HTMLAnchorElement>(
    selectors.navUserInfoLink,
  );
  if (!link) {
    return null;
  }

  return extractJobIdFromPath(link.getAttribute("href") ?? link.href);
}

function extractFreelancerIdFromWorkItem(
  item: HTMLElement,
  selectors: JobSelectors,
): string | null {
  const link = item.querySelector<HTMLAnchorElement>(selectors.freelancerLink);
  if (!link) {
    return null;
  }

  return extractJobIdFromPath(link.getAttribute("href") ?? link.href);
}

function extractWorkHistoryIds(
  item: HTMLElement,
  selectors: JobSelectors,
): { jobId: string; freelancerId: string | null; isJobHidden: boolean } | null {
  const freelancerId = extractFreelancerIdFromWorkItem(item, selectors);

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

  const jobId = extractJobIdFromPage(selectors);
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

function extractStartDateFromWorkItem(
  item: HTMLElement,
  selectors: JobSelectors,
): string | null {
  const dateRange = item.querySelector(selectors.workItemDateRange);
  const text = dateRange?.textContent?.trim() || item.innerText;
  return extractStartDateFromInnerText(text);
}

function workItemFingerprint(
  item: HTMLElement,
  selectors: JobSelectors,
): string | null {
  const ids = extractWorkHistoryIds(item, selectors);
  if (!ids) {
    return null;
  }

  const input: Record<string, unknown> = {
    jobId: ids.jobId,
    freelancerId: ids.freelancerId,
    isJobHidden: ids.isJobHidden,
  };
  if (ids.isJobHidden || ids.freelancerId === null) {
    const startDate = extractStartDateFromWorkItem(item, selectors);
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
  selectors: JobSelectors,
): { srcJobId: string; dstJobId: string } | null {
  const srcJobId = extractJobIdFromPage(selectors);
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

function otherJobItemFingerprint(
  item: HTMLElement,
  selectors: JobSelectors,
): string | null {
  const ids = extractOtherJobItemIds(item, selectors);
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

function createJobSend(ctx: JobDiscoveryContext, preview: boolean) {
  const { selectors, schemas, validators, getElementState, send } = ctx;
  return (key: string) => {
    const state = getElementState(key);
    if (!state) {
      return;
    }

    if (getUserId(selectors) === null) {
      return;
    }

    try {
      const observedData = extractAndValidate(
        state.element,
        schemas.job,
        validators.job,
      ) as JobData;

      const activityObservation = extractAndValidate(
        state.element,
        schemas.jobActivity,
        validators.jobActivity,
      ) as JobActivityObservation;

      send(
        {
          type: MessageType.JOB_DISCOVERED,
          id: key,
          preview,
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

function createWorkHistorySend(ctx: JobDiscoveryContext) {
  const { selectors, schemas, validators, getElementState, send } = ctx;
  return (key: string) => {
    const state = getElementState(key);
    if (!state) {
      return;
    }

    const ids = extractWorkHistoryIds(state.element, selectors);
    if (!ids) {
      return;
    }

    try {
      const data = extractAndValidate(
        state.element,
        schemas.workHistory,
        validators.workHistory,
      ) as WorkHistoryItemData;

      send(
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

function createOtherJobItemSend(ctx: JobDiscoveryContext) {
  const { selectors, getElementState, send } = ctx;
  return (key: string) => {
    const state = getElementState(key);
    if (!state) {
      return;
    }

    const ids = extractOtherJobItemIds(state.element, selectors);
    if (!ids) {
      return;
    }

    send(
      {
        type: MessageType.OTHER_JOB_ITEM_DISCOVERED,
        srcJobId: ids.srcJobId,
        dstJobId: ids.dstJobId,
      },
      true,
    );
  };
}

export function buildJobExtractionRules(
  ctx: JobDiscoveryContext,
): JobExtractionRule[] {
  const { selectors } = ctx;
  return [
    {
      selector: selectors.workHistoryItem,
      itemKind: "work_history",
      extractKey: (item) => workItemFingerprint(item, selectors),
      send: createWorkHistorySend(ctx),
    },
    {
      selector: selectors.otherJobItem,
      itemKind: "other_job_item",
      extractKey: (item) => otherJobItemFingerprint(item, selectors),
      send: createOtherJobItemSend(ctx),
    },
    {
      selector: selectors.bestMatchesJobTile,
      itemKind: "job",
      extractKey: (job) => job.getAttribute(selectors.bestMatchesJobTileAttr),
      send: createJobSend(ctx, true),
      listTile: true,
    },
    {
      selector: selectors.searchJobTile,
      itemKind: "job",
      extractKey: (job) => job.getAttribute(selectors.searchJobTileAttr),
      send: createJobSend(ctx, true),
      listTile: true,
    },
    {
      selector: selectors.jobDetailsContent,
      itemKind: "job",
      extractKey: () => extractJobIdFromPage(selectors),
      send: createJobSend(ctx, false),
    },
    {
      selector: selectors.jobDetailsViewer,
      itemKind: "job",
      extractKey: () => extractJobIdFromPage(selectors),
      send: createJobSend(ctx, false),
    },
  ];
}

export function clearJobHoverState(): void {
  hoverState = { kind: null, element: null, key: null };
}

/** Returns true when the hover event was handled as a job-domain target. */
export function handleJobHover(
  rule: JobExtractionRule,
  element: HTMLElement,
  selectors: JobSelectors,
  requestInsight: (request: InsightRequest) => void,
): boolean {
  const kind = rule.itemKind;

  if (hoverState.element === element && hoverState.kind === kind) {
    return true;
  }

  const key = rule.extractKey(element);
  if (key === null) {
    return false;
  }

  if (hoverState.kind === kind && hoverState.key === key) {
    hoverState.element = element;
    return true;
  }

  if (kind === "job") {
    hoverState = { kind, element, key };
    requestInsight({
      type: MessageType.JOB_INSIGHT_REQUESTED,
      id: key,
    });
    return true;
  }

  if (kind === "other_job_item") {
    const ids = extractOtherJobItemIds(element, selectors);
    if (!ids) {
      return false;
    }
    hoverState = { kind, element, key };
    requestInsight({
      type: MessageType.JOB_INSIGHT_REQUESTED,
      id: ids.dstJobId,
    });
    return true;
  }

  if (kind === "work_history") {
    hoverState = { kind, element, key };
    requestInsight({
      type: MessageType.WORK_HISTORY_ITEM_INSIGHT_REQUESTED,
      fingerprint: key,
    });
    return true;
  }

  return false;
}
