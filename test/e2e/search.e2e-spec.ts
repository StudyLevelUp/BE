import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf } from './support/http';
import { Scenario } from './support/scenario';
import { CourseSearchIndexService } from '../../src/modules/catalogue/course-search-index.service';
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
    // The search text is rebuilt every 30 seconds; do it now.
    await t.app.get(CourseSearchIndexService).rebuild([BigInt(courseId)]);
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
    ['the subject in Singlish', 'bauthika'],
    ['the subject in another Singlish spelling', 'bhowthika'],
    ['a lesson word in Singlish', 'thwaranaya'],
    ['the title in Singlish', 'gathikaya'],
    ['a misspelt subject', 'phisics'],
  ])('finds the course by %s', async (_label, q) => {
    expect(await search(q)).toEqual([courseId]);
  });

  it.each([
    ['another subject', 'chemistry'],
    ['a short name of another subject', 'maths'],
    ['another exam year', '2031'],
    ['another subject in Singlish', 'rasayana'],
    ['an unrelated word', 'zzzz'],
  ])('does not find it by %s', async (_label, q) => {
    expect(await search(q)).toEqual([]);
  });

  it.each([
    ['its exam year', 'examYear=2027', true],
    ['another exam year', 'examYear=2028', false],
    ['its medium', 'medium=SINHALA', true],
    ['another medium', 'medium=ENGLISH', false],
    ['its exam year and medium', 'examYear=2027&medium=SINHALA', true],
    ['its exam year and another medium', 'examYear=2027&medium=TAMIL', false],
  ])('filters by %s', async (_label, filter, found) => {
    const res = await s.http
      .get(`/public/courses?q=${encodeURIComponent(tag)}&${filter}&pageSize=50`)
      .expect(200);
    expect(bodyOf<CoursePage>(res).items.map((item) => item.id)).toEqual(found ? [courseId] : []);
  });

  it.each(['examYear=abc', 'examYear=1999', 'medium=FRENCH'])('refuses %s', async (filter) => {
    await s.http.get(`/public/courses?${filter}`).expect(400);
  });

  it('finds a lesson renamed after the course was indexed, once the stale courses are rebuilt', async () => {
    const lesson = await t.prisma.lesson.findFirstOrThrow({
      where: { subunit: { unit: { courseId: BigInt(courseId) } }, visibility: 'READY' },
      select: { id: true, title: true },
    });
    await t.prisma.lesson.update({
      where: { id: lesson.id },
      data: { title: `${lesson.title} ප්‍රක්ෂේපක` },
    });
    // The trigger marked the course stale; the scheduled rebuild picks it up.
    const stale = await t.prisma.course.findUniqueOrThrow({
      where: { id: BigInt(courseId) },
      select: { searchStaleAt: true },
    });
    expect(stale.searchStaleAt).not.toBeNull();
    await t.app.get(CourseSearchIndexService).rebuildStale();
    expect(await search('prakshepaka')).toEqual([courseId]);
    expect(await search('ප්‍රක්ෂේපක')).toEqual([courseId]);
  });
});
