export { TodayGuide } from './TodayGuide';
export {
  WeekGuide,
  MARKED_DONE_WARNING,
  PAST_DUE_LABEL,
  type IWeekGuideOptions,
} from './WeekGuide';
export { encouragementLine } from './encouragement';
export {
  WEEK_NEED_GLYPHS,
  STUDENT_STATUS_LABELS,
  STUDENT_STATUS_MARKS,
  STUDENT_STATUS_OPTIONS,
  OWED_SECTION_TITLE,
  DONE_SECTION_TITLE,
  WEEK_EMPTY_MESSAGE,
  NEED_HELP_TITLE,
  NEED_HELP_NOTE_PLACEHOLDER,
  NEED_HELP_UNSTUCK_HINT,
  NEED_HELP_SENT_MESSAGE,
  NEED_HELP_ALREADY_ASKED_MESSAGE,
  NEED_HELP_SAVED_MESSAGE,
  STATUS_SAVE_ERROR,
  needGlyphs,
  needHelpPrompt,
  needHelpOutcomeMessage,
  clampNote,
  noteCounter,
  normalizeNote,
  resolvedTimeZone,
  formatDueDay,
  weekSummaryLine,
  isWeekClear,
  isWeekEmpty,
  WEEKLY_REVIEW_TAP_HINT,
  weeklyReviewMessage,
  doneSectionTitle,
  type IWeekNeedGlyph,
  type IStudentStatusOption,
} from './weekCopy';
export { applyStudentStatusLocally } from './weekLocalStatus';
export { submitWithRollback, type ISubmitWithRollback } from './optimisticUpdate';
export { deriveTaskNeeds } from './taskNeeds';
export { dueAtMs, compareByDueAsc, sortByDueAsc, type IHasDueAt } from './dueOrder';
export { buildWeekDays, calendarDayOffset, localDayOf, isValidTimeZone } from './weekDays';
export { GuidanceLadder, studentAssignmentPath } from './guidance/GuidanceLadder';
export type {
  ILadderAssignment,
  IGuidanceLadderDeps,
  LadderOutcome,
  LadderSkip,
} from './guidance/GuidanceLadder';
export { quietHoursEnd } from './guidance/quietHours';
export type { IQuietHoursConfig } from './guidance/quietHours';
export {
  LADDER_STEPS,
  ladderFireTime,
  ladderStepEnd,
  scheduleGuidanceSteps,
  toGuidanceJobData,
} from './guidance/scheduleGuidanceSteps';
export type { IScheduledGuidanceStep } from './guidance/scheduleGuidanceSteps';
export { SystemGuidanceClock } from './guidance/SystemGuidanceClock';
export {
  calendarDayKey,
  zonedLocalDate,
  atLocalHourOnCalendarDay,
  localClock,
} from './guidance/zonedTime';
export type { ILocalClock } from './guidance/zonedTime';
export { WorkPack, createStaticWorkPackSource } from './WorkPack';
export { humanAssignmentStatus } from './humanAssignmentStatus';
export {
  extractDescriptionLinks,
  stripHtmlToText,
  type IDescriptionLink,
} from './descriptionLinks';
export {
  partitionMaterials,
  isHostedMaterial,
  classifyResource,
  type IMaterialPartition,
  type IResourceLink,
  type ResourceKind,
} from './resourcePartition';
export {
  extractHostname,
  normalizeUrl,
  isSameNormalizedUrl,
  isSchoolLoginHost,
  isInteractiveHomeworkHost,
} from './urlHost';
export { CourseOfflinePack } from './offlinePack/CourseOfflinePack';
export type {
  ICourseOfflinePack,
  ICourseOfflinePackDeps,
  IOfflineAssetRef,
  IOfflinePackApiResponse,
  ISavedCoursePack,
  IPackStore,
} from '@scholaracle/interfaces';
export { AssetCache, assetCacheKey } from './assetCache/AssetCache';
export { AssetCacheError } from './assetCache/AssetCacheError';
export { MemoryAssetCacheStore } from './assetCache/MemoryAssetCacheStore';
export {
  DirectoryAssetCacheStore,
  type IAssetCacheFs,
} from './assetCache/DirectoryAssetCacheStore';
export { createHttpAssetFetcher } from './assetCache/HttpAssetFetcher';
export type {
  ICachedAsset,
  IAssetRef,
  IAssetCacheStore,
  IStoredCachedAsset,
} from '@scholaracle/interfaces';
export {
  EMMA_LAB_SAFETY_ASSET_ID,
  EMMA_LAB_SAFETY_HASH,
  EMMA_LAB_SAFETY_HASH_V2,
  EMMA_LAB_SAFETY_FIXTURE_URL,
  EMMA_LAB_SAFETY_FIXTURE_URL_V2,
  EMMA_LAB_SAFETY_PDF_V1,
  EMMA_LAB_SAFETY_PDF_V2,
} from './fixtures/labSafetyPdf';
export {
  EMMA_FIXTURE_SESSION,
  createEmmaFixtureSource,
  createEmmaFixtureWorkPackSource,
  loadEmmaFixtureToday,
  loadEmmaFixtureWorkPack,
} from './fixtures/emma';
export { carrySyncChangeMark } from './syncChangeMark';
