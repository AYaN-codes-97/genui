import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { classify } from './classify.ts';

const pr = { number: 123, head: 'a'.repeat(40), possibleStaleCiNote: false, checks: [] };
const note = { number: pr.number, head: pr.head, category: 'SPECIFICATION_DRIFT' as const,
  evidence: 'Review found a mismatch with the echo contract.' };

it('marks live data as not queried in offline JSON', () => {
  const cli = fileURLToPath(new URL('./factory-classify.ts', import.meta.url));
  const offline = 'data:text/javascript,globalThis.fetch=undefined';
  const result = execFileSync(process.execPath, ['--import', offline, cli, '--history-only', '--json'],
    { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8' });
  expect(JSON.parse(result)).toMatchObject({ liveQueried: false, rows: [] });
});

it('keeps a review separate from a possible stale CI note', () => {
  expect(classify({ ...pr, possibleStaleCiNote: true }, [note])).toMatchObject([
    { category: 'SPECIFICATION_DRIFT', source: 'review', evidence: note.evidence },
    { category: 'ORCHESTRATION', source: 'signal' },
  ]);
});

it('does not carry a review to another revision or PR', () => {
  for (const changed of [{ ...pr, head: 'b'.repeat(40) }, { ...pr, number: 124 }]) {
    expect(classify(changed, [note])).toMatchObject([{ category: 'UNKNOWN' }]);
  }
});

it('distinguishes a designated exercise from ordinary unmerged work', () => {
  const closed = { number: pr.number, head: pr.head, outcome: 'closed-unmerged' as const };
  expect(classify(closed, [])).toMatchObject([{ category: 'UNKNOWN' }]);
  expect(classify(closed, [{ ...note, category: 'VALIDATION_EXERCISE' }]))
    .toMatchObject([{ category: 'VALIDATION_EXERCISE', source: 'review' }]);
});

it('reports guard failure as a signal without inferring intent or blaming other failures', () => {
  const failed = { name: 'verify', state: 'failure', app: 15368 };
  expect(classify({ ...pr, checks: [failed] }, [])).toMatchObject([{ category: 'UNKNOWN' }]);
  expect(classify({ ...pr, checks: [{ ...failed, name: 'tamper-guard' }] }, []))
    .toMatchObject([{ category: 'GOVERNANCE', source: 'signal' }]);
});