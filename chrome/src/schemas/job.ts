export enum NumWeekHours {
  LESS_THAN_30 = "less_than_30",
  MORE_THAN_30 = "more_than_30",
  TO_BE_DETERMINED = "to_be_determined",
  NOT_SURE = "not_sure",
}

export enum Duration {
  LESS_THAN_MONTH = "less_than_month",
  BETWEEN_1_AND_3_MONTHS = "between_1_and_3_months",
  BETWEEN_3_AND_6_MONTHS = "between_3_and_6_months",
  MORE_THAN_6_MONTHS = "more_than_6_months",
}

export enum ExperienceLevel {
  ENTRY_LEVEL = "entry_level",
  INTERMEDIATE = "intermediate",
  EXPERT = "expert",
}

export enum ProjectType {
  ONE_TIME = "one_time",
  ONGOING = "ongoing",
  COMPLEX = "complex",
}

/**
 * @branch li:has([data-cy=clock-hourly]), [data-test=job-metrics-workload]
 */
export type HourlyEngagement = {
  type: "hourly";
  /**
   * @selector li:has([data-cy=clock-hourly]) strong, [data-test=job-metrics-workload] span:first-child
   * @transform replace("Less than 30 hrs/week", "less_than_30") | replace("More than 30 hrs/week", "more_than_30") | replace("Hours to be determined", "to_be_determined") | replace("Not Sure", "not_sure")
   */
  numWeekHours: NumWeekHours;
  /**
   * @minimum 3
   * @maximum 9999
   * @selector li:has([data-cy=clock-timelog]) > div > div:first-child, [data-test=job-metrics-budget-hourly] span div:first-child strong
   * @parse currency
   */
  minHourlyRate?: number;
  /**
   * @minimum 3
   * @maximum 9999
   * @selector li:has([data-cy=clock-timelog]) > div > div:last-child, [data-test=job-metrics-budget-hourly] span div:last-child strong
   * @parse currency
   */
  maxHourlyRate?: number;
};

/**
 * @branch li:has([data-cy=fixed-price]), [data-test=budget-amount]
 */
export type FixedPriceEngagement = {
  type: "fixed_price";
  /**
   * @selector li:has([data-cy=fixed-price]) strong, [data-test=budget-amount]
   * @parse currency
   */
  budget: number;
};

type Engagement = HourlyEngagement | FixedPriceEngagement;

type PreferredQualification = {
  /**
   * @selector strong, span:first-child
   * @transform replace(":", "")
   */
  key: string;
  /**
   * @selector li:has(strong) > span, .qualifications-value
   */
  value: string;
};

export type JobObservedDetails = {
  /**
   * @selector h4:first-of-type span, .job-header-title
   */
  title: string;
  /**
   * @selector div[data-test=Description] p, .job-description-content
   */
  description: string;
  /**
   * @selector .posted-on-line span, span[data-test=posted-time]
   * @transform replace("Posted ", "")
   */
  postedAt: string;
  /**
   * @selector .posted-on-line .d-inline-flex:has(svg) p, header [data-test=location-label] > span
   */
  location: string;
  /**
   * @selector #featured-job, [data-test=job-metrics-featured] div
   * @transform replace(/^.*$/, "true")
   */
  isFeatured?: boolean;
  engagement: Engagement;
  /**
   * @selector li:has([data-cy^="duration"]) > strong > span:first-child, [data-test=job-metrics-duration] span > span:first-child
   * @transform replace("Less than 1 month", "less_than_month") | replace("1 to 3 months", "between_1_and_3_months") | replace("3 to 6 months", "between_3_and_6_months") | replace("More than 6 months", "more_than_6_months")
   */
  duration?: Duration;
  /**
   * @selector li:has([data-cy^="expertise"]) > strong, [data-test=job-metrics-experience] span:first-child
   * @transform replace("Entry level", "entry_level") | replace("Intermediate", "intermediate") | replace("Expert", "expert")
   */
  experienceLevel: ExperienceLevel;
  /**
   * @selector .segmentations > li > span:last-child, .segmentations > li > span:last-child
   * @transform replace("One-time project", "one_time") | replace("Ongoing project", "ongoing") | replace("Complex project", "complex")
   */
  projectType: ProjectType;
  /**
   * @selector section:has(.skills-list) > div > div:first-child > div > span, [data-test=expertise-group-mandatory] .ngm-tag-skill
   */
  mandatorySkills?: string[];
  /**
   * @selector section:has(.skills-list) > div > div:nth-child(2) > div > span, [data-test=expertise-group-nice-to-have] .ngm-tag-skill
   */
  niceToHaveSkills?: string[];
  /**
   * @selector section > ol.list-styled > li, [data-test=question-item]
   */
  questions?: string[];
  /**
   * @selector .qualification-items > li, .qualifications-item
   */
  preferredQualifications?: PreferredQualification[];
};

export type JobClientObservedDetails = {
  /**
   * @selector div:has(> span > span > .payment-verified), [data-test=about-client-payment-verified]
   * @transform replace(/^.*$/, "true")
   */
  paymentVerified?: boolean;
  /**
   * @selector div:has(> div > .payment-verified) strong, [data-test=about-client-phone-verified]
   * @transform replace(/^.*$/, "true")
   */
  phoneNumberVerified?: boolean;
  /**
   * @minimum 0
   * @maximum 5
   * @selector .rating > span, [data-test=about-client-rating]
   * @transform replace(/^(\d+(?:\.\d+)?) of .*$/, "$1")
   */
  rating?: number;
  /**
   * @minimum 0
   * @selector .rating > span, [data-test=about-client-rating]
   * @transform replace(/^.* of (\d+) reviews$/, "$1")
   */
  reviewCount?: number;
  /**
   * @selector [data-qa=client-location] > strong, [data-test=about-client-location] > div:first-child
   */
  country: string;
  /**
   * @selector [data-qa=client-location] > div > span:first-child, [data-test=about-client-location] > div:last-child > span:first-child
   */
  place?: string;
  /**
   * @minimum 1
   * @selector [data-qa=client-job-posting-stats] > strong, [data-test=about-client-job-stats] > div:first-child
   * @transform replace(/^(\d+) jobs posted$/, "$1")
   */
  jobsPosted?: number;
  /**
   * @minimum 0
   * @maximum 1
   * @selector [data-qa=client-job-posting-stats] > div, [data-test=about-client-job-stats] > div:last-child > span:first-child
   * @transform replace(/^(\d+)% hire rate.*$/, "$1")
   * @parse percentage
   */
  hireRate: number;
  /**
   * @minimum 0
   * @selector [data-qa=client-job-posting-stats] > div, [data-test=about-client-job-stats] > div:last-child > span:last-child
   * @transform replace(/^.*?(\d+)\s*open\s*job.*$/, "$1")
   */
  openJobCount: number;
  /**
   * @minimum 0
   * @selector [data-qa=client-spend] > span > span, [data-test=about-client-spend-stats] > div:first-child
   * @transform replace(" total spent", "")
   * @parse currency
   */
  totalSpent?: number;
  /**
   * @minimum 0
   * @selector [data-qa=client-hires], [data-test=about-client-spend-stats] > div:last-child
   * @transform replace(/^(\d+)\s*hires.*$/, "$1")
   */
  hireCount?: number;
  /**
   * @minimum 0
   * @selector [data-qa=client-hires], [data-test=about-client-spend-stats] > div:last-child
   * @transform replace(/^.*?(\d+)\s*active.*$/, "$1")
   */
  openHireCount?: number;
  /**
   * @minimum 3
   * @selector [data-qa=client-hourly-rate], [data-test=about-client-hourly-rate] > div:first-child
   * @transform replace(/^\$(\d+(?:\.\d+)?)\s*\/hr.*$/, "$1")
   */
  avgHourlyRatePaid?: number;
  /**
   * @minimum 0
   * @selector [data-qa=client-hours], [data-test=about-client-hourly-rate] > div:last-child
   * @transform replace(/^(\d+)\s*hours$/, "$1")
   */
  paidHours?: number;
  /**
   * @selector [data-qa=client-contract-date], [data-test=about-client-member-since]
   * @transform replace(/^Member since\s*(.*)$/, "$1")
   */
  memberSince: string;
};

export type JobObservedData = {
  job: JobObservedDetails;
  client: JobClientObservedDetails;
};

type ClientActivity = {
  /**
   * @selector .title, span:first-child
   * @transform replace(":", "")
   */
  key: string;
  /**
   * @selector .value, .client-activity-value
   */
  value: string;
};

export type JobActivityObservedData = {
  /**
   * @selector .client-activity-items > li, .client-activity-item
   */
  clientActivities: ClientActivity[];
  /**
   * @selector section h5 strong, [data-test="bids-high"] > span:last-child
   * @transform replace(/^.*?High\s*\$([\d,]+(?:\.\d+)?).*$/, "$1")
   * @parse currency
   */
  bidHigh?: number;
  /**
   * @selector section h5 strong, [data-test="bids-avg"] > span:last-child
   * @transform replace(/^.*?Avg\s*\$([\d,]+(?:\.\d+)?).*$/, "$1")
   * @parse currency
   */
  bidAverage?: number;
  /**
   * @selector section h5 strong, [data-test="bids-low"] > span:last-child
   * @transform replace(/^.*?Low\s*\$([\d,]+(?:\.\d+)?).*$/, "$1")
   * @parse currency
   */
  bidLow?: number;
};

export type WorkHistoryItemObservedData = Record<string, never>;
