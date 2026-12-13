import { expect, it } from 'vitest';
import { observe } from './observer.ts';

const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const pr = { number: 18, head: { sha: head }, base: { sha: 'c'.repeat(40) },
  body: '## Outcome\n* Result: Blocked pending CI.\n## Papercuts', draft: false };
const check = { id: 5, name: 'verify', app: { id: 42 }, status: 'completed', conclusion: 'success' };

function fixture(runs: unknown[], changes: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = {
    'commits/main': { sha: base },
    [`compare/${pr.base.sha}...${head}`]: { behind_by: 0 },
    'rules/branches/main': [{ type: 'deletion' }, { type: 'required_status_checks', parameters: {
      required_status_checks: [{ context: 'verify', integration_id: 42 }],
    } }],
    'pulls?state=open&base=main&per_page=100&page=1': [pr],
    [`compare/${base}...${head}`]: { behind_by: 6 },
    [`commits/${head}/check-runs?filter=all&per_page=100&page=1`]: { check_runs: runs },
    'pulls/18/reviews?per_page=100&page=1': [],
    ...changes,
  };
  return observe((path) => {
    if (!(path in data)) throw new Error(`Unexpected request: ${path}`);
    return Promise.resolve(data[path]);
  });
}

it('flags stale CI prose separately from branch lag and non-required acceptance', async () => {
  const result = await fixture([check, { ...check, id: 2, conclusion: 'failure' },
    { ...check, name: 'acceptance', app: { id: 15368 }, id: 6, conclusion: 'failure' }]);
  expect(result).toMatchObject([{ number: 18, behind: 6, required: 'passed', acceptance: 'failure',
    possibleStaleCiNote: true, submittedReviews: 0, head, base }]);
});

it('does not infer success from missing checks or a different app', async () => {
  expect(await fixture([{ ...check, app: { id: 99 } }])).toMatchObject([
    { required: 'missing', possibleStaleCiNote: false },
  ]);
});

it('new pending runs supersede old successes', async () => {
  expect(await fixture([check, { ...check, id: 7, status: 'queued', conclusion: null }]))
    .toMatchObject([{ required: 'pending', possibleStaleCiNote: false }]);
});

it('rejects invalid GitHub data instead of reporting an empty queue', async () => {
  await expect(fixture([], { 'pulls?state=open&base=main&per_page=100&page=1': {} }))
    .rejects.toThrow(/expected array/i);
});

it('uses a later page of runs and counts submitted reviews, not drafts', async () => {
  const old = Array.from({ length: 100 }, (_, i) => ({ ...check, id: i + 1 }));
  expect(await fixture(old, {
    [`commits/${head}/check-runs?filter=all&per_page=100&page=2`]: {
      check_runs: [{ ...check, id: 101, conclusion: 'failure' }],
    },
    'pulls/18/reviews?per_page=100&page=1': [{ state: 'PENDING' }, { state: 'COMMENTED' }],
  })).toMatchObject([{ required: 'not-green', submittedReviews: 1, possibleStaleCiNote: false }]);
});