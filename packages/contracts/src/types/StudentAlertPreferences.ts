/** Per-student alert preference overrides. */
export interface IStudentAlertPreferences {
  readonly useCustomSettings: boolean;
  readonly gradeDrop?: number;
  readonly lowGradeThreshold?: number;
  readonly frequency?: 'minimal' | 'balanced' | 'proactive';
}

/** How much of an end-of-term summary the text message lists. */
export type TermSummaryTextStyle = 'movers' | 'all';

export const TERM_SUMMARY_TEXT_STYLES: readonly TermSummaryTextStyle[] = ['movers', 'all'];

/**
 * End-of-term summaries for one child. On unless `enabled` is false. The text lists only the
 * classes that moved by `TERM_SUMMARY_BIG_MOVE` points or more (`movers`, the default) or every
 * class (`all`); the email always lists every class.
 */
export interface ITermSummarySettings {
  readonly enabled?: boolean;
  readonly textStyle?: TermSummaryTextStyle;
}

/** Percent points a class must move between periods to count as a mover. */
export const TERM_SUMMARY_BIG_MOVE = 10;
