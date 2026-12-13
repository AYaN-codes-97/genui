import { open, readFile, rename, rm } from 'node:fs/promises';
import { z } from 'zod';

export const repository = 'AYaN-codes-97/genui';
const timestamp = z.iso.datetime();
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const pulls = z.array(z.object({
  number: z.int().positive(), head: z.object({ sha }), created_at: timestamp,
  closed_at: timestamp, merged_at: timestamp.nullable(),
}));
const event = z.strictObject({
  number: z.int().positive(), head: sha, createdAt: timestamp, closedAt: timestamp,
  mergedAt: timestamp.nullable(), outcome: z.enum(['merged', 'closed-unmerged']),
  secondsToMerge: z.number().nonnegative().nullable(),
});
const ledger = z.strictObject({
  version: z.literal(1), repository: z.literal(repository), events: z.array(event),
});
type Outcome = z.infer<typeof event>;

export async function loadLedger(file: string): Promise<Outcome[]> {
  try {
    return ledger.parse(JSON.parse(await readFile(file, 'utf8'))).events;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}

// A reopened PR can close again. Preserve each observed closure, not each API read.
function key(row: Outcome) {
  return `${row.number}:${row.closedAt}:${row.outcome}`;
}

export async function syncLedger(file: string, read: (page: number) => Promise<unknown>) {
  const pending = `${file}.pending`;
  const handle = await open(pending, 'wx');
  let published = false;
  try {
    const previous = await loadLedger(file);
    const seen = new Map(previous.map((row) => [key(row), row]));
    for (let page = 1; ; page++) {
      const batch = pulls.parse(await read(page));
      for (const pr of batch) {
        const row = event.parse({
          number: pr.number, head: pr.head.sha, createdAt: pr.created_at,
          closedAt: pr.closed_at, mergedAt: pr.merged_at,
          outcome: pr.merged_at ? 'merged' : 'closed-unmerged',
          secondsToMerge: pr.merged_at ? (Date.parse(pr.merged_at) - Date.parse(pr.created_at)) / 1000 : null,
        });
        if (!seen.has(key(row))) seen.set(key(row), row);
      }
      if (batch.length < 100) break;
    }
    const events = [...seen.values()].toSorted((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt) || a.number - b.number);
    const added = events.length - previous.length;
    if (added > 0) {
      await handle.writeFile(JSON.stringify({ version: 1, repository, events }, null, 2) + '\n');
      await handle.close();
      await rename(pending, file);
      published = true;
    }
    return { added, events };
  } finally {
    if (!published) {
      await handle.close();
      await rm(pending, { force: true });
    }
  }
}