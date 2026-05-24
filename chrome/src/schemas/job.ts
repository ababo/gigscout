export type JobObservedData = {
  /**
   * @selector h4:first-of-type span, .job-header-title
   */
  title: string;
  /**
   * @selector div[data-test="Description"] p, .job-description-content
   */
  description: string;
};

export type WorkHistoryItemObservedData = Record<string, never>;
