/**
 * Turns what a student types in the course search box into words to match
 * (S-CAT-03). Students mix Sinhala and English ("Physics යාන්ත්‍ර"), type on
 * keyboards that do or do not insert the invisible Sinhala joiners, and use
 * short subject names ("maths"). Each word must then be found somewhere in
 * the course: title, descriptions, subject, tutor, exam year, medium or
 * outline.
 */

/** Zero-width non-joiner and joiner: some Sinhala keyboards add them (ද්‍ය), others do not (ද්ය). */
export const SINHALA_JOINERS = '‌‍';
const JOINERS = /[‌‍]/g;

/** More words than this adds nothing but query cost. */
export const MAX_SEARCH_WORDS = 8;

/**
 * Words that say nothing about which course is meant. Dropped, unless the
 * search has nothing else in it.
 */
const STOP_WORDS = new Set([
  'a/l',
  'al',
  'a.l',
  'course',
  'courses',
  'class',
  'classes',
  'medium',
  'for',
  'the',
  'and',
  'පාඨමාලාව',
  'පාඨමාලා',
  'පන්තිය',
  'පන්ති',
  'මාධ්යය',
  'මාධ්ය',
  'සඳහා',
  // How students name a tutor besides the name itself.
  'sir',
  'sar',
  'teacher',
  'miss',
  'madam',
  'mr',
  'mrs',
  'ms',
  'සර්',
  'ටීචර්',
  'මිස්',
]);

/** Short or everyday names of subjects, mapped to words their real names contain. */
const ALIASES: Record<string, string[]> = {
  maths: ['mathematics'],
  math: ['mathematics'],
  'c.maths': ['mathematics'],
  cmaths: ['mathematics'],
  chem: ['chemistry'],
  bio: ['biology'],
  phy: ['physics'],
  econ: ['economics'],
  ict: ['information'],
  ගණිත: ['ගණිතය'],
};

/** Text as it is compared: NFC, without Sinhala joiners, lower case. */
export function normalizeSearchText(text: string): string {
  return text.normalize('NFC').replace(JOINERS, '').toLocaleLowerCase('en');
}

/**
 * The words of a search, each with the alternatives that may match it
 * (the word itself first). Empty when there is nothing to search for.
 */
export function searchWords(term: string): string[][] {
  const words = normalizeSearchText(term)
    .split(/[\s,;]+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((word) => word.length > 0);
  const unique = [...new Set(words)];
  const meaningful = unique.filter((word) => !STOP_WORDS.has(word));
  const chosen = (meaningful.length > 0 ? meaningful : unique).slice(0, MAX_SEARCH_WORDS);
  return chosen.map((word) => [word, ...(ALIASES[word] ?? [])]);
}
