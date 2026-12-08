const DIGIT_WORDS: Readonly<Record<string, string>> = {
  zero: "0",
  oh: "0",
  o: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
};

/**
 * Runs of consecutive digits in what the caller said or typed, e.g.
 * "I-95 exit 42, ZIP nine four one oh seven" → ["95", "42", "94107"].
 * Any other word ends a run, so separate numbers are never glued together.
 */
function digitRuns(text: string): string[] {
  const runs: string[] = [];
  let current = "";
  for (const token of text.toLowerCase().split(/[^a-z0-9]+/)) {
    const digits = /^\d+$/.test(token) ? token : DIGIT_WORDS[token];
    if (digits !== undefined) {
      current += digits;
      continue;
    }
    if (token && current) {
      runs.push(current);
      current = "";
    }
  }
  if (current) runs.push(current);
  return runs;
}

/**
 * True when the caller actually said or typed these digits. Guards dispatch tools against
 * a model that invents a plausible ZIP code (e.g. "90210") the caller never gave.
 */
export function wasGivenByCaller(digits: string, callerText: string): boolean {
  return digitRuns(callerText).some((run) => run.includes(digits));
}
