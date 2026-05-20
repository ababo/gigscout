export enum MessageType {
  JOB_DISCOVERED = "job_discovered",
  WORK_HISTORY_ITEM_DISCOVERED = "work_history_item_discovered",
  JOB_HOVERED = "job_hovered",
  WORK_HISTORY_ITEM_HOVERED = "work_history_item_hovered",
}

export enum JobFormat {
  BEST_MATCHES = "best_matches",
  BEST_MATCHES_DETAILS = "best_matches_details",
  DETAILS = "details",
  SEARCH = "search",
  SEARCH_DETAILS = "search_details",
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

export type JobHoveredMessage = {
  type: typeof MessageType.JOB_HOVERED;
  id: string;
};

export type WorkHistoryItemHoveredMessage = {
  type: typeof MessageType.WORK_HISTORY_ITEM_HOVERED;
  fingerprint: string;
};

export type Message =
  | JobDiscoveredMessage
  | WorkHistoryItemDiscoveredMessage
  | JobHoveredMessage
  | WorkHistoryItemHoveredMessage;
