#!/usr/bin/env bun
/**
 * Parallel CI experiment runner for hither_app.
 *
 * Usage:
 *   bun scripts/ci-experiment.ts [--round R5] [--no-cache] [--budget 60] [--poll 15] [--no-append] [--no-push] <branch...>
 *
 * Safety:
 *   - Never pushes master/main.
 *   - Never uses --force / --force-with-lease.
 */
import fs from 'node:fs';
import path from 'node:path';

type CliOptions = {
  branches: string[];
  round: string;
  noCache: boolean;
  budgetSec: number;
  pollSec: number;
  docPath: string;
  appendDoc: boolean;
  push: boolean;
  jsonOut: string | null;
  repo: string;
};

type StepRecord = {
  name: string;
  started_at: string | null;
  completed_at: string | null;
  conclusion: string | null;
};

type JobRecord = {
  id: number;
  name: string;
  conclusion: string | null;
  status: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  steps?: StepRecord[];
};

type JobTiming = {
  name: string;
  conclusion: string;
  waitSec: number;
  setupSec: number;
  runSec: number;
  totalSec: number;
  slowestStep: { name: string; sec: number };
};

type VariantResult = {
  branch: string;
  sha: string;
  runId: number;
  url: string;
  conclusion: string;
  wallSec: number;
  sumWaitSec: number;
  sumSetupSec: number;
  sumRunSec: number;
  criticalJob: JobTiming | null;
  slowestStep: { job: string; name: string; sec: number } | null;
  jobCount: number;
  maxParallelStartSpreadSec: number;
  overBudget: boolean;
  jobs: JobTiming[];
};

const FORBIDDEN_REFS = new Set(['master', 'main', 'refs/heads/master', 'refs/heads/main', 'HEAD']);
const SETUP_STEP_RE = /^(?:Set up job|Complete job|Post |Run actions\/checkout|Run actions\/setup-|Run oven-sh\/setup-|Run denoland\/setup-|Run supabase\/setup-|Run \.\/\.github\/actions\/setup-|Cache |Collect |Hand the shard|Upload )/;

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    branches: [],
    round: `Round ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z`,
    noCache: false,
    budgetSec: 60,
    pollSec: 15,
    docPath: 'docs/ci-performance.md',
    appendDoc: true,
    push: true,
    jsonOut: null,
    repo: 'Yupoer/hither_app',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-cache') opts.noCache = true;
    else if (arg === '--no-append') opts.appendDoc = false;
    else if (arg === '--no-push') opts.push = false;
    else if (arg === '--round' && argv[i + 1]) opts.round = argv[++i];
    else if (arg === '--budget' && argv[i + 1]) opts.budgetSec = Number(argv[++i]);
    else if (arg === '--poll' && argv[i + 1]) opts.pollSec = Number(argv[++i]);
    else if (arg === '--doc' && argv[i + 1]) opts.docPath = argv[++i];
    else if (arg === '--json' && argv[i + 1]) opts.jsonOut = argv[++i];
    else if (arg === '--repo' && argv[i + 1]) opts.repo = argv[++i];
    else if (arg.startsWith('-')) throw new Error(`Unknown or incomplete flag: ${arg}`);
    else opts.branches.push(arg);
  }
  if (opts.branches.length === 0) {
    throw new Error('Usage: bun scripts/ci-experiment.ts [options] <branch...>');
  }
  if (!Number.isFinite(opts.budgetSec) || opts.budgetSec <= 0) throw new Error('--budget must be positive');
  if (!Number.isFinite(opts.pollSec) || opts.pollSec < 5) throw new Error('--poll must be >= 5 seconds');
  for (const branch of opts.branches) {
    const normalized = branch.trim();
    if (!normalized || FORBIDDEN_REFS.has(normalized) || normalized.startsWith('-') || normalized.includes('..') || normalized.includes(' ')) {
      throw new Error(`Refusing unsafe branch name: ${branch}`);
    }
    if (normalized.endsWith('/master') || normalized.endsWith('/main')) {
      throw new Error(`Refusing protected branch ref: ${branch}`);
    }
  }
  return opts;
}

async function exec(cmd: string[], cwd?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout: stdout.trim(), stderr: stderr.trim() };
}

async function mustExec(cmd: string[], label: string): Promise<string> {
  const res = await exec(cmd);
  if (res.code !== 0) {
    throw new Error(`${label} failed (exit ${res.code}): ${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

function secondsBetween(startIso: string | null, endIso: string | null): number {
  if (!startIso || !endIso) return 0;
  return Math.max(0, (Date.parse(endIso) - Date.parse(startIso)) / 1000);
}

async function resolveBranchSha(branch: string): Promise<string> {
  const out = await mustExec(['git', 'rev-parse', '--verify', `refs/heads/${branch}`], `git rev-parse ${branch}`);
  return out;
}

async function pushAndDispatch(branch: string, opts: CliOptions): Promise<{ branch: string; sha: string; beforeMs: number }> {
  const sha = await resolveBranchSha(branch);
  if (opts.push) {
    // Explicitly forbid force push; push exact local branch ref to origin/<branch>.
    console.log(`[push] ${branch} (${sha.slice(0, 8)})`);
    await mustExec(['git', 'push', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], `git push ${branch}`);
  }
  const beforeMs = Date.now();
  const dispatchArgs = [
    'workflow', 'run', 'ci.yml',
    '-R', opts.repo,
    '--ref', branch,
    '-f', 'full=true',
    ...(opts.noCache ? ['-f', 'no_cache=true'] : ['-f', 'no_cache=false']),
  ];
  console.log(`[dispatch] ${branch} full=true no_cache=${opts.noCache}`);
  await mustExec(['gh', ...dispatchArgs], `gh workflow run ${branch}`);
  return { branch, sha, beforeMs };
}

async function findRunId(repo: string, branch: string, beforeMs: number, sha: string): Promise<number | null> {
  const url = `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&event=workflow_dispatch&per_page=10`;
  const res = await exec(['gh', 'api', url]);
  if (res.code !== 0) return null;
  const data = JSON.parse(res.stdout) as { workflow_runs: Array<{ id: number; head_sha: string; created_at: string; status: string }> };
  const match = data.workflow_runs.find(r => r.head_sha === sha && Date.parse(r.created_at) >= beforeMs - 10_000);
  return match?.id ?? null;
}

async function fetchRunStatus(repo: string, runId: number): Promise<{ status: string; conclusion: string | null; created_at: string; updated_at: string; html_url: string }> {
  const out = await mustExec(['gh', 'api', `repos/${repo}/actions/runs/${runId}`], `fetch run ${runId}`);
  return JSON.parse(out);
}

async function fetchRunJobs(repo: string, runId: number): Promise<JobRecord[]> {
  const out = await mustExec(['gh', 'api', `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, '--paginate'], `fetch jobs ${runId}`);
  // --paginate with JSON objects emits concatenated JSON objects when >1 page.
  const jobs: JobRecord[] = [];
  const trimmed = out.trim();
  if (!trimmed) return jobs;
  try {
    const parsed = JSON.parse(trimmed) as { jobs?: JobRecord[] };
    return parsed.jobs ?? [];
  } catch {
    for (const chunk of trimmed.split(/\}\s*\{/)) {
      const text = (chunk.startsWith('{') ? '' : '{') + chunk + (chunk.endsWith('}') ? '' : '}');
      const parsed = JSON.parse(text) as { jobs?: JobRecord[] };
      if (parsed.jobs) jobs.push(...parsed.jobs);
    }
    return jobs;
  }
}

function analyzeJob(job: JobRecord): JobTiming {
  const waitSec = secondsBetween(job.created_at, job.started_at);
  const totalSec = secondsBetween(job.started_at, job.completed_at);
  let setupSec = 0;
  let runSec = 0;
  let slowestStep = { name: '(none)', sec: 0 };
  for (const step of job.steps ?? []) {
    const dur = secondsBetween(step.started_at, step.completed_at);
    if (SETUP_STEP_RE.test(step.name)) setupSec += dur;
    else runSec += dur;
    if (dur > slowestStep.sec && !/^Complete job$|^Post /.test(step.name)) {
      slowestStep = { name: step.name, sec: dur };
    }
  }
  return {
    name: job.name,
    conclusion: job.conclusion ?? job.status,
    waitSec,
    setupSec,
    runSec,
    totalSec,
    slowestStep,
  };
}

function analyzeVariant(
  branch: string,
  sha: string,
  runId: number,
  runInfo: { conclusion: string | null; created_at: string; updated_at: string; html_url: string },
  rawJobs: JobRecord[],
  budgetSec: number,
): VariantResult {
  const jobs = rawJobs
    .filter(j => j.started_at && j.completed_at && j.conclusion !== 'skipped')
    .map(analyzeJob);
  const ciReq = rawJobs.find(j => j.name === 'ci-required' && j.completed_at);
  const wallEndIso = ciReq?.completed_at ?? runInfo.updated_at;
  const wallSec = secondsBetween(runInfo.created_at, wallEndIso);
  const workJobs = jobs.filter(j => !['scope', 'ci-required', 'record-validated-tree'].includes(j.name));
  const criticalJob = workJobs.length
    ? workJobs.reduce((max, j) => (j.totalSec > max.totalSec ? j : max))
    : null;
  let slowestStep: { job: string; name: string; sec: number } | null = null;
  for (const j of workJobs) {
    if (!slowestStep || j.slowestStep.sec > slowestStep.sec) {
      slowestStep = { job: j.name, name: j.slowestStep.name, sec: j.slowestStep.sec };
    }
  }
  const parallelStarts = rawJobs
    .filter(j => !['scope', 'verify', 'ci-required', 'record-validated-tree'].includes(j.name) && j.started_at)
    .map(j => Date.parse(j.started_at as string));
  const maxParallelStartSpreadSec = parallelStarts.length >= 2
    ? (Math.max(...parallelStarts) - Math.min(...parallelStarts)) / 1000
    : 0;
  return {
    branch,
    sha,
    runId,
    url: runInfo.html_url,
    conclusion: runInfo.conclusion ?? 'unknown',
    wallSec,
    sumWaitSec: workJobs.reduce((s, j) => s + j.waitSec, 0),
    sumSetupSec: workJobs.reduce((s, j) => s + j.setupSec, 0),
    sumRunSec: workJobs.reduce((s, j) => s + j.runSec, 0),
    criticalJob,
    slowestStep,
    jobCount: jobs.length,
    maxParallelStartSpreadSec,
    overBudget: wallSec > budgetSec,
    jobs,
  };
}

function fmt(sec: number): string {
  return `${sec.toFixed(1)}s`;
}

function renderReport(opts: CliOptions, results: VariantResult[]): string {
  const ranked = [...results].sort((a, b) => a.wallSec - b.wallSec);
  const lines: string[] = [];
  lines.push(`### ${opts.round} (budget: ${opts.budgetSec}s, no_cache: ${opts.noCache})`);
  lines.push('');
  lines.push('| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |');
  lines.push('|---:|---|---|---|---|---:|---|---|---|---|');
  ranked.forEach((r, idx) => {
    const crit = r.criticalJob
      ? `\`${r.criticalJob.name}\` (${fmt(r.criticalJob.waitSec)}/${fmt(r.criticalJob.setupSec)}/${fmt(r.criticalJob.runSec)} = **${fmt(r.criticalJob.totalSec)}**)`
      : 'n/a';
    const slow = r.slowestStep ? `${r.slowestStep.job}: \`${r.slowestStep.name}\` (${fmt(r.slowestStep.sec)})` : 'n/a';
    const flag = r.overBudget ? `OVER (+${fmt(r.wallSec - opts.budgetSec)})` : 'OK';
    lines.push(`| ${idx + 1} | \`${r.branch}\` | \`${r.sha.slice(0, 8)}\` | [${r.runId}](${r.url}) | ${r.conclusion} | **${fmt(r.wallSec)}** | ${flag} | ${crit} | ${slow} | ${r.jobCount} jobs / ${fmt(r.maxParallelStartSpreadSec)} |`);
  });
  lines.push('');
  for (const r of ranked) {
    lines.push(`<details><summary>${r.branch} (${r.runId}) per-job split</summary>`);
    lines.push('');
    lines.push('| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |');
    lines.push('|---|---|---:|---:|---:|---:|---|');
    for (const j of [...r.jobs].sort((a, b) => b.totalSec - a.totalSec)) {
      lines.push(`| \`${j.name}\` | ${j.conclusion} | ${fmt(j.waitSec)} | ${fmt(j.setupSec)} | ${fmt(j.runSec)} | ${fmt(j.totalSec)} | ${j.slowestStep.name} (${fmt(j.slowestStep.sec)}) |`);
    }
    lines.push('');
    lines.push('</details>');
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dispatched = await Promise.all(opts.branches.map(b => pushAndDispatch(b, opts)));

  // Resolve run IDs
  const pending = new Map(dispatched.map(d => [d.branch, { ...d, runId: null as number | null }]));
  const startWait = Date.now();
  while ([...pending.values()].some(v => v.runId === null)) {
    if (Date.now() - startWait > 120_000) {
      const missing = [...pending.values()].filter(v => v.runId === null).map(v => v.branch);
      throw new Error(`Timed out locating workflow_dispatch runs for: ${missing.join(', ')}`);
    }
    await Promise.all([...pending.values()].map(async entry => {
      if (entry.runId !== null) return;
      entry.runId = await findRunId(opts.repo, entry.branch, entry.beforeMs, entry.sha);
      if (entry.runId !== null) console.log(`[found] ${entry.branch} -> run ${entry.runId}`);
    }));
    if ([...pending.values()].some(v => v.runId === null)) {
      await Bun.sleep(5_000);
    }
  }

  // Poll all runs in parallel until completed
  const completed = new Map<string, Awaited<ReturnType<typeof fetchRunStatus>>>();
  while (completed.size < pending.size) {
    const active = [...pending.values()].filter(e => !completed.has(e.branch));
    await Promise.all(active.map(async entry => {
      const info = await fetchRunStatus(opts.repo, entry.runId as number);
      if (info.status === 'completed') {
        completed.set(entry.branch, info);
        console.log(`[done] ${entry.branch} (${entry.runId}) -> ${info.conclusion}`);
      } else {
        console.log(`[poll] ${entry.branch} (${entry.runId}) -> ${info.status}`);
      }
    }));
    if (completed.size < pending.size) {
      await Bun.sleep(opts.pollSec * 1000);
    }
  }

  // Fetch job timings in parallel
  const results = await Promise.all([...pending.values()].map(async entry => {
    const runId = entry.runId as number;
    const rawJobs = await fetchRunJobs(opts.repo, runId);
    return analyzeVariant(entry.branch, entry.sha, runId, completed.get(entry.branch)!, rawJobs, opts.budgetSec);
  }));

  const report = renderReport(opts, results);
  console.log('\n' + report);

  if (opts.jsonOut) {
    fs.mkdirSync(path.dirname(path.resolve(opts.jsonOut)), { recursive: true });
    fs.writeFileSync(opts.jsonOut, JSON.stringify({ opts, results }, null, 2) + '\n');
  }
  if (opts.appendDoc) {
    fs.mkdirSync(path.dirname(path.resolve(opts.docPath)), { recursive: true });
    fs.appendFileSync(opts.docPath, `\n${report}`);
    console.log(`[doc] Appended results to ${opts.docPath}`);
  }
}

main().catch(error => {
  console.error(`ci-experiment error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
