export enum MessageType {
  JOB = "job",
}

export enum JobFormat {
  BEST_MATCHES = "best_matches",
  BEST_MATCHES_DETAILS = "best_matches_details",
  DETAILS = "details",
  SEARCH = "search",
  SEARCH_DETAILS = "search_details",
}

export type Message = {
  type: typeof MessageType.JOB;
  id: string;
  format: JobFormat;
  html: string;
};
