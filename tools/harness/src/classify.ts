type Revision = { number: number; head: string };
type Observation = Revision & {
  possibleStaleCiNote?: boolean;
  checks?: readonly { name: string; app: number | null; state: string }[];
};
type Category = 'ENVIRONMENT' | 'TEST_FLAKINESS' | 'SPECIFICATION_DRIFT' | 'EVALUATION_GAP'
  | 'VALIDATION_EXERCISE' | 'ORCHESTRATION' | 'GOVERNANCE';
export type ReviewNote = Revision & { category: Category; evidence: string };
type Finding = { category: Category | 'UNKNOWN'; source: 'review' | 'signal' | 'none'; evidence: string };

// Findings describe context, not pass/fail verdicts. A merge or closure alone proves no cause.
export function classify(row: Observation, notes: readonly ReviewNote[]): Finding[] {
  const findings: Finding[] = [];
  for (const note of notes) {
    if (note.number === row.number && note.head === row.head) {
      findings.push({ source: 'review', category: note.category, evidence: note.evidence });
    }
  }
  if (row.possibleStaleCiNote) {
    findings.push({ source: 'signal', category: 'ORCHESTRATION',
      evidence: 'Blocked CI note despite passing required head checks; recheck status.' });
  }
  if (row.checks?.some((c) => c.name === 'tamper-guard' && c.app === 15368 && c.state === 'failure')) {
    findings.push({ source: 'signal', category: 'GOVERNANCE',
      evidence: 'Required tamper-guard failed; inspect run before attributing cause.' });
  }
  if (!findings.length) findings.push({ source: 'none', category: 'UNKNOWN', evidence: 'No matching evidence.' });
  return findings;
}