import { normalizeSearchText } from './catalogue-search';

/**
 * The searchable text of a course (`courses.search_text`): what it says,
 * normalised, followed by how it sounds in Latin letters. Students search in
 * "Singlish" (Sinhala written in English letters: "bauthika", "yantra",
 * "saman") and spell it in many ways, so the sound is stored in a loose form
 * that common spellings share, and a search word is loosened the same way.
 */

/** Consonants without their vowel (the inherent "a" is added unless a sign or ් follows). */
// prettier-ignore
const CONSONANTS: Record<string, string> = {
  ක: 'k', ඛ: 'kh', ග: 'g', ඝ: 'gh', ඞ: 'n', ඟ: 'ng',
  ච: 'ch', ඡ: 'ch', ජ: 'j', ඣ: 'jh', ඤ: 'gn', ඥ: 'gn', ඦ: 'nj',
  ට: 't', ඨ: 'th', ඩ: 'd', ඪ: 'dh', ණ: 'n', ඬ: 'nd',
  ත: 'th', ථ: 'th', ද: 'd', ධ: 'dh', න: 'n', ඳ: 'nd',
  ප: 'p', ඵ: 'ph', බ: 'b', භ: 'bh', ම: 'm', ඹ: 'mb',
  ය: 'y', ර: 'r', ල: 'l', ව: 'v', ශ: 'sh', ෂ: 'sh', ස: 's', හ: 'h', ළ: 'l', ෆ: 'f',
};

/** Vowels written on their own (at the start of a syllable). */
// prettier-ignore
const VOWELS: Record<string, string> = {
  අ: 'a', ආ: 'aa', ඇ: 'ae', ඈ: 'aae', ඉ: 'i', ඊ: 'ii', උ: 'u', ඌ: 'uu',
  ඍ: 'ru', ඎ: 'ruu', ඏ: 'lu', ඐ: 'luu', එ: 'e', ඒ: 'ee', ඓ: 'ai', ඔ: 'o', ඕ: 'oo', ඖ: 'au',
};

/** Vowel signs after a consonant. */
// prettier-ignore
const VOWEL_SIGNS: Record<string, string> = {
  'ා': 'aa', 'ැ': 'ae', 'ෑ': 'aae', 'ි': 'i', 'ී': 'ii', 'ු': 'u', 'ූ': 'uu',
  'ෘ': 'ru', 'ෲ': 'ruu', 'ෟ': 'lu', 'ෳ': 'luu',
  'ෙ': 'e', 'ේ': 'ee', 'ෛ': 'ai', 'ො': 'o', 'ෝ': 'oo', 'ෞ': 'au',
};

const HAL = '්';
/** ං (anusvara) and ඃ (visarga). */
const SIGNS: Record<string, string> = { 'ං': 'n', 'ඃ': 'h' };

/**
 * Sinhala in Latin letters, the way it is commonly typed ("භෞතික" →
 * "bhauthika", "සමන්" → "saman"). Other characters are kept.
 */
export function romanizeSinhala(text: string): string {
  const chars = [...normalizeSearchText(text)];
  let out = '';
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i] ?? '';
    const consonant = CONSONANTS[char];
    if (consonant !== undefined) {
      const next = chars[i + 1] ?? '';
      const sign = VOWEL_SIGNS[next];
      if (sign !== undefined) {
        out += consonant + sign;
        i += 1;
      } else if (next === HAL) {
        out += consonant;
        i += 1;
      } else {
        out += `${consonant}a`;
      }
      continue;
    }
    out += VOWELS[char] ?? SIGNS[char] ?? VOWEL_SIGNS[char] ?? (char === HAL ? '' : char);
  }
  return out;
}

/**
 * A loose spelling that the usual Singlish variants share: "bhauthika",
 * "bauthika" and "bhowthika" all become "bautika"; "yaanthra" and
 * "yantra" become "iantra"; "physics" and "fisiks" become "fisiks".
 * Applied to the stored sound and to search words.
 */
export function looseSpelling(latin: string): string {
  return latin
    .toLowerCase()
    .replace(/ow/g, 'au')
    .replace(/w/g, 'v')
    .replace(/y/g, 'i')
    .replace(/ph/g, 'f')
    .replace(/([bcdgjkpst])h/g, '$1')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/z/g, 's')
    .replace(/x/g, 'ks')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/ae/g, 'e')
    .replace(/([a-z])\1+/g, '$1');
}

/** True for a word written in Latin letters (where Singlish and spelling help apply). */
export function isLatinWord(word: string): boolean {
  return /^[a-z]+$/i.test(word);
}

/**
 * The stored search text of a course from its parts (title, descriptions,
 * subject names, tutor, outline titles): the normalised text, then its loose
 * Latin spelling.
 */
export function buildSearchText(parts: (string | null | undefined)[]): string {
  const text = parts
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .map((part) => normalizeSearchText(part).replace(/\s+/g, ' ').trim())
    .join(' | ');
  const sound = looseSpelling(romanizeSinhala(text));
  return `${text} || ${sound}`;
}
