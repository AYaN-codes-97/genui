import { classify } from './classify.ts';
import { loadLedger, repository } from './ledger.ts';
import { observe } from './observer.ts';
import { readGitHub } from './read-github.ts';
import { notes } from './review-notes.ts';

try {
  const history = await loadLedger('.factory/outcomes.json');
  const liveQueried = !process.argv.includes('--history-only');
  const open = liveQueried ? await observe(readGitHub) : [];
  const rows = [
    ...open.map((pr) => ({ ...pr, outcome: 'open' as const, findings: classify(pr, notes) })),
    ...history.map((event) => ({ ...event, findings: classify(event, notes) })),
  ];
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ version: 1, repository, observedAt: new Date().toISOString(),
      historySource: 'local-ledger', liveQueried, rows }));
  } else {
    const live = liveQueried ? `${open.length} live PRs` : 'Live PRs not queried';
    console.log(`${live}; ${history.length} local closures. Refresh history with npm run factory:ledger.`);
    let unknown = 0;
    for (const row of rows) {
      for (const finding of row.findings) {
        if (finding.category === 'UNKNOWN') unknown++;
        else console.log(`#${row.number} ${row.outcome} ${finding.category} [${finding.source}] ${finding.evidence}`);
      }
    }
    console.log(`${unknown} records without evidence. Findings are not failure counts. Use --json for all records.`);
  }
} catch (error) {
  const reason = error instanceof Error && error.message.startsWith('GitHub HTTP') ? error.message : 'check ledger and API';
  console.error(`Classification unavailable: ${reason}. Use --history-only to read the local ledger offline.`);
  process.exitCode = 1;
}