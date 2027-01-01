import { describe, expect, it } from 'vitest';
import { displayName } from './student-signup.service';

describe('displayName', () => {
  const email = 'kasun.silva99@example.com';

  it('takes the Google name', () => {
    expect(displayName({ name: '  Kasun   Silva ', email })).toBe('Kasun Silva');
    expect(displayName({ name: 'කසුන් සිල්වා', email })).toBe('කසුන් සිල්වා');
  });

  it('falls back to the email when the name is missing or not a name', () => {
    expect(displayName({ name: null, email })).toBe('kasun silva');
    expect(displayName({ name: '<b>x</b>', email })).toBe('kasun silva');
    expect(displayName({ name: '123', email: '12345@example.com' })).toBe('Student');
  });
});
