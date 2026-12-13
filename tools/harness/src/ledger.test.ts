import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it } from 'vitest';
import { syncLedger } from './ledger.ts';

const closed = {
  number: 25, created_at: '2026-12-11T20:12:56Z', closed_at: '2026-12-11T20:13:28Z',
  merged_at: null, head: { sha: 'a'.repeat(40) }, body: 'not for storage',
};
const merged = { ...closed, number: 27, merged_at: closed.closed_at };
let file: string;
beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'genui-ledger-'));
  file = join(dir, 'ledger.json');
  return () => rm(dir, { recursive: true, force: true });
});

it('separates merged and unmerged closures without storing prose', async () => {
  const result = await syncLedger(file, async () => [merged, closed]);
  expect(result.added).toBe(2);
  expect(result.events).toMatchObject([
    { number: 25, outcome: 'closed-unmerged', secondsToMerge: null },
    { number: 27, outcome: 'merged', secondsToMerge: 32 },
  ]);
  expect(await readFile(file, 'utf8')).not.toContain(closed.body);
});

it('persists across runs, deduplicates pages and keeps a later reclosure', async () => {
  await syncLedger(file, async () => [closed]);
  const before = await readFile(file, 'utf8');
  expect((await syncLedger(file, async () => [closed, closed])).added).toBe(0);
  expect(await readFile(file, 'utf8')).toBe(before);
  const later = { ...merged, number: 25, closed_at: '2026-12-12T01:00:00Z', merged_at: '2026-12-12T01:00:00Z' };
  expect((await syncLedger(file, async () => [later])).events).toHaveLength(2);
});

it('does not save partial history if a later page is invalid', async () => {
  await syncLedger(file, async () => [closed]);
  const before = await readFile(file, 'utf8');
  const first = Array.from({ length: 100 }, (_, i) => ({ ...merged, number: i + 100 }));
  await expect(syncLedger(file, async (page) => page === 1 ? first : [{ ...closed, closed_at: null }]))
    .rejects.toThrow(/closed_at/);
  expect(await readFile(file, 'utf8')).toBe(before);
});

it('refuses to overwrite a ledger with an unknown version', async () => {
  await writeFile(file, '{"version":99,"events":[]}');
  await expect(syncLedger(file, async () => [])).rejects.toThrow(/version/);
  expect(await readFile(file, 'utf8')).toContain('99');
});