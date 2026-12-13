import { z } from 'zod';

type Read = (path: string) => Promise<unknown>;
const id = z.int().positive();
const ref = z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) });
const pull = z.object({ number: id, head: ref, draft: z.boolean(), body: z.string().nullable() });
// Rules such as deletion have no parameters. Status checks still require settings below.
const rule = z.object({ type: z.string(), parameters: z.unknown().optional() });
const settings = z.object({ required_status_checks: z.array(z.object({
  context: z.string(), integration_id: z.int().nullish(),
})) });
const run = z.object({ id, name: z.string(), app: z.object({ id }).nullable(),
  status: z.string(), conclusion: z.string().nullable() });
const review = z.object({ state: z.string() });
const comparison = z.object({ behind_by: z.int().nonnegative() });

async function pages<T>(read: Read, path: string, parse: (data: unknown) => T[]) {
  const rows: T[] = [];
  const separator = path.includes('?') ? '&' : '?';
  for (let page = 1; ; page++) {
    const batch = parse(await read(`${path}${separator}per_page=100&page=${page}`));
    rows.push(...batch);
    if (batch.length < 100) return rows;
  }
}

function summarize(states: string[]) {
  if (!states.length) return 'unknown';
  if (states.some((s) => !['missing', 'pending', 'success'].includes(s))) return 'not-green';
  if (states.includes('missing')) return 'missing';
  return states.includes('pending') ? 'pending' : 'passed';
}

/** Snapshot of observed head checks, not GitHub merge authorization. */
export async function observe(read: Read) {
  // A PR list's embedded base can lag the branch tip. Compare every head to one snapshot.
  const base = ref.parse(await read('commits/main')).sha;
  const rules = rule.array().parse(await read('rules/branches/main'));
  const required = rules.filter((r) => r.type === 'required_status_checks')
    .flatMap((r) => settings.parse(r.parameters).required_status_checks);
  const pulls = await pages(read, 'pulls?state=open&base=main', (data) => pull.array().parse(data));
  const rows = [];
  for (const pr of pulls) {
    const head = pr.head.sha;
    const { behind_by: behind } = comparison.parse(await read(`compare/${base}...${head}`));
    const runs = await pages(read, `commits/${head}/check-runs?filter=all`,
      (data) => z.object({ check_runs: run.array() }).parse(data).check_runs);
    const reviews = await pages(read, `pulls/${pr.number}/reviews`, (data) => review.array().parse(data));
    runs.sort((a, b) => b.id - a.id);
    function latest(name: string, app?: number | null) {
      const match = runs.find((r) => r.name === name && (app == null || app === -1 || r.app?.id === app));
      if (!match) return 'missing';
      return match.status === 'completed' ? match.conclusion ?? 'unknown' : 'pending';
    }
    const checks = required.map(({ context, integration_id }) => ({
      name: context, app: integration_id ?? null, state: latest(context, integration_id),
    }));
    const status = summarize(checks.map((c) => c.state));
    const pendingNote = /^\s*[-*]\s*Result:\s*blocked pending CI\b/im.test(pr.body ?? '');
    rows.push({ number: pr.number, head, base, draft: pr.draft, behind, checks, required: status,
      acceptance: latest('acceptance', 15368), // GitHub Actions
      submittedReviews: reviews.filter((r) => r.state !== 'PENDING').length,
      possibleStaleCiNote: pendingNote && status === 'passed',
    });
  }
  return rows;
}