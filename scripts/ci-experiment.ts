#!/usr/bin/env bun
/**
 * Parallel CI experiment runner for hither_app (supports --runs N for p50).
 *
 * Usage:
 *   bun scripts/ci-experiment.ts [--round R11] [--runs 3] [--no-cache] [--budget 60] [--poll 15] [--no-append] [--no-push] [--json path] <branch...>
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
  runs: number;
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

type VariantSummary = {
  branch: string;
  sha: string;
  runs: VariantResult[];
  allPassed: boolean;
  p50WallSec: number;
  minWallSec: number;
  maxWallSec: number;
  medianRun: VariantResult;
  overBudget: boolean;
};

const FORBIDDEN_REFS = new Set(['master', 'main', 'refs/heads/master', 'refs/heads/main', 'HEAD']);
const SETUP_STEP_RE = /^(?:Set up job|Complete job|Post |Run actions\/checkout|Run actions\/setup-|Run oven-sh\/setup-|Run denoland\/setup-|Run supabase\/setup-|Run \.\/\.github\/actions\/setup-|Cache |Collect |Hand the shard|Upload )/;

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    branches: [],
    round: `Round ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z`,
    runs: 1,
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
    else if (arg === '--runs' && argv[i + 1]) opts.runs = Number(argv[++i]);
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
  if (!Number.isInteger(opts.runs) || opts.runs < 1) throw new Error('--runs must be a positive integer');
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

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

async function resolveBranchSha(branch: string): Promise<string> {
  return mustExec(['git', 'rev-parse', '--verify', `refs/heads/${branch}`], `git rev-parse ${branch}`);
}

async function pushBranch(branch: string, opts: CliOptions): Promise<string> {
  const sha = await resolveBranchSha(branch);
  if (opts.push) {
    console.log(`[push] ${branch} (${sha.slice(0, 8)})`);
    await mustExec(['git', 'push', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], `git push ${branch}`);
  }
  return sha;
}

async function dispatchOnce(branch: string, opts: CliOptions, runIdx: number): Promise<number> {
  const beforeMs = Date.now();
  const dispatchArgs = [
    'workflow', 'run', 'ci.yml',
    '-R', opts.repo,
    '--ref', branch,
    '-f', 'full=true',
    ...(opts.noCache ? ['-f', 'no_cache=true'] : ['-f', 'no_cache=false']),
  ];
  console.log(`[dispatch] ${branch} #${runIdx}/${opts.runs} full=true no_cache=${opts.noCache}`);
  await mustExec(['gh', ...dispatchArgs], `gh workflow run ${branch}`);
  return beforeMs;
}

async function findRunId(repo: string, branch: string, beforeMs: number, sha: string, used: Set<number>): Promise<number | null> {
  const url = `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&event=workflow_dispatch&per_page=15`;
  const res = await exec(['gh', 'api', url]);
  if (res.code !== 0) return null;
  const data = JSON.parse(res.stdout) as { workflow_runs: Array<{ id: number; head_sha: string; created_at: string; status: string }> };
  const match = data.workflow_runs.find(r => !used.has(r.id) && r.head_sha === sha && Date.parse(r.created_at) >= beforeMs - 10_000);
  return match?.id ?? null;
}

async function fetchRunStatus(repo: string, runId: number): Promise<{ status: string; conclusion: string | null; created_at: string; updated_at: string; html_url: string }> {
  const out = await mustExec(['gh', 'api', `repos/${repo}/actions/runs/${runId}`], `fetch run ${runId}`);
  return JSON.parse(out);
}

async function fetchRunJobs(repo: string, runId: number): Promise<JobRecord[]> {
  const out = await mustExec(['gh', 'api', `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, '--paginate'], `fetch jobs ${runId}`);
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
  return { name: job.name, conclusion: job.conclusion ?? job.status, waitSec, setupSec, runSec, totalSec, slowestStep };
}

function analyzeVariant(
  branch: string,
  sha: string,
  runId: number,
  runInfo: { conclusion: string | null; created_at: string; updated_at: string; html_url: string },
  rawJobs: JobRecord[],
  budgetSec: number,
): VariantResult {
  const jobs = rawJobs.filter(j => j.started_at && j.completed_at && j.conclusion !== 'skipped').map(analyzeJob);
  const ciReq = rawJobs.find(j => j.name === 'ci-required' && j.completed_at);
  const wallEndIso = ciReq?.completed_at ?? runInfo.updated_at;
  const wallSec = secondsBetween(runInfo.created_at, wallEndIso);
  const workJobs = jobs.filter(j => !['scope', 'ci-required', 'record-validated-tree'].includes(j.name));
  const criticalJob = workJobs.length ? workJobs.reduce((max, j) => (j.totalSec > max.totalSec ? j : max)) : null;
  let slowestStep: { job: string; name: string; sec: number } | null = null;
  for (const j of workJobs) {
    if (!slowestStep || j.slowestStep.sec > slowestStep.sec) {
      slowestStep = { job: j.name, name: j.slowestStep.name, sec: j.slowestStep.sec };
    }
  }
  const parallelStarts = rawJobs
    .filter(j => !['scope', 'verify', 'ci-required', 'record-validated-tree'].includes(j.name) && j.started_at)
    .map(j => Date.parse(j.started_at as string));
  const maxParallelStartSpreadSec = parallelStarts.length >= 2 ? (Math.max(...parallelStarts) - Math.min(...parallelStarts)) / 1000 : 0;
  return {
    branch, sha, runId, url: runInfo.html_url, conclusion: runInfo.conclusion ?? 'unknown',
    wallSec,
    sumWaitSec: workJobs.reduce((s, j) => s + j.waitSec, 0),
    sumSetupSec: workJobs.reduce((s, j) => s + j.setupSec, 0),
    sumRunSec: workJobs.reduce((s, j) => s + j.runSec, 0),
    criticalJob, slowestStep, jobCount: jobs.length, maxParallelStartSpreadSec,
    overBudget: wallSec > budgetSec, jobs,
  };
}

function summarize(branch: string, sha: string, runs: VariantResult[], budgetSec: number): VariantSummary {
  const walls = runs.map(r => r.wallSec);
  const p50WallSec = median(walls);
  const byWall = [...runs].sort((a, b) => a.wallSec - b.wallSec);
  const medianRun = byWall[Math.floor((byWall.length - 1) / 2)];
  return {
    branch, sha, runs,
    allPassed: runs.every(r => r.conclusion === 'success'),
    p50WallSec,
    minWallSec: Math.min(...walls),
    maxWallSec: Math.max(...walls),
    medianRun,
    overBudget: p50WallSec > budgetSec,
  };
}

function fmt(sec: number): string {
  return `${sec.toFixed(1)}s`;
}

function renderReport(opts: CliOptions, summaries: VariantSummary[]): string {
  const ranked = [...summaries].sort((a, b) => a.p50WallSec - b.p50WallSec);
  const lines: string[] = [];
  lines.push(`### ${opts.round} (runs: ${opts.runs}, budget: ${opts.budgetSec}s, no_cache: ${opts.noCache})`);
  lines.push('');
  if (opts.runs === 1) {
    lines.push('| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |');
    lines.push('|---:|---|---|---|---|---:|---|---|---|---|');
    ranked.forEach((s, idx) => {
      const r = s.medianRun;
      const crit = r.criticalJob ? `\`${r.criticalJob.name}\` (${fmt(r.criticalJob.waitSec)}/${fmt(r.criticalJob.setupSec)}/${fmt(r.criticalJob.runSec)} = **${fmt(r.criticalJob.totalSec)}**)` : 'n/a';
      const slow = r.slowestStep ? `${r.slowestStep.job}: \`${r.slowestStep.name}\` (${fmt(r.slowestStep.sec)})` : 'n/a';
      const flag = s.overBudget ? `OVER (+${fmt(s.p50WallSec - opts.budgetSec)})` : 'OK';
      lines.push(`| ${idx + 1} | \`${r.branch}\` | \`${r.sha.slice(0, 8)}\` | [${r.runId}](${r.url}) | ${r.conclusion} | **${fmt(r.wallSec)}** | ${flag} | ${crit} | ${slow} | ${r.jobCount} jobs / ${fmt(r.maxParallelStartSpreadSec)} |`);
    });
  } else {
    lines.push('| Rank | Variant | SHA | Pass | p50 Wall | Min–Max | Runs | Budget | Median Critical Job (wait/setup/run = total) | Slowest Step | Jobs / Spread |');
    lines.push('|---:|---|---|---|---:|---|---|---|------|---|---|');
    ranked.forEach((s, idx) => {
      const r = s.medianRun;
      const crit = r.criticalJob ? `\`${r.criticalJob.name}\` (${fmt(r.criticalJob.waitSec)}/${fmt(r.criticalJob.setupSec)}/${fmt(r.criticalJob.runSec)} = **${fmt(r.criticalJob.totalSec)}**)` : 'n/a';
      const slow = r.slowestStep ? `${r.slowestStep.job}: \`${r.slowestStep.name}\` (${fmt(r.slowestStep.sec)})` : 'n/a';
      const flag = s.overBudget ? `OVER (+${fmt(s.p50WallSec - opts.budgetSec)})` : 'OK';
      const runLinks = s.runs.map(x => `[${x.runId}](${x.url})=${fmt(x.wallSec)}${x.conclusion === 'success' ? '' : '✗'}`).join(', ');
      lines.push(`| ${idx + 1} | \`${s.branch}\` | \`${s.sha.slice(0, 8)}\` | ${s.allPassed ? 'PASS' : 'FAIL'} | **${fmt(s.p50WallSec)}** | ${fmt(s.minWallSec)}–${fmt(s.maxWallSec)} | ${runLinks} | ${flag} | ${crit} | ${slow} | ${r.jobCount} / ${fmt(r.maxParallelStartSpreadSec)} |`);
    });
  }
  lines.push('');
  for (const s of ranked) {
    const r = s.medianRun;
    lines.push(`<details><summary>${s.branch} median run (${r.runId}, ${fmt(r.wallSec)}) per-job split</summary>`);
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

async function runBranchSeries(branch: string, opts: CliOptions): Promise<VariantSummary> {
  const sha = await pushBranch(branch, opts);
  const used = new Set<number>();
  const results: VariantResult[] = [];
  for (let i = 1; i <= opts.runs; i += 1) {
    const beforeMs = await dispatchOnce(branch, opts, i);
    let runId: number | null = null;
    const startWait = Date.now();
    while (runId === null) {
      if (Date.now() - startWait > 120_000) throw new Error(`Timed out locating run for ${branch} #${i}`);
      runId = await findRunId(opts.repo, branch, beforeMs, sha, used);
      if (runId === null) await Bun.sleep(5_000);
    }
    used.add(runId);
    console.log(`[found] ${branch} #${i} -> run ${runId}`);
    let info: Awaited<ReturnType<typeof fetchRunStatus>>;
    while (true) {
      info = await fetchRunStatus(opts.repo, runId);
      if (info.status === 'completed') break;
      console.log(`[poll] ${branch} #${i} (${runId}) -> ${info.status}`);
      await Bun.sleep(opts.pollSec * 1000);
    }
    console.log(`[done] ${branch} #${i} (${runId}) -> ${info.conclusion}`);
    const rawJobs = await fetchRunJobs(opts.repo, runId);
    results.push(analyzeVariant(branch, sha, runId, info, rawJobs, opts.budgetSec));
  }
  return summarize(branch, sha, results, opts.budgetSec);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const summaries = await Promise.all(opts.branches.map(b => runBranchSeries(b, opts)));
  const report = renderReport(opts, summaries);
  console.log('\n' + report);

  if (opts.jsonOut) {
    fs.mkdirSync(path.dirname(path.resolve(opts.jsonOut)), { recursive: true });
    fs.writeFileSync(opts.jsonOut, JSON.stringify({ opts, summaries }, null, 2) + '\n');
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
