export type JobObservedDetails = {
  /**
   * @selector h4:first-of-type span, .job-header-title
   */
  title: string;
  /**
   * @selector div[data-test="Description"] p, .job-description-content
   */
  description: string;
};

export type JobClientObservedDetails = Record<string, never>;

export type JobObservedData = {
  job: JobObservedDetails;
  client: JobClientObservedDetails;
};

export type WorkHistoryItemObservedData = Record<string, never>;
