export type { JobObservedData } from "./schemas/job";

export enum MessageType {
  JOB_DISCOVERED = "job_discovered",
  WORK_HISTORY_ITEM_DISCOVERED = "work_history_item_discovered",
  OTHER_JOB_ITEM_DISCOVERED = "other_job_item_discovered",
  JOB_HOVERED = "job_hovered",
  WORK_HISTORY_ITEM_HOVERED = "work_history_item_hovered",
  OTHER_JOB_ITEM_HOVERED = "other_job_item_hovered",
}

export enum JobFormat {
  BEST_MATCHES = "best_matches",
  BEST_MATCHES_DETAILS = "best_matches_details",
  DETAILS = "details",
  SEARCH = "search",
}

export type JobDiscoveredMessage = {
  type: typeof MessageType.JOB_DISCOVERED;
  id: string;
  format: JobFormat;
  text: string;
};

export type WorkHistoryItemDiscoveredMessage = {
  type: typeof MessageType.WORK_HISTORY_ITEM_DISCOVERED;
  fingerprint: string;
  freelancerId: string | null;
  jobId: string;
  isJobHidden: boolean;
  text: string;
};

export type OtherJobItemDiscoveredMessage = {
  type: typeof MessageType.OTHER_JOB_ITEM_DISCOVERED;
  srcJobId: string;
  dstJobId: string;
  text: string;
};

export type JobHoveredMessage = {
  type: typeof MessageType.JOB_HOVERED;
  id: string;
};

export type WorkHistoryItemHoveredMessage = {
  type: typeof MessageType.WORK_HISTORY_ITEM_HOVERED;
  fingerprint: string;
};

export type OtherJobItemHoveredMessage = {
  type: typeof MessageType.OTHER_JOB_ITEM_HOVERED;
  srcJobId: string;
  dstJobId: string;
};

export type Message =
  | JobDiscoveredMessage
  | WorkHistoryItemDiscoveredMessage
  | OtherJobItemDiscoveredMessage
  | JobHoveredMessage
  | WorkHistoryItemHoveredMessage
  | OtherJobItemHoveredMessage;

const CONTENT_MESSAGE_TYPES = new Set<string>(Object.values(MessageType));

export function isContentMessage(msg: unknown): msg is Message {
  return (
    typeof msg === "object" &&
    msg !== null &&
    "type" in msg &&
    typeof msg.type === "string" &&
    CONTENT_MESSAGE_TYPES.has(msg.type)
  );
}
