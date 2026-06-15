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

export type JobActivityObservation = {
  /**
   * @selector .client-activity-items > li, .client-activity-item
   */
  clientActivities?: ClientActivity[];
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
  /**
   * Used for preview only.
   * @selector [data-test=proposals-tier]
   * @transform replace("Proposals: ", "")
   */
  proposalCount?: string;
};
