import { describe, expect, it } from 'vitest';
import { buildSearchText, isLatinWord, looseSpelling, romanizeSinhala } from './search-text';

const ZWJ = '‍';

describe('romanizeSinhala', () => {
  it.each([
    ['භෞතික', 'bhauthika'],
    [`යාන්ත්${ZWJ}ර`, 'yaanthra'],
    [`විද්${ZWJ}යාව`, 'vidyaava'],
    ['සමන් සර්', 'saman sar'],
    ['දිලිනි', 'dilini'],
    ['ගණිතය', 'ganithaya'],
    ['සංයුක්ත', 'sanyuktha'],
    ['අවකලනය', 'avakalanaya'],
  ])('%s → %s', (sinhala, latin) => {
    expect(romanizeSinhala(sinhala)).toBe(latin);
  });

  it('keeps Latin letters and digits', () => {
    expect(romanizeSinhala('Physics 2027')).toBe('physics 2027');
  });
});

describe('looseSpelling', () => {
  it.each([
    ['bhauthika', 'bauthika', 'bhowthika'],
    ['yaanthra', 'yantra', 'yanthra'],
    ['vidyaava', 'vidyawa', 'widyava'],
    ['ganithaya', 'ganitaya', 'ganithaya'],
    ['physics', 'fisiks', 'phisics'],
  ])('%s, %s and %s share one spelling', (a, b, c) => {
    expect(looseSpelling(b)).toBe(looseSpelling(a));
    expect(looseSpelling(c)).toBe(looseSpelling(a));
  });
});

describe('isLatinWord', () => {
  it('is true only for words in Latin letters', () => {
    expect(isLatinWord('bauthika')).toBe(true);
    expect(isLatinWord('භෞතික')).toBe(false);
    expect(isLatinWord('2027')).toBe(false);
  });
});

describe('buildSearchText', () => {
  it('gives the normalised text and its loose Latin sound', () => {
    const { text, sound } = buildSearchText(['භෞතික විද්‍යාව', null, 'Physics', ' ']);
    expect(text).toBe('භෞතික විද්යාව | physics');
    expect(sound).toContain(looseSpelling('bhauthika'));
    expect(sound).toContain(looseSpelling('physics'));
    expect(sound).not.toContain('භ');
  });
});
