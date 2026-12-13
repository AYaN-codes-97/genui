import { mkdir } from 'node:fs/promises';
import { repository, syncLedger } from './ledger.ts';

async function read(page: number): Promise<unknown> {
  const url = `https://api.github.com/repos/${repository}/pulls?state=closed&base=main&per_page=100&page=${page}`;
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  return res.json();
}

try {
  await mkdir('.factory', { recursive: true });
  const { added, events } = await syncLedger('.factory/outcomes.json', read);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ version: 1, repository, added, events }));
  } else {
    const merged = events.filter((row) => row.outcome === 'merged').length;
    console.log(`${repository}: ${events.length} observed closures (+${added}); ${merged} merged, ${events.length - merged} closed unmerged.`);
    console.log('Use --json for PR numbers, revisions and time to merge. Merges are not quality scores.');
  }
} catch (error) {
  const reason = error instanceof Error && error.message.startsWith('GitHub HTTP') ? error.message : 'sync failed';
  console.error(`Factory ledger: ${reason}. Check GitHub, ledger version and whether a .pending sync is active.`);
  process.exitCode = 1;
}