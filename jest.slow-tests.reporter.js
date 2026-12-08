/**
 * Lists the tests that ran slowly, so one that is drifting toward its time limit is seen before it
 * fails a deploy gate. It never fails a run.
 *
 * A test is slow when it took more than SLOW_TEST_WARN_MS (default 2500, half of Jest's 5 s limit).
 * On GitHub Actions each one is also an annotation on the run.
 */
const DEFAULT_WARN_MS = 2500;
const MAX_LISTED = 15;

class SlowTestsReporter {
  constructor(globalConfig, options = {}) {
    const fromEnv = Number(process.env.SLOW_TEST_WARN_MS);
    this.warnMs =
      Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : (options.warnMs ?? DEFAULT_WARN_MS);
    this.slow = [];
  }

  onTestCaseResult(test, result) {
    const ms = result.duration ?? 0;
    if (ms <= this.warnMs) return;
    const root = test.context.config.rootDir;
    this.slow.push({
      ms,
      file: String(test.path).replace(`${root}/`, ''),
      name: result.fullName,
      pkg: test.context.config.displayName?.name ?? '',
    });
  }

  onRunComplete() {
    if (this.slow.length === 0) return;
    this.slow.sort((a, b) => b.ms - a.ms);
    const lines = this.slow
      .slice(0, MAX_LISTED)
      .map((s) => `  ${(s.ms / 1000).toFixed(1)} s  ${s.file}  ${s.name}`);
    const more =
      this.slow.length > MAX_LISTED ? `\n  … and ${this.slow.length - MAX_LISTED} more` : '';
    console.log(
      `\nSlow tests (over ${(this.warnMs / 1000).toFixed(1)} s; Jest's own limit is 5 s unless a file sets one):\n${lines.join('\n')}${more}\n`
    );
    if (process.env.GITHUB_ACTIONS === 'true') {
      for (const s of this.slow.slice(0, MAX_LISTED)) {
        const title = `${s.pkg ? `${s.pkg}: ` : ''}slow test ${(s.ms / 1000).toFixed(1)} s`;
        console.log(`::warning file=${s.file},title=${title}::${s.name.replace(/[\r\n%]/g, ' ')}`);
      }
    }
  }
}

module.exports = SlowTestsReporter;
