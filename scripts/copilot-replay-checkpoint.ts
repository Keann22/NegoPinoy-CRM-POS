import fs from 'node:fs';
import path from 'node:path';
import type { ReplayCase, ReplayOutcome } from './copilot-replay-grader';

export interface ReplayCheckpoint {
  savedCases: ReplayCase[] | null;
  outcomes: ReplayOutcome[];
  doneIds: Set<string>;
}

/** Loads any saved case snapshot and completed JSONL outcomes for `--resume`. */
export function loadCheckpoint(outBase: string): ReplayCheckpoint {
  const casesPath = `${outBase}.cases.json`;
  const jsonlPath = `${outBase}.jsonl`;
  let savedCases: ReplayCase[] | null = null;
  if (fs.existsSync(casesPath)) {
    try { savedCases = JSON.parse(fs.readFileSync(casesPath, 'utf8')) as ReplayCase[]; } catch { savedCases = null; }
  }
  const byId = new Map<string, ReplayOutcome>();
  if (fs.existsSync(jsonlPath)) {
    for (const line of fs.readFileSync(jsonlPath, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line) as ReplayOutcome;
        if (o?.caseId) byId.set(o.caseId, o);
      } catch { /* ignore truncated trailing line */ }
    }
  }
  return { savedCases, outcomes: [...byId.values()], doneIds: new Set(byId.keys()) };
}

/** Persists the sampled case list so interrupted runs can resume without re-sampling. */
export function saveCasesSnapshot(outBase: string, cases: ReplayCase[]): void {
  fs.mkdirSync(path.dirname(outBase), { recursive: true });
  fs.writeFileSync(`${outBase}.cases.json`, JSON.stringify(cases), 'utf8');
}

/** Appends a single completed replay outcome to the JSONL checkpoint file. */
export function appendOutcome(outBase: string, outcome: ReplayOutcome): void {
  fs.mkdirSync(path.dirname(outBase), { recursive: true });
  fs.appendFileSync(`${outBase}.jsonl`, JSON.stringify(outcome) + '\n', 'utf8');
}
