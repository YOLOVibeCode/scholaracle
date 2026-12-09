#!/usr/bin/env node
// sm: read-first operations for Scholarmancy production. See tools/ops/README.md.
import { execFileSync } from 'node:child_process';
import { totp, redact, isReadablePath } from './lib.mjs';

const API = process.env.SM_API ?? 'https://api.scholarmancy.com';
const WEB = process.env.SM_WEB ?? 'https://scholarmancy.com';
const REPO = process.env.SM_REPO ?? 'YOLOVibeCode/scholaracle';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const raw = args.includes('--raw');
const [cmd, ...rest] = args.filter((a) => !a.startsWith('--'));

function sh(file, argv) {
  try {
    return execFileSync(file, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return `ERROR ${String(e.stderr || e.message).split('\n')[0]}`;
  }
}

async function version(base) {
  try {
    const r = await fetch(`${base}/api/health/version`, { signal: AbortSignal.timeout(10_000) });
    const j = await r.json();
    return String(j.commit ?? j.sha ?? '').slice(0, 8) || `HTTP ${r.status}`;
  } catch (e) {
    return `unreachable (${e.message})`;
  }
}

async function deploy() {
  console.log(`api  ${await version(API)}`);
  console.log(`web  ${await version(WEB)}`);
  const w = sh('railway', ['deployment', 'list', '--service', 'workers', '--environment', 'production', '--json']);
  try {
    const d = JSON.parse(w)[0];
    console.log(`workers ${d.meta?.commitHash?.slice(0, 8)} ${d.status}`);
  } catch {
    console.log(`workers ${w.slice(0, 80)}`);
  }
  for (const s of ['api', 'web']) {
    const out = sh('railway', ['deployment', 'list', '--service', s, '--environment', 'production', '--json']);
    try {
      const rows = JSON.parse(out).slice(0, 3).map((d) => `${d.meta?.commitHash?.slice(0, 8)} ${d.status}`);
      console.log(`${s} deployments: ${rows.join(' | ')}  (SKIPPED = a red check; a green re-run does not redeploy it)`);
    } catch {
      /* railway not available */
    }
  }
  const runs = sh('gh', ['run', 'list', '--repo', REPO, '--branch', 'main', '--limit', '3', '--json', 'headSha,name,status,conclusion',
    '-q', '.[] | "\\(.headSha[0:8]) \\(.name) \\(.status) \\(.conclusion // "-")"']);
  console.log(`main runs:\n${runs.split('\n').map((l) => `  ${l}`).join('\n')}`);
}

function checks(pr) {
  const out = sh('gh', ['pr', 'checks', pr, '--repo', REPO]);
  const rows = out.split('\n').map((l) => l.split('\t'));
  const pending = rows.filter((r) => r[1] === 'pending').length;
  const failing = rows.filter((r) => r[1] && !['pass', 'skipping', 'pending'].includes(r[1])).map((r) => r[0]);
  return { total: rows.length, pending, failing };
}

async function ship(pr) {
  if (!pr) throw new Error('usage: sm ship <pr> [--apply]');
  for (let i = 0; i < 90; i++) {
    const c = checks(pr);
    process.stdout.write(`checks: ${c.total - c.pending}/${c.total} done, failing: ${c.failing.join(', ') || 'none'}\n`);
    if (c.failing.length) throw new Error('a check failed; not merging');
    if (c.pending === 0) break;
    await sleep(20_000);
  }
  if (!apply) {
    console.log('All checks pass. Dry run: nothing merged. Add --apply to squash-merge and wait for production.');
    return;
  }
  console.log(sh('gh', ['pr', 'merge', pr, '--repo', REPO, '--squash']) || 'merged');
  const sha = sh('gh', ['pr', 'view', pr, '--repo', REPO, '--json', 'mergeCommit', '-q', '.mergeCommit.oid']).slice(0, 8);
  console.log(`merge commit ${sha}; waiting for production`);
  for (let i = 0; i < 120; i++) {
    const [a, w] = [await version(API), await version(WEB)];
    if (a === sha && w === sha) {
      console.log(`production runs ${sha} (api, web)`);
      return;
    }
    await sleep(30_000);
  }
  console.log('production did not reach the merge commit in 60 min. Run: sm deploy (a skipped deploy needs the next push).');
  process.exitCode = 1;
}

let cachedToken;
async function adminToken() {
  if (cachedToken) return cachedToken;
  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_TOTP_SECRET } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !ADMIN_TOTP_SECRET) {
    throw new Error('No admin credentials in the environment. Run through: opx run --env-file <file> -- sm ...');
  }
  const post = async (p, b) => {
    const r = await fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    return { s: r.status, j: await r.json().catch(() => ({})) };
  };
  const a = await post('/api/admin/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  if (!a.j.mfaToken) throw new Error(`admin login refused (HTTP ${a.s})`);
  const b = await post('/api/admin/auth/mfa/verify', { mfaToken: a.j.mfaToken, token: totp(ADMIN_TOTP_SECRET) });
  if (!b.j.token) throw new Error(`admin MFA refused (HTTP ${b.s})`);
  cachedToken = b.j.token;
  return cachedToken;
}

async function adminGet(path) {
  if (!isReadablePath(path)) throw new Error(`refused: ${path} is not a readable admin path`);
  const r = await fetch(API + path, { headers: { authorization: `Bearer ${await adminToken()}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`HTTP ${r.status} ${JSON.stringify(redact(j)).slice(0, 200)}`);
  return j;
}

function print(j) {
  console.log(JSON.stringify(raw ? j : redact(j), null, 2));
}

const HELP = `sm <command>
  deploy                    what runs in production, why a deploy was skipped, last main runs
  ship <pr> [--apply]       wait for checks; with --apply squash-merge and wait for production
  login-check               admin login status (needs credentials via opx run)
  get </api/admin/...>      read one admin endpoint, personal fields redacted (--raw to see them)
  sync-status               admin diagnostics: sync status
  student <studentId>       admin diagnostics: one child's data summary
  explain-missing <studentId>  why a child's missing count is what it is, row by row
  runs <studentId>          a child's recent sync runs, with a failed run's context
  explain-message <studentId> [days]  why alerts were sent, held, kept for a digest or skipped (default 7 days)
Writes need --apply. Personal fields are redacted unless --raw. See tools/ops/README.md.`;

try {
  if (cmd === 'deploy') await deploy();
  else if (cmd === 'ship') await ship(rest[0]);
  else if (cmd === 'login-check') {
    await adminToken();
    console.log('admin login ok (password and MFA accepted)');
  } else if (cmd === 'get') print(await adminGet(rest[0] ?? ''));
  else if (cmd === 'sync-status') print(await adminGet('/api/admin/diagnostics/sync-status'));
  else if (cmd === 'student') print(await adminGet(`/api/admin/diagnostics/student-data/${encodeURIComponent(rest[0] ?? '')}`));
  else if (cmd === 'explain-missing')
    print(await adminGet(`/api/admin/diagnostics/explain-missing/${encodeURIComponent(rest[0] ?? '')}`));
  else if (cmd === 'explain-message')
    print(await adminGet(`/api/admin/diagnostics/explain-message/${encodeURIComponent(rest[0] ?? '')}?days=${encodeURIComponent(rest[1] ?? '7')}`));
  else if (cmd === 'runs')
    print(await adminGet(`/api/admin/diagnostics/ingest-runs/${encodeURIComponent(rest[0] ?? '')}`));
  else console.log(HELP);
} catch (e) {
  console.error(`sm: ${e.message}`);
  process.exitCode = 1;
}
