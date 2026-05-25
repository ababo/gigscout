export enum NumWeekHours {
  LESS_THAN_30 = "less_than_30",
  MORE_THAN_30 = "more_than_30",
  TO_BE_DETERMINED = "to_be_determined",
}

/**
 * @branch li:has([data-cy='clock-hourly']), [data-test="job-metrics-workload"]
 */
export type HourlyEngagement = {
  type: "hourly";
  /**
   * @selector li:has([data-cy='clock-hourly']) strong, [data-test="job-metrics-workload"] span:first-child
   * @transform replace("Less than 30 hrs/week", "less_than_30") | replace("More than 30 hrs/week", "more_than_30") | replace("Hours to be determined", "to_be_determined")
   */
  numWeekHours: NumWeekHours;
};

/**
 * @branch li:has([data-cy='fixed-price']), [data-test="budget-amount"]
 */
export type FixedPriceEngagement = {
  type: "fixed_price";
  /**
   * @selector li:has([data-cy='fixed-price']) strong, [data-test="budget-amount"]
   * @parse currency
   */
  budget: number;
};

type Engagement = HourlyEngagement | FixedPriceEngagement;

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
  engagement: Engagement;
};

export type JobClientObservedDetails = Record<string, never>;

export type JobObservedData = {
  job: JobObservedDetails;
  client: JobClientObservedDetails;
};

export type WorkHistoryItemObservedData = Record<string, never>;
