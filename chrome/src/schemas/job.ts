export type JobObservedDetails = {
  /**
   * @selector h4:first-of-type span, .job-header-title
   */
  title: string;
  /**
   * @selector div[data-test="Description"] p, .job-description-content
   */
  description: string;
  /**
   * @selector .posted-on-line span, span[data-test="posted-time"]
   * @transform replace("Posted ", "")
   */
  postedAt: string;
  /**
   * @selector .posted-on-line .d-inline-flex:has(svg) p, header [data-test="location-label"] > span
   */
  location: string;
  /**
   * @selector #featured-job, [data-test="job-metrics-featured"] div
   * @transform replace(/^.*$/, "true")
   */
  isFeatured?: boolean;
};

export type JobClientObservedDetails = Record<string, never>;

export type JobObservedData = {
  job: JobObservedDetails;
  client: JobClientObservedDetails;
};

export type WorkHistoryItemObservedData = Record<string, never>;
