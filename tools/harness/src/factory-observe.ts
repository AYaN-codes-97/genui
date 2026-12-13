import { observe } from './observer.ts';

import { readGitHub as read } from './read-github.ts';
import { repository } from './ledger.ts';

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