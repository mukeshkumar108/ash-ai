/** Whether two to-do titles are the same thing said twice. Pure text comparison; no model. */
const FILLER = new Set(['a', 'an', 'the', 'my', 'some', 'to', 'for', 'at', 'on', 'in', 'of', 'today', 'tonight', 'tomorrow', 'do', 'go']);

export function titleWords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/\b\d{1,2}([:.]\d{2})?\s*(am|pm)\b/g, ' ')
    .replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !FILLER.has(w));
}

/** The same words, in any order. */
export function sameTitle(a: string, b: string): boolean {
  const x = new Set(titleWords(a));
  const y = new Set(titleWords(b));
  return x.size > 0 && x.size === y.size && [...x].every((w) => y.has(w));
}

/** The same, or one says everything the other does with a little more ("evening walk", "proper evening walk"). */
export function likelySame(a: string, b: string): boolean {
  if (sameTitle(a, b)) return true;
  const [short, long] = [titleWords(a), titleWords(b)].sort((p, q) => p.length - q.length);
  return short.length >= 2 && long.length - short.length <= 1 && short.every((w) => long.includes(w));
}
