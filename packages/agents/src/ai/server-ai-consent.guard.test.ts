import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * A child's data goes to the model only with server AI consent: the child's account owner
 * and the person who will see the result must both have the switch on (`consents`, purpose
 * `server_ai`; no row is off). See `serverAiConsentAllows` in @scholaracle/database.
 *
 * Until 9 Dec 2026 only material matching asked. The grade overview, the agenda summaries,
 * the digest and morning email paragraphs and the holiday suggestion sent data with no check.
 *
 * This test reads the source: every file in the API, the workers and the agents (outside
 * the model services themselves, in this folder) that builds or calls a model service must
 * also name the consent check. It cannot prove the check is right; the tests beside each
 * call site do that. It stops a new call site from forgetting it.
 */
const PACKAGES_DIR = join(__dirname, '../../..');
const SCANNED = ['api/src', 'workers/src', 'agents/src'];
const MODEL_SERVICES_DIR = 'agents/src/ai/';

/** Builds or calls something that sends text to a model. */
const MODEL_USE = new RegExp(
  [
    String.raw`\b(?:LlmClient|resolveLlmConfig|GradeRiskService|AgendaIntelligenceService`,
    String.raw`|DigestInsightService|GlanceInsightService|PersonalizationService`,
    String.raw`|RecommendationEngine|PersonalizedNotificationService)\b`,
    String.raw`|\.generateInsight\(`,
  ].join('')
);

/** Names the server AI consent check (`serverAiConsentAllows`, `hasServerAiConsent`, ...). */
const CONSENT_CHECK = /server_?ai_?consent/i;

/** Model use that sends no child's data, or whose callers do the check. Each says why. */
const ALLOWED_WITHOUT_CHECK: Readonly<Record<string, string>> = {
  'api/src/routes/ingest/v1/scraperAssist.ts':
    "the person's own prompts to write or repair a scraper; no synced data",
  'agents/src/scraper-repair/runScraperRepairProposal.ts':
    'scraper repair from redacted page skeletons; no synced data',
  'workers/src/repair-nightly/repair-nightly.ts':
    'nightly scraper repair from redacted page skeletons; no synced data',
  'api/src/services/llm/resolveLlmConfig.ts':
    'model settings for material matching; its callers check consent before any call',
  'agents/src/service/PersonalizedNotificationService/PersonalizedNotificationService.ts':
    'is handed its model service and is built nowhere; whoever builds it is scanned here',
};

/** The call sites gated on 9 Dec 2026. Each must still be found, or the scan is broken. */
const GATED_CALL_SITES = [
  'api/src/routes/students/students.ts',
  'api/src/routes/agenda/agenda.ts',
  'api/src/routes/settings/settings.ts',
  'workers/src/digest/digest-sender.ts',
  'workers/src/glance/glance-sender.ts',
  'api/src/services/materialMatching/batchMaterialMatcher.ts',
  'api/src/services/materialMatching/visionDescribeByHash.ts',
];

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage']);

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      found.push(...sourceFiles(path));
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(name) && !/\.(test|spec)\.[a-z]+$/.test(name)) {
      found.push(path);
    }
  }
  return found;
}

/** A file of only `export … from '…'` lines (a barrel) uses nothing. */
function isBarrel(source: string): boolean {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return /^(\s*export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+['"][^'"]+['"];)*\s*$/.test(code);
}

function packagePath(path: string): string {
  return relative(PACKAGES_DIR, path).split(sep).join('/');
}

function modelUsingFiles(): string[] {
  return SCANNED.flatMap((dir) => sourceFiles(join(PACKAGES_DIR, dir)))
    .map((path) => ({ path: packagePath(path), source: readFileSync(path, 'utf8') }))
    .filter(({ path }) => !path.startsWith(MODEL_SERVICES_DIR))
    .filter(({ source }) => MODEL_USE.test(source) && !isBarrel(source))
    .map(({ path, source }) => (CONSENT_CHECK.test(source) ? `${path} [checked]` : path));
}

describe('server AI consent before a model call', () => {
  const found = modelUsingFiles();

  it('is checked in every file that builds or calls a model service', () => {
    const unchecked = found.filter(
      (entry) => !entry.endsWith(' [checked]') && !(entry in ALLOWED_WITHOUT_CHECK)
    );
    expect(unchecked).toEqual([]);
  });

  it('still finds the call sites it guards', () => {
    for (const path of GATED_CALL_SITES) {
      expect(found).toContain(`${path} [checked]`);
    }
  });

  it('lists as exceptions only files that exist and still use a model', () => {
    for (const path of Object.keys(ALLOWED_WITHOUT_CHECK)) {
      expect(existsSync(join(PACKAGES_DIR, path))).toBe(true);
      expect(found.some((entry) => entry === path || entry === `${path} [checked]`)).toBe(true);
    }
  });
});
