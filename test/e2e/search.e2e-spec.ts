import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf } from './support/http';
import { Scenario } from './support/scenario';
import { createTestApp, type TestApp } from './support/test-app';

interface CoursePage {
  items: { id: string }[];
}

/**
 * Course search (S-CAT-03) as students type it: subject names, Sinhala with
 * or without the invisible joiners, words from different parts of the course.
 * Each search includes the course's unique title word, so only this test's
 * course can match among the rows other tests add.
 */
describe('Course search', () => {
  let t: TestApp;
  let s: Scenario;
  let courseId: string;
  let tag: string;

  beforeAll(async () => {
    t = await createTestApp();
    s = new Scenario(t);
    const admin = await s.admin();
    ({ courseId } = await s.publishedCourse(admin));
    // Title: "ගතිකය E2E <unique>" (Physics, 2027; lesson "බලය සහ ත්වරණය").
    const res = await s.http.get(`/public/courses/${courseId}`).expect(200);
    tag = bodyOf<{ title: string }>(res).title.split(' ').at(-1) ?? '';
  });

  afterAll(async () => {
    await t.close();
  });

  const search = async (q: string): Promise<string[]> => {
    const res = await s.http
      .get(`/public/courses?q=${encodeURIComponent(`${q} ${tag}`)}&pageSize=50`)
      .expect(200);
    return bodyOf<CoursePage>(res).items.map((item) => item.id);
  };

  it.each([
    ['the English subject name', 'physics'],
    ['the Sinhala subject name typed with joiners', 'භෞතික විද්‍යාව'],
    ['the Sinhala subject name typed without joiners', 'භෞතික විද්යාව'],
    ['a short subject name', 'phy'],
    ['Sinhala and English words from different places', 'Physics ත්වරණය'],
    ['a lesson word and the exam year', 'ත්වරණය 2027'],
    ['words that say nothing about the course', 'A/L course physics'],
  ])('finds the course by %s', async (_label, q) => {
    expect(await search(q)).toEqual([courseId]);
  });

  it.each([
    ['another subject', 'chemistry'],
    ['a short name of another subject', 'maths'],
    ['another exam year', '2031'],
  ])('does not find it by %s', async (_label, q) => {
    expect(await search(q)).toEqual([]);
  });
});
