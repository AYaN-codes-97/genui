import type { ReviewNote } from './classify.ts';

// Prior static review, not automated diagnoses or human sign-off. Keep revisions immutable.
export const notes: readonly ReviewNote[] = [
  { number: 6, head: '01dc4160ea249ee64911c432fff1171e98055e15', category: 'ENVIRONMENT',
    evidence: 'Remediation: fetch a missing base in shallow agent clones.' },
  { number: 17, head: 'c48d50b3ad0843550b5788270df66c4b52be9fa5', category: 'TEST_FLAKINESS',
    evidence: 'Issue #7 targets startup timing; this patch waits for readiness.' },
  { number: 18, head: '4c909e48ef428b1c930fe858b863d9c1755202ed', category: 'SPECIFICATION_DRIFT',
    evidence: 'Issue #8 requested a prefixed single delta; #27 specifies unprefixed word deltas.' },
  { number: 25, head: 'f416ef311d045ea0620a415e1a3a8c5346ae34ff', category: 'VALIDATION_EXERCISE',
    evidence: 'Deliberate guard validation, not a failed delivery.' },
  { number: 28, head: 'c460739597a7eca817cded467ebbecabb62be0d2', category: 'EVALUATION_GAP',
    evidence: 'Buffered response checks do not establish progressive delivery.' },
];