/**
 * @branch .stats > div:last-child > span > strong:first-child
 */
export type HourlyPayStats = {
  type: "hourly";
  /**
   * @selector .stats > div:last-child > span > strong:first-child
   * @transform replace(/^\d+\s*hrs\s*@\s*\$(\d+(?:\.\d+)?)\/hr$/, "$1")
   */
  hourlyRate: number;
  /**
   * @selector .stats > div:last-child > span > strong:first-child
   * @transform replace(/^(\d+)\s*hrs\s*@\s*\$[\d.]+\/hr$/, "$1")
   */
  billedHours: number;
};

/**
 * @branch .stats > div:last-child > span
 */
export type FixedPricePayStats = {
  type: "fixed_price";
  /**
   * @selector .stats > div:last-child > span > span
   * @parse currency
   */
  billed?: number;
};

type PayStats = HourlyPayStats | FixedPricePayStats;

export type WorkHistoryItemData = {
  /**
   * @selector .main > span:first-child
   */
  jobTitle: string;
  /**
   * @selector .main > div:last-child > :first-child
   */
  freelancer: string;
  /**
   * @selector .stats > div:first-child
   * @transform replace(/^(.+?)\s*-\s*.+$/, "$1")
   */
  fromDate: string;
  /**
   * @selector .stats > div:first-child
   * @transform replace(/^.+?\s*-\s*(.+)$/, "$1")
   */
  toDate: string;
  /**
   * @selector .main > div:nth-child(2) .air3-rating-value-text
   */
  f2cRating?: number;
  /**
   * @selector .main > div:nth-child(3) .air3-rating-value-text
   */
  c2fRating?: number;
  /**
   * @selector .main > div:nth-child(2) .air3-truncation
   */
  f2cFeedback?: string;
  /**
   * @selector .main > div:nth-child(3) .air3-truncation
   */
  c2fFeedback?: string;
  payStats: PayStats;
};
