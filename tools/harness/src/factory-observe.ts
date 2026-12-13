import { observe } from './observer.ts';

const repository = 'AYaN-codes-97/genui';
async function read(path: string): Promise<unknown> {
  const res = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
    signal: AbortSignal.timeout(15_000), redirect: 'error',
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status} for ${path}`);
  return res.json();
}

try {
  const rows = await observe(read);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ version: 1, repository, observedAt: new Date().toISOString(), rows }));
  } else {
    console.log(`${repository}: ${rows.length} open PRs targeting main (head checks only)`);
    for (const row of rows) {
      console.log(`#${row.number}${row.draft ? ' draft' : ''} behind=${row.behind} required=${row.required} ` +
        `acceptance=${row.acceptance} reviews=${row.submittedReviews}` +
        (row.possibleStaleCiNote ? ' | recheck blocked CI note' : ''));
    }
    console.log('Review against current main before merging. Use --json for revisions and check details.');
  }
} catch (error) {
  const reason = error instanceof Error && error.message.startsWith('GitHub HTTP')
    ? error.message : 'request failed or unexpected response';
  console.error(`Observer unavailable: ${reason}. Check GitHub availability, API quota and response schema.`);
  process.exitCode = 1;
}