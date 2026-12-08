import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';

/**
 * Human names in any script, including Sinhala and Tamil: letters (\p{L}),
 * combining vowel signs (\p{M}), ZWJ/ZWNJ (Sinhala conjuncts such as
 * "ශ්‍රී"), spaces, dots, apostrophes and hyphens.
 */
export const UNICODE_NAME = /^(?:[\p{L}\p{M}]|\u200C|\u200D)(?:[\p{L}\p{M} .'-]|\u200C|\u200D)*$/u;

/** No control characters (allows any printable Unicode, tabs and newlines). */
export const NO_CONTROL_CHARS = /^(?:[^\p{Cc}]|[\t\n\r])*$/u;

/** Trims strings and collapses inner whitespace runs; leaves other values untouched. */
export const TrimText = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/[ \t]+/g, ' ') : value,
  );

/** A person's name: trimmed, 2-max chars, Unicode letters only. */
export const IsPersonName = (max = 120) =>
  applyDecorators(
    TrimText(),
    IsString(),
    Length(2, max),
    Matches(UNICODE_NAME, { message: 'Use letters only (Sinhala, Tamil or English).' }),
  );

/** Free text: trimmed, length-bounded, no control characters. */
export const IsSafeText = (min: number, max: number) =>
  applyDecorators(
    TrimText(),
    IsString(),
    Length(min, max),
    Matches(NO_CONTROL_CHARS, { message: 'Contains characters that are not allowed.' }),
  );

/** {@link IsSafeText} for every item of a string array (use with IsArray). */
export const IsSafeTextEach = (min: number, max: number) =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      Array.isArray(value)
        ? value.map((item: unknown) =>
            typeof item === 'string' ? item.trim().replace(/[ \t]+/g, ' ') : item,
          )
        : value,
    ),
    IsString({ each: true }),
    Length(min, max, { each: true }),
    Matches(NO_CONTROL_CHARS, { each: true, message: 'Contains characters that are not allowed.' }),
  );
