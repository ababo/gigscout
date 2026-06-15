import type { JobActivityObservation } from "./schemas/job-activity-observation";
import type { JobData } from "./schemas/job";
import type { WorkHistoryItemData } from "./schemas/work-history-item";

export type { JobActivityObservation } from "./schemas/job-activity-observation";
export type { JobData } from "./schemas/job";
export type { WorkHistoryItemData } from "./schemas/work-history-item";

export enum MessageType {
  JOB_DISCOVERED = "job_discovered",
  WORK_HISTORY_ITEM_DISCOVERED = "work_history_item_discovered",
  OTHER_JOB_ITEM_DISCOVERED = "other_job_item_discovered",
  JOB_INSIGHT_REQUESTED = "job_insight_requested",
  WORK_HISTORY_ITEM_INSIGHT_REQUESTED = "work_history_item_insight_requested",
  INSIGHT_RECEIVED = "insight_received",
}

export type JobDiscoveredMessage = {
  type: typeof MessageType.JOB_DISCOVERED;
  id: string;
  preview: boolean;
  data: JobData;
  activityObservation: JobActivityObservation;
};

export type WorkHistoryItemDiscoveredMessage = {
  type: typeof MessageType.WORK_HISTORY_ITEM_DISCOVERED;
  fingerprint: string;
  jobId: string;
  freelancerId: string | null;
  isJobHidden: boolean;
  data: WorkHistoryItemData;
};

export type OtherJobItemDiscoveredMessage = {
  type: typeof MessageType.OTHER_JOB_ITEM_DISCOVERED;
  srcJobId: string;
  dstJobId: string;
};

export type JobInsightRequestedMessage = {
  type: typeof MessageType.JOB_INSIGHT_REQUESTED;
  id: string;
};

export type WorkHistoryItemInsightRequestedMessage = {
  type: typeof MessageType.WORK_HISTORY_ITEM_INSIGHT_REQUESTED;
  fingerprint: string;
};

/** Insight payload returned by the backend (mirrors `job.get_job_insight`). */
export type Insight = {
  job?: {
    title: string | null;
    bids?: { min: number; avg: number; max: number; observed_at: string };
    requirement_maturity?: number;
    scope_risk?: number;
    execution_feasibility?: number;
    uniqueness?: number;
  };
};

/** Request messages whose responses arrive as an {@link InsightReceivedMessage}. */
export type InsightRequestMessage =
  | JobInsightRequestedMessage
  | WorkHistoryItemInsightRequestedMessage;

export type InsightReceivedMessage = {
  type: typeof MessageType.INSIGHT_RECEIVED;
  source: InsightRequestMessage;
  insight: Insight;
};

/** Messages sent from the content script to the background worker. */
export type Message =
  | JobDiscoveredMessage
  | WorkHistoryItemDiscoveredMessage
  | OtherJobItemDiscoveredMessage
  | JobInsightRequestedMessage
  | WorkHistoryItemInsightRequestedMessage;

/** Messages sent from the background worker to the content script. */
export type BackgroundMessage = InsightReceivedMessage;

const CONTENT_MESSAGE_TYPES = new Set<string>([
  MessageType.JOB_DISCOVERED,
  MessageType.WORK_HISTORY_ITEM_DISCOVERED,
  MessageType.OTHER_JOB_ITEM_DISCOVERED,
  MessageType.JOB_INSIGHT_REQUESTED,
  MessageType.WORK_HISTORY_ITEM_INSIGHT_REQUESTED,
]);

export function isContentMessage(msg: unknown): msg is Message {
  return (
    typeof msg === "object" &&
    msg !== null &&
    "type" in msg &&
    typeof msg.type === "string" &&
    CONTENT_MESSAGE_TYPES.has(msg.type)
  );
}

export function isBackgroundMessage(msg: unknown): msg is BackgroundMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    "type" in msg &&
    msg.type === MessageType.INSIGHT_RECEIVED
  );
}
