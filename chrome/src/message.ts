export enum MessageType {
  JOB = "job",
  WORK_HISTORY_ITEM = "work_history_item",
}

export enum JobFormat {
  BEST_MATCHES = "best_matches",
  BEST_MATCHES_DETAILS = "best_matches_details",
  DETAILS = "details",
  SEARCH = "search",
  SEARCH_DETAILS = "search_details",
}

export type JobMessage = {
  type: typeof MessageType.JOB;
  id: number;
  format: JobFormat;
  text: string;
};

export type WorkHistoryItemMessage = {
  type: typeof MessageType.WORK_HISTORY_ITEM;
  freelancerId: string | null;
  jobId: string;
  isJobHidden: boolean;
  text: string;
};

export type Message = JobMessage | WorkHistoryItemMessage;
