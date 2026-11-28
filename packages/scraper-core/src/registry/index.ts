/**
 * Community Scraper Platform registry exports.
 */

export type { IScraperManifest, ManifestRunValidation } from './manifest';
export { parseScraperManifest, matchHost, validateManifestForRun, isSemver } from './manifest';

export type {
  IScraperRuntimeConfig,
  IScraperHost,
  IScraperModule,
  IScraperResolveResult,
  IScraperResolver,
} from './module';

export type { ICheckScraperModuleOptions } from './check-module';
export { checkScraperModule, assembleCheckEnvelope } from './check-module';

export {
  BuiltinScraperResolver,
  SideloadScraperResolver,
  CompositeScraperResolver,
} from './resolvers';

export {
  CANONICAL_BUILTIN_ADAPTER_IDS,
  BUILTIN_ADAPTER_ID_ALIASES,
  resolveCanonicalAdapterId,
  isLegacyBuiltinAdapterId,
  LEGACY_BUILTIN_ADAPTER_IDS,
} from './adapter-aliases';
export type { CanonicalBuiltinAdapterId } from './adapter-aliases';

export {
  canvasBuiltinModule,
  skywardBuiltinModule,
  aeriesBuiltinModule,
  parentSquareBuiltinModule,
  BUILTIN_ALIAS_TO_ADAPTER,
  BUILTIN_MODULES_BY_ADAPTER,
} from './builtin-modules';
