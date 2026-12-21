import { describe, expect, it } from 'vitest';
import { MAX_SEARCH_WORDS, normalizeSearchText, searchWords } from './catalogue-search';

const ZWJ = '‍';

describe('normalizeSearchText', () => {
  it('drops the Sinhala joiners some keyboards add', () => {
    expect(normalizeSearchText(`විද්${ZWJ}යාව`)).toBe(normalizeSearchText('විද්යාව'));
  });

  it('lower-cases English', () => {
    expect(normalizeSearchText('Physics')).toBe('physics');
  });
});

describe('searchWords', () => {
  it('splits mixed Sinhala and English into words', () => {
    expect(searchWords(`Physics යාන්ත්${ZWJ}ර`)).toEqual([['physics'], ['යාන්ත්ර']]);
  });

  it('adds what short subject names stand for', () => {
    expect(searchWords('combined maths')).toEqual([['combined'], ['maths', 'mathematics']]);
  });

  it('drops words that say nothing about the course, but not when nothing else is left', () => {
    expect(searchWords('A/L Physics course 2027')).toEqual([['physics'], ['2027']]);
    expect(searchWords('A/L')).toEqual([['a/l']]);
  });

  it('drops how students address a tutor', () => {
    expect(searchWords('Saman sir')).toEqual([['saman']]);
    expect(searchWords('dilini teacher')).toEqual([['dilini']]);
  });

  it('ignores punctuation around words and repeated words', () => {
    expect(searchWords('"physics", physics!')).toEqual([['physics']]);
  });

  it('keeps at most a few words', () => {
    expect(searchWords('a1 a2 a3 a4 a5 a6 a7 a8 a9 a10')).toHaveLength(MAX_SEARCH_WORDS);
  });

  it('is empty for blank input', () => {
    expect(searchWords('  , ; ')).toEqual([]);
  });
});
