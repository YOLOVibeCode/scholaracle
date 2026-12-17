/**
 * Does a name a portal shows belong to the child the parent selected?
 *
 * Parents type a shorter or longer name than the portal shows ("Casey" for
 * "Casey Owner", "Owner, Casey M." for "Casey Owner"), so the two are compared word
 * by word: one name matches the other when each of its words starts a word of the
 * other. A name inside another word ("Ann" in "Hannah") is not a match.
 */

function nameWords(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[.,;:()'"`]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function eachWordStartsOne(words: readonly string[], of: readonly string[]): boolean {
  return words.every((w) => of.some((o) => o.startsWith(w)));
}

/** Same person, allowing for a shorter form on either side. Empty names never match. */
export function studentNamesMatch(a: string, b: string): boolean {
  const left = nameWords(a);
  const right = nameWords(b);
  if (left.length === 0 || right.length === 0) return false;
  return eachWordStartsOne(left, right) || eachWordStartsOne(right, left);
}

/** Same words in the same order, ignoring case, spacing and punctuation. */
export function studentNamesEqual(a: string, b: string): boolean {
  const left = nameWords(a);
  const right = nameWords(b);
  return left.length > 0 && left.join(' ') === right.join(' ');
}
