import * as fs from 'fs';

export type TheoremStatus = 'valid' | 'falsified' | 'undetermined' | 'pending';

export interface TheoremResult {
  leanLine: number; // 1-indexed line of the `blaster` call in the .lean file
  status: TheoremStatus;
  detail?: string;  // counterexample text for falsified
}

/** Scan the generated .lean file for `theorem <name>` declarations.
 *  Returns a map: theorem name → 1-indexed line number of the declaration. */
export function parseTheoremLines(leanFilePath: string): Map<string, number> {
  const content = fs.readFileSync(leanFilePath, 'utf8');
  const lines = content.split('\n');
  const map = new Map<string, number>();

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^theorem\s+(\w+)\s*:/);
    if (m) {
      map.set(m[1], i + 1); // convert to 1-indexed
    }
  }

  return map;
}

/** Parse lake build stdout for blaster results.
 *
 *  Blaster emits all messages (status + CEX) at the same file:line:col
 *  position, so we first group every lake message by lean line number,
 *  then inspect the group:
 *
 *    info: Module.lean:168:2: ✅ Valid
 *    error: Module.lean:168:2: ❌ Falsified
 *    error: Module.lean:168:2: Counterexample:
 *    error: Module.lean:168:2:  - x: 5
 *    error: Module.lean:168:2:  - y: 10
 *
 *  Returns a map: leanLine → TheoremResult. */
export function parseLakeOutput(
  output: string,
  moduleName: string
): Map<number, TheoremResult> {
  const lineRe = new RegExp(`${escapeRegex(moduleName)}\\.lean:(\\d+):(\\d+):\\s*(.*)`);

  // Group all per-position messages by lean line number
  const byLine = new Map<number, string[]>();
  for (const raw of output.split('\n')) {
    const m = raw.match(lineRe);
    if (!m) { continue; }
    const leanLine = parseInt(m[1], 10);
    const msg = m[3];
    if (!byLine.has(leanLine)) { byLine.set(leanLine, []); }
    byLine.get(leanLine)!.push(msg);
  }

  const results = new Map<number, TheoremResult>();

  for (const [leanLine, messages] of byLine) {
    const combined = messages.join('\n');

    if (combined.includes('✅')) {
      results.set(leanLine, { leanLine, status: 'valid' });

    } else if (combined.includes('❌')) {
      // Collect "Counterexample:" header and " - var: val" lines
      const cex = messages
        .filter(m => m.includes('Counterexample') || m.trimStart().startsWith('-'))
        .join('\n');
      results.set(leanLine, { leanLine, status: 'falsified', detail: cex || undefined });
    }
  }

  return results;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
