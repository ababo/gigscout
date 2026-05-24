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

export type WorkHistoryItemObservedData = {
  /**
   * @selector a.js-job-link, a[href*="/jobs/~"]
   */
  title: string;
  /**
   * @selector [data-test="history-item-date-range"]
   */
  dateRange: string;
};
