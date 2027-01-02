/**
 * Demo data for local development and pilot demos (`npx prisma db seed`).
 *
 * Creates: 1 back-office admin; 2 approved tutors with verified
 * qualifications and 1 pending tutor; syllabus topics for the 3 subjects
 * (the subjects and districts themselves come from the init migration);
 * 2 published courses with units, subunits, lessons, videos, chapters and
 * past-paper questions; 1 draft course; 1 "coming soon" course; a required
 * quiz with 10 MCQs (plus a smaller one on the second course, which also
 * needs one to be publishable, and a practice quiz); 3 students with
 * enrolments, progress, quiz attempts and reviews; course prices, a
 * WELCOME10 promo code and the paid orders behind the enrolments;
 * motivational quotes.
 *
 * Seeded videos are database rows only. Run scripts/dev/demo-videos.sh to put
 * test-pattern HLS in storage for them, or upload a real video through the
 * tutor flow.
 *
 * Formulas are plain Unicode text (m s⁻², ½at²): the pilot has no LaTeX.
 *
 * With SEED_BASICS_ONLY=true it creates only what a new live database needs:
 * the admin, the syllabus topics and the quotes. No demo accounts or courses.
 *
 * The seed is for an empty database and refuses to run twice. Start over
 * with `npx prisma migrate reset` (which re-runs it).
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { Prisma, PrismaClient } from '../src/generated/prisma/client';
import {
  AccountStatus,
  CompletionMethod,
  ContentPlacement,
  CourseStatus,
  DiscountType,
  LessonVisibility,
  OrderStatus,
  PaymentProvider,
  PaymentStatus,
  PpqDisplayMode,
  PromoScope,
  QualificationType,
  QuizStatus,
  ReportCategory,
  ReviewDecision,
  SocialPlatform,
  TutorApprovalStatus,
  UserRole,
  VerificationStatus,
  VideoQuality,
  VideoStatus,
} from '../src/generated/prisma/enums';

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const MARKER_SLUG = 'physics-mechanics-2027';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@example.com';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin#Colombo2026';
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD ?? 'Demo#Kandy2026';

/** Only the admin, syllabus topics and quotes: the start of a live database. */
const BASICS_ONLY = process.env.SEED_BASICS_ONLY === 'true';

/** Same argon2id parameters as PasswordService. */
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

const DAY_MS = 86_400_000;
const now = new Date();
const daysAgo = (days: number): Date => new Date(now.getTime() - days * DAY_MS);

/** A paid order (bank transfer) for one course, linked to an existing enrolment. */
async function createPaidOrder(
  tx: Prisma.TransactionClient,
  studentId: bigint,
  enrolmentId: bigint,
  courseId: bigint,
  listPrice: number,
  paidAt: Date,
  promo?: { promoCodeId: bigint; percent: number },
): Promise<void> {
  const promoDiscount = promo ? Math.round(listPrice * promo.percent) / 100 : 0;
  const order = await tx.order.create({
    data: {
      studentId,
      promoCodeId: promo?.promoCodeId ?? null,
      status: OrderStatus.PAID,
      createdAt: paidAt,
      expiresAt: new Date(paidAt.getTime() + 30 * 60_000),
      paidAt,
      closedAt: paidAt,
      items: { create: { courseId, listPrice, promoDiscount } },
      payments: {
        create: {
          provider: PaymentProvider.BANK_TRANSFER,
          providerReference: `SEED-${studentId}-${courseId}`,
          amount: listPrice - promoDiscount,
          status: PaymentStatus.SUCCEEDED,
          createdAt: paidAt,
          completedAt: paidAt,
        },
      },
    },
    select: { id: true },
  });
  if (promo) {
    await tx.promoCodeRedemption.create({
      data: { orderId: order.id, promoCodeId: promo.promoCodeId, studentId, redeemedAt: paidAt },
    });
  }
  await tx.enrolment.update({ where: { id: enrolmentId }, data: { orderId: order.id } });
}

// ---------------------------------------------------------------------------
// Content definitions
// ---------------------------------------------------------------------------

interface SyllabusSeed {
  subjectCode: string;
  units: {
    number: number;
    titleSi: string;
    titleEn: string;
    subunits: [string, string, string][];
  }[];
}

/** Abridged A/L syllabus topics (code, Sinhala, English). */
const SYLLABUS: SyllabusSeed[] = [
  {
    subjectCode: 'PHYSICS',
    units: [
      {
        number: 1,
        titleSi: 'මිනුම්',
        titleEn: 'Measurement',
        subunits: [
          ['1.1', 'භෞතික රාශි සහ ඒකක', 'Physical quantities and units'],
          ['1.2', 'මාන', 'Dimensions'],
        ],
      },
      {
        number: 2,
        titleSi: 'යාන්ත්‍ර විද්‍යාව',
        titleEn: 'Mechanics',
        subunits: [
          ['2.1', 'චාලක විද්‍යාව', 'Kinematics'],
          ['2.2', 'නිව්ටන්ගේ චලිත නියම', "Newton's laws of motion"],
          ['2.3', 'ගම්‍යතාව', 'Momentum'],
          ['2.4', 'කාර්යය, ශක්තිය සහ ක්ෂමතාව', 'Work, energy and power'],
        ],
      },
      {
        number: 3,
        titleSi: 'දෝලන සහ තරංග',
        titleEn: 'Oscillations and waves',
        subunits: [
          ['3.1', 'සරල අනුවර්තී චලිතය', 'Simple harmonic motion'],
          ['3.2', 'තරංග ගුණ', 'Properties of waves'],
        ],
      },
    ],
  },
  {
    subjectCode: 'COMBINED_MATHS',
    units: [
      {
        number: 1,
        titleSi: 'ශ්‍රිත සහ සීමා',
        titleEn: 'Functions and limits',
        subunits: [
          ['1.1', 'ශ්‍රිත', 'Functions'],
          ['1.2', 'සීමා', 'Limits'],
        ],
      },
      {
        number: 2,
        titleSi: 'අවකලනය',
        titleEn: 'Differentiation',
        subunits: [
          ['2.1', 'මූලධර්ම වලින් අවකලනය', 'Differentiation from first principles'],
          ['2.2', 'අවකලනයේ යෙදීම්', 'Applications of differentiation'],
        ],
      },
    ],
  },
  {
    subjectCode: 'CHEMISTRY',
    units: [
      {
        number: 1,
        titleSi: 'පරමාණුක ව්‍යුහය',
        titleEn: 'Atomic structure',
        subunits: [
          ['1.1', 'පරමාණුක ආකෘති', 'Atomic models'],
          ['1.2', 'ඉලෙක්ට්‍රෝන වින්‍යාසය', 'Electron configuration'],
        ],
      },
    ],
  },
];

interface LessonSeed {
  title: string;
  description: string;
  durationSeconds: number;
  isFreePreview?: boolean;
  chapters?: { startSeconds: number; title: string; syllabusCode?: string }[];
  /** Past-paper questions; `chapter` is an index into `chapters`. */
  ppqs?: { year: number; number: number; text: string; syllabusCode?: string; chapter?: number }[];
}

interface CourseSeed {
  slug: string;
  subjectCode: string;
  title: string;
  shortDescription: string;
  fullDescription: string;
  targetExamYear: number;
  outcomes: string[];
  units: {
    title: string;
    syllabusUnit: number;
    subunits: { title: string; syllabusCode: string; lessons: LessonSeed[] }[];
  }[];
}

const PHYSICS_COURSE: CourseSeed = {
  slug: MARKER_SLUG,
  subjectCode: 'PHYSICS',
  title: 'යාන්ත්‍ර විද්‍යාව - 2027 A/L භෞතික විද්‍යාව',
  shortDescription: 'චාලක විද්‍යාවේ සිට ගම්‍යතාව දක්වා, පසුගිය විභාග ප්‍රශ්න සමඟ පියවරෙන් පියවර.',
  fullDescription:
    'මෙම පාඨමාලාව 2027 උසස් පෙළ භෞතික විද්‍යාව සඳහා යාන්ත්‍ර විද්‍යා ඒකකය සම්පූර්ණයෙන් ආවරණය කරයි. සෑම පාඩමකම පසුගිය විභාග ප්‍රශ්න විසඳා ඇත.',
  targetExamYear: 2027,
  outcomes: [
    'චලිත සමීකරණ නිවැරදිව යෙදීම',
    'නිව්ටන්ගේ නියම භාවිතයෙන් බල විශ්ලේෂණය',
    'ගම්‍යතා සංස්ථිතිය භාවිතයෙන් ගැටුම් ගැටලු විසඳීම',
  ],
  units: [
    {
      title: 'චාලක විද්‍යාව',
      syllabusUnit: 2,
      subunits: [
        {
          title: 'සරල රේඛීය චලිතය',
          syllabusCode: '2.1',
          lessons: [
            {
              title: 'Lesson 1: විස්ථාපනය, ප්‍රවේගය සහ ත්වරණය',
              description: 'මූලික අර්ථ දැක්වීම් සහ ප්‍රස්තාර.',
              durationSeconds: 1260,
              isFreePreview: true,
              chapters: [
                { startSeconds: 0, title: 'හැඳින්වීම' },
                { startSeconds: 240, title: 'ප්‍රවේග-කාල ප්‍රස්තාර', syllabusCode: '2.1' },
                { startSeconds: 780, title: '2019 ප්‍රශ්නය 3', syllabusCode: '2.1' },
              ],
              ppqs: [
                {
                  year: 2019,
                  number: 3,
                  text: 'නිශ්චලතාවයෙන් ආරම්භ වන වස්තුවක් 2 m s⁻² ත්වරණයෙන් 5 s චලනය වේ. ගමන් කළ දුර කොපමණද?',
                  syllabusCode: '2.1',
                  chapter: 2,
                },
              ],
            },
            {
              title: 'Lesson 2: චලිත සමීකරණ',
              description: 'v = u + at, s = ut + ½at², v² = u² + 2as.',
              durationSeconds: 1500,
              chapters: [
                { startSeconds: 0, title: 'සමීකරණ ව්‍යුත්පන්නය' },
                { startSeconds: 900, title: '2021 ප්‍රශ්නය 5', syllabusCode: '2.1' },
              ],
              ppqs: [
                {
                  year: 2021,
                  number: 5,
                  text: 'සිරස්ව ඉහළට විසි කරන ලද බෝලයක් 3 s කින් නැවත අතට පැමිණේ. ආරම්භක ප්‍රවේගය සොයන්න. (g = 10 m s⁻²)',
                  syllabusCode: '2.1',
                  chapter: 1,
                },
                { year: 2018, number: 2, text: 'ත්වරණයේ SI ඒකකය කුමක්ද?', syllabusCode: '2.1' },
              ],
            },
          ],
        },
      ],
    },
    {
      title: 'ගතික විද්‍යාව',
      syllabusUnit: 2,
      subunits: [
        {
          title: 'නිව්ටන්ගේ නියම',
          syllabusCode: '2.2',
          lessons: [
            {
              title: 'Lesson 3: බලය සහ ත්වරණය',
              description: 'F = ma සහ නිදහස් වස්තු රූප සටහන්.',
              durationSeconds: 1680,
              chapters: [
                { startSeconds: 0, title: 'නිදහස් වස්තු රූප සටහන්', syllabusCode: '2.2' },
                { startSeconds: 1020, title: '2020 ප්‍රශ්නය 7', syllabusCode: '2.2' },
              ],
              ppqs: [
                {
                  year: 2020,
                  number: 7,
                  text: '4 kg ස්කන්ධයක් මත 20 N බලයක් ක්‍රියා කරයි. ත්වරණය සොයන්න.',
                  syllabusCode: '2.2',
                  chapter: 1,
                },
              ],
            },
          ],
        },
        {
          title: 'ගම්‍යතාව',
          syllabusCode: '2.3',
          lessons: [
            {
              title: 'Lesson 4: ගම්‍යතා සංස්ථිතිය',
              description: 'ගැටුම් සහ ආවේගය.',
              durationSeconds: 1440,
              chapters: [{ startSeconds: 0, title: 'ආවේගය', syllabusCode: '2.3' }],
            },
          ],
        },
      ],
    },
  ],
};

const MATHS_COURSE: CourseSeed = {
  slug: 'combined-maths-calculus-2027',
  subjectCode: 'COMBINED_MATHS',
  title: 'අවකලනය - 2027 A/L සංයුක්ත ගණිතය',
  shortDescription: 'සීමා සිට අවකලනයේ යෙදීම් දක්වා.',
  fullDescription: 'සංයුක්ත ගණිතයේ අවකලන කොටස, විසඳූ පසුගිය ප්‍රශ්න සමඟ.',
  targetExamYear: 2027,
  outcomes: ['සීමා ගණනය කිරීම', 'මූලධර්ම වලින් අවකලනය', 'උපරිම හා අවම ගැටලු විසඳීම'],
  units: [
    {
      title: 'සීමා',
      syllabusUnit: 1,
      subunits: [
        {
          title: 'සීමාවල මූලික කරුණු',
          syllabusCode: '1.2',
          lessons: [
            {
              title: 'Lesson 1: සීමාවක අර්ථය',
              description: 'lim(x→a) f(x) යනු කුමක්ද?',
              durationSeconds: 1320,
              isFreePreview: true,
              chapters: [
                { startSeconds: 0, title: 'හැඳින්වීම' },
                { startSeconds: 600, title: '2022 ප්‍රශ්නය 1', syllabusCode: '1.2' },
              ],
              ppqs: [
                {
                  year: 2022,
                  number: 1,
                  text: 'lim(x→0) (sin 3x)/x සොයන්න.',
                  syllabusCode: '1.2',
                  chapter: 1,
                },
              ],
            },
          ],
        },
      ],
    },
    {
      title: 'අවකලනය',
      syllabusUnit: 2,
      subunits: [
        {
          title: 'අවකලනයේ යෙදීම්',
          syllabusCode: '2.2',
          lessons: [
            {
              title: 'Lesson 2: උපරිම සහ අවම',
              description: 'ස්ථාවර ලක්ෂ්‍ය සහ ඒවායේ ස්වභාවය.',
              durationSeconds: 1800,
              chapters: [
                { startSeconds: 0, title: 'ස්ථාවර ලක්ෂ්‍ය', syllabusCode: '2.2' },
                { startSeconds: 1200, title: '2023 ප්‍රශ්නය 12', syllabusCode: '2.2' },
              ],
              ppqs: [
                {
                  year: 2023,
                  number: 12,
                  text: 'y = x³ - 3x හි ස්ථාවර ලක්ෂ්‍ය සොයා ඒවායේ ස්වභාවය නිර්ණය කරන්න.',
                  syllabusCode: '2.2',
                  chapter: 1,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

interface McqSeed {
  text: string;
  options: string[];
  /** 0-based index of the correct option. */
  correct: number;
  explanation?: string;
}

/** The required quiz of the physics course: 10 MCQs, formulas in LaTeX. */
const PHYSICS_QUIZ: McqSeed[] = [
  {
    text: 'ප්‍රවේගයේ SI ඒකකය කුමක්ද?',
    options: ['m s⁻¹', 'm s⁻²', 'N', 'J'],
    correct: 0,
  },
  {
    text: 'v = u + at හි a යනු කුමක්ද?',
    options: ['විස්ථාපනය', 'ත්වරණය', 'කාලය', 'ස්කන්ධය'],
    correct: 1,
  },
  {
    text: 'නිශ්චලතාවයෙන් 2 m s⁻² කින් ත්වරණය වන වස්තුවක 3 s පසු ප්‍රවේගය?',
    options: ['3 m s⁻¹', '5 m s⁻¹', '6 m s⁻¹', '9 m s⁻¹'],
    correct: 2,
    explanation: 'v = 0 + 2 × 3 = 6',
  },
  {
    text: 'ප්‍රවේග-කාල ප්‍රස්තාරයක අනුක්‍රමණයෙන් ලැබෙන්නේ?',
    options: ['විස්ථාපනය', 'වේගය', 'ත්වරණය', 'බලය'],
    correct: 2,
  },
  {
    text: 'ප්‍රවේග-කාල ප්‍රස්තාරයක් යටතේ වර්ගඵලය කුමක්ද?',
    options: ['විස්ථාපනය', 'ත්වරණය', 'ගම්‍යතාව', 'ශක්තිය'],
    correct: 0,
  },
  {
    text: 'නිව්ටන්ගේ දෙවන නියමය:',
    options: ['F = mv', 'F = ma', 'F = m/a', 'F = mgh'],
    correct: 1,
  },
  {
    text: '5 kg ස්කන්ධයක් මත 10 N බලයක් ක්‍රියා කරයි. ත්වරණය?',
    options: ['0.5 m s⁻²', '2 m s⁻²', '5 m s⁻²', '50 m s⁻²'],
    correct: 1,
  },
  {
    text: 'ගම්‍යතාවයේ ඒකකය:',
    options: ['kg m s⁻¹', 'kg m s⁻²', 'N m', 'J s⁻¹'],
    correct: 0,
  },
  {
    text: 'පරිපූර්ණ ප්‍රත්‍යස්ථ ගැටුමකදී සංස්ථිතික වන්නේ?',
    options: ['ගම්‍යතාව පමණි', 'චාලක ශක්තිය පමණි', 'ගම්‍යතාව සහ චාලක ශක්තිය', 'කිසිවක් නැත'],
    correct: 2,
  },
  {
    text: 'ආවේගය සමාන වන්නේ:',
    options: ['බලය × දුර', 'ගම්‍යතා වෙනස', 'ස්කන්ධය × ත්වරණය', 'ශක්තිය / කාලය'],
    correct: 1,
  },
];

const MATHS_QUIZ: McqSeed[] = [
  { text: 'd/dx (x²) = ?', options: ['x', '2x', 'x²', '2'], correct: 1 },
  {
    text: 'lim(x→0) (sin x)/x = ?',
    options: ['0', '1', '∞', 'නොපවතී'],
    correct: 1,
  },
  {
    text: 'd/dx (sin x) = ?',
    options: ['cos x', '-cos x', 'sin x', '-sin x'],
    correct: 0,
  },
  {
    text: "f'(a) = 0 සහ f''(a) > 0 නම් a හිදී?",
    options: ['උපරිමයක්', 'අවමයක්', 'නතිවර්තන ලක්ෂ්‍යයක්', 'කිව නොහැක'],
    correct: 1,
  },
  {
    text: 'd/dx (e²ˣ) = ?',
    options: ['e²ˣ', '2e²ˣ', '2xe²ˣ', 'eˣ'],
    correct: 1,
  },
];

const QUOTES: [string, string | null][] = [
  ['අද කරන උත්සාහය හෙට ලැබෙන ජයග්‍රහණයයි.', null],
  ['එක් පාඩමක් එක් වරකට. ඔබට එය කළ හැකිය!', null],
  ['අසාර්ථකත්වය යනු නැවත, වඩා බුද්ධිමත්ව ආරම්භ කිරීමට අවස්ථාවකි.', 'Henry Ford'],
  [
    'Education is the most powerful weapon which you can use to change the world.',
    'Nelson Mandela',
  ],
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

let videoCounter = 0;

/** A READY video row (metadata only, see the file comment). */
async function createVideo(tx: Tx, uploaderId: bigint, durationSeconds: number): Promise<bigint> {
  videoCounter += 1;
  const prefix = `seed/videos/${videoCounter}`;
  const video = await tx.video.create({
    data: {
      uploadedById: uploaderId,
      status: VideoStatus.READY,
      durationSeconds,
      hlsManifestKey: `${prefix}/master.m3u8`,
      renditions: {
        create: [
          {
            quality: VideoQuality.Q360P,
            bitrateKbps: 800,
            playlistKey: `${prefix}/360p/index.m3u8`,
          },
          {
            quality: VideoQuality.Q720P,
            bitrateKbps: 2500,
            playlistKey: `${prefix}/720p/index.m3u8`,
          },
        ],
      },
    },
    select: { id: true },
  });
  return video.id;
}

async function createTutor(
  tx: Tx,
  passwordHash: string,
  data: {
    email: string;
    fullName: string;
    displayName: string;
    bio: string;
    years: number;
    subjectIds: number[];
    approved: boolean;
    qualifications: {
      type: QualificationType;
      title: string;
      institution: string;
      field: string;
      start: number;
      end: number | null;
      verified: boolean;
    }[];
    achievements?: { title: string; year: number }[];
    youtube?: string;
  },
): Promise<bigint> {
  const user = await tx.user.create({
    data: {
      role: UserRole.TUTOR,
      email: data.email,
      passwordHash,
      accountStatus: AccountStatus.ACTIVE,
      emailVerifiedAt: daysAgo(120),
    },
    select: { id: true },
  });
  await tx.tutorProfile.create({
    data: {
      id: user.id,
      fullName: data.fullName,
      displayName: data.displayName,
      bio: data.bio,
      teachingExperienceYears: data.years,
      contactEmail: data.email,
      approvalStatus: data.approved ? TutorApprovalStatus.APPROVED : TutorApprovalStatus.PENDING,
      approvedAt: data.approved ? daysAgo(100) : null,
      subjects: { create: data.subjectIds.map((subjectId) => ({ subjectId })) },
      socialLinks: data.youtube
        ? { create: [{ platform: SocialPlatform.YOUTUBE, url: data.youtube }] }
        : undefined,
      qualifications: {
        create: data.qualifications.map((q, index) => ({
          qualificationType: q.type,
          title: q.title,
          institution: q.institution,
          fieldOfStudy: q.field,
          startYear: q.start,
          endYear: q.end,
          isCurrentlyStudying: q.end === null,
          sortOrder: index + 1,
          verificationStatus: q.verified
            ? VerificationStatus.VERIFIED
            : VerificationStatus.UNVERIFIED,
          verifiedAt: q.verified ? daysAgo(95) : null,
        })),
      },
      achievements: data.achievements
        ? {
            create: data.achievements.map((a, index) => ({
              title: a.title,
              achievedYear: a.year,
              sortOrder: index + 1,
            })),
          }
        : undefined,
    },
  });
  return user.id;
}

async function createStudent(
  tx: Tx,
  passwordHash: string,
  data: { phone: string; fullName: string; districtNameEn: string; school: string; alYear: number },
): Promise<bigint> {
  const district = await tx.district.findUniqueOrThrow({
    where: { nameEn: data.districtNameEn },
    select: { id: true },
  });
  const school = await tx.school.upsert({
    where: { name_districtId: { name: data.school, districtId: district.id } },
    create: { name: data.school, districtId: district.id },
    update: {},
    select: { id: true },
  });
  const user = await tx.user.create({
    data: {
      role: UserRole.STUDENT,
      phone: data.phone,
      passwordHash,
      accountStatus: AccountStatus.ACTIVE,
      phoneVerifiedAt: daysAgo(60),
    },
    select: { id: true },
  });
  await tx.studentProfile.create({
    data: {
      id: user.id,
      fullName: data.fullName,
      schoolId: school.id,
      districtId: district.id,
      alYear: data.alYear,
    },
  });
  return user.id;
}

interface BuiltCourse {
  id: bigint;
  lessonIds: bigint[];
}

/** A published course with its whole structure. */
async function createPublishedCourse(
  tx: Tx,
  tutorId: bigint,
  seed: CourseSeed,
  syllabus: Map<string, { unitIds: Map<number, number>; subunitIds: Map<string, number> }>,
  adminEmail: string,
  publishedDaysAgo: number,
): Promise<BuiltCourse> {
  const subject = await tx.subject.findUniqueOrThrow({
    where: { code: seed.subjectCode },
    select: { id: true },
  });
  const tags = syllabus.get(seed.subjectCode);
  if (!tags) throw new Error(`No syllabus for ${seed.subjectCode}`);
  const publishedAt = daysAgo(publishedDaysAgo);

  const previewVideoId = await createVideo(tx, tutorId, 150);
  const course = await tx.course.create({
    data: {
      tutorId,
      subjectId: subject.id,
      title: seed.title,
      slug: seed.slug,
      shortDescription: seed.shortDescription,
      fullDescription: seed.fullDescription,
      targetExamYear: seed.targetExamYear,
      previewVideoId,
      ppqDisplayMode: PpqDisplayMode.BOTH,
      status: CourseStatus.PUBLISHED,
      publishedAt,
      createdAt: daysAgo(publishedDaysAgo + 14),
      ratingStats: { create: {} },
      learningOutcomes: {
        create: seed.outcomes.map((outcomeText, index) => ({ outcomeText, position: index + 1 })),
      },
      submissions: {
        create: [
          {
            submittedAt: daysAgo(publishedDaysAgo + 2),
            decision: ReviewDecision.APPROVED,
            reviewerComment: 'හොඳින් සකස් කර ඇත. ප්‍රකාශයට පත් කෙරේ.',
            reviewedBy: adminEmail,
            decidedAt: publishedAt,
          },
        ],
      },
    },
    select: { id: true },
  });

  const lessonIds: bigint[] = [];
  for (const [unitIndex, unit] of seed.units.entries()) {
    const createdUnit = await tx.courseUnit.create({
      data: {
        courseId: course.id,
        title: unit.title,
        position: unitIndex + 1,
        syllabusUnitId: tags.unitIds.get(unit.syllabusUnit) ?? null,
      },
      select: { id: true },
    });
    for (const [subunitIndex, subunit] of unit.subunits.entries()) {
      const createdSubunit = await tx.courseSubunit.create({
        data: {
          unitId: createdUnit.id,
          title: subunit.title,
          position: subunitIndex + 1,
          syllabusSubunitId: tags.subunitIds.get(subunit.syllabusCode) ?? null,
        },
        select: { id: true },
      });
      for (const [lessonIndex, lesson] of subunit.lessons.entries()) {
        const videoId = await createVideo(tx, tutorId, lesson.durationSeconds);
        const created = await tx.lesson.create({
          data: {
            subunitId: createdSubunit.id,
            title: lesson.title,
            description: lesson.description,
            position: lessonIndex + 1,
            visibility: LessonVisibility.READY,
            isFreePreview: lesson.isFreePreview ?? false,
            videoId,
          },
          select: { id: true },
        });
        lessonIds.push(created.id);

        const chapterIds: bigint[] = [];
        for (const chapter of lesson.chapters ?? []) {
          const row = await tx.videoChapter.create({
            data: {
              videoId,
              startSeconds: chapter.startSeconds,
              title: chapter.title,
              syllabusSubunitId: chapter.syllabusCode
                ? (tags.subunitIds.get(chapter.syllabusCode) ?? null)
                : null,
            },
            select: { id: true },
          });
          chapterIds.push(row.id);
        }
        for (const [ppqIndex, ppq] of (lesson.ppqs ?? []).entries()) {
          await tx.pastPaperQuestion.create({
            data: {
              lessonId: created.id,
              paperYear: ppq.year,
              questionNumber: ppq.number,
              questionText: ppq.text,
              syllabusSubunitId: ppq.syllabusCode
                ? (tags.subunitIds.get(ppq.syllabusCode) ?? null)
                : null,
              chapterId: ppq.chapter !== undefined ? (chapterIds[ppq.chapter] ?? null) : null,
              position: ppqIndex + 1,
            },
          });
        }
      }
    }
  }
  return { id: course.id, lessonIds };
}

interface BuiltQuiz {
  id: bigint;
  /** Per question: [correct option id, one wrong option id]. */
  answers: [bigint, bigint][];
  questionIds: bigint[];
}

async function createQuiz(
  tx: Tx,
  parent: { courseId: bigint } | { lessonId: bigint },
  data: {
    title: string;
    instructions: string;
    isRequired: boolean;
    questions: McqSeed[];
    reviewLessonId?: bigint;
  },
): Promise<BuiltQuiz> {
  const quiz = await tx.quiz.create({
    data: {
      ...parent,
      title: data.title,
      instructions: data.instructions,
      passMarkPercent: new Prisma.Decimal(80),
      isRequired: data.isRequired,
      status: QuizStatus.PUBLISHED,
    },
    select: { id: true },
  });
  const answers: [bigint, bigint][] = [];
  const questionIds: bigint[] = [];
  for (const [index, mcq] of data.questions.entries()) {
    const question = await tx.quizQuestion.create({
      data: {
        quizId: quiz.id,
        position: index + 1,
        questionText: mcq.text,
        explanation: mcq.explanation ?? null,
        reviewLessonId: data.reviewLessonId ?? null,
        options: {
          create: mcq.options.map((optionText, optionIndex) => ({
            optionText,
            position: optionIndex + 1,
            isCorrect: optionIndex === mcq.correct,
          })),
        },
      },
      select: {
        id: true,
        options: { orderBy: { position: 'asc' }, select: { id: true, isCorrect: true } },
      },
    });
    const correct = question.options.find((o) => o.isCorrect);
    const wrong = question.options.find((o) => !o.isCorrect);
    if (!correct || !wrong) throw new Error('MCQ needs a correct and a wrong option');
    answers.push([correct.id, wrong.id]);
    questionIds.push(question.id);
  }
  return { id: quiz.id, answers, questionIds };
}

/** A submitted attempt where the first `correctCount` questions are right. */
async function createAttempt(
  tx: Tx,
  enrolmentId: bigint,
  quiz: BuiltQuiz,
  attemptNumber: number,
  correctCount: number,
  submittedDaysAgo: number,
): Promise<void> {
  const questionCount = quiz.questionIds.length;
  const scorePercent = Math.round((correctCount / questionCount) * 10_000) / 100;
  const submittedAt = daysAgo(submittedDaysAgo);
  const startedAt = new Date(submittedAt.getTime() - 15 * 60_000);
  const attempt = await tx.quizAttempt.create({
    data: {
      enrolmentId,
      quizId: quiz.id,
      attemptNumber,
      shuffleSeed: 1000 + attemptNumber,
      startedAt,
      submittedAt,
      passMarkPercent: new Prisma.Decimal(80),
      questionCount,
      correctCount,
      scorePercent: new Prisma.Decimal(scorePercent),
      passed: scorePercent >= 80,
    },
    select: { id: true },
  });
  await tx.quizAttemptAnswer.createMany({
    data: quiz.questionIds.map((questionId, index) => {
      const [correct, wrong] = quiz.answers[index] ?? [];
      const isCorrect = index < correctCount;
      return {
        attemptId: attempt.id,
        quizId: quiz.id,
        questionId,
        displayPosition: index + 1,
        selectedOptionId: (isCorrect ? correct : wrong) ?? null,
        answeredAt: startedAt,
        isCorrect,
      };
    }),
  });
}

async function completeLessons(
  tx: Tx,
  enrolmentId: bigint,
  lessonIds: bigint[],
  startDaysAgo: number,
): Promise<void> {
  for (const [index, lessonId] of lessonIds.entries()) {
    const lesson = await tx.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: { video: { select: { durationSeconds: true } } },
    });
    const duration = lesson.video?.durationSeconds ?? 600;
    const at = daysAgo(startDaysAgo - index);
    await tx.lessonProgress.create({
      data: {
        enrolmentId,
        lessonId,
        resumePositionSeconds: 0,
        furthestPositionSeconds: duration,
        completedAt: at,
        completionMethod: CompletionMethod.AUTO_WATCH,
        firstOpenedAt: at,
        lastOpenedAt: at,
      },
    });
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  if (BASICS_ONLY) {
    // A live admin must never get the password written in this file.
    if (!process.env.SEED_ADMIN_EMAIL || (process.env.SEED_ADMIN_PASSWORD ?? '').length < 12) {
      throw new Error(
        'SEED_BASICS_ONLY needs SEED_ADMIN_EMAIL and a SEED_ADMIN_PASSWORD of 12 or more characters.',
      );
    }
    if (ADMIN_PASSWORD === 'Admin#Colombo2026') {
      throw new Error('SEED_BASICS_ONLY: choose another SEED_ADMIN_PASSWORD; this one is public.');
    }
  } else if (
    process.env.NODE_ENV === 'production' &&
    process.env.SEED_ALLOW_PRODUCTION !== 'true'
  ) {
    throw new Error(
      'Refusing to seed demo data with NODE_ENV=production (set SEED_ALLOW_PRODUCTION=true to override).',
    );
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    if (await prisma.course.findUnique({ where: { slug: MARKER_SLUG }, select: { id: true } })) {
      console.log(
        'Demo data already present; nothing to do. Use `npx prisma migrate reset` to start over.',
      );
      return;
    }
    if (BASICS_ONLY && (await prisma.user.count()) > 0) {
      throw new Error('SEED_BASICS_ONLY is for an empty database; this one already has accounts.');
    }
    const [adminHash, demoHash] = await Promise.all([
      argon2.hash(ADMIN_PASSWORD, ARGON2_OPTIONS),
      argon2.hash(DEMO_PASSWORD, ARGON2_OPTIONS),
    ]);

    await prisma.$transaction(
      async (tx) => {
        // --- Admin --------------------------------------------------------------
        await tx.user.create({
          data: {
            role: UserRole.ADMIN,
            email: ADMIN_EMAIL,
            passwordHash: adminHash,
            accountStatus: AccountStatus.ACTIVE,
            emailVerifiedAt: now,
          },
        });

        // --- Syllabus -------------------------------------------------------------
        const syllabus = new Map<
          string,
          { unitIds: Map<number, number>; subunitIds: Map<string, number> }
        >();
        const subjectIds = new Map<string, number>();
        for (const entry of SYLLABUS) {
          const subject = await tx.subject.findUniqueOrThrow({
            where: { code: entry.subjectCode },
            select: { id: true },
          });
          subjectIds.set(entry.subjectCode, subject.id);
          const unitIds = new Map<number, number>();
          const subunitIds = new Map<string, number>();
          for (const unit of entry.units) {
            const created = await tx.syllabusUnit.upsert({
              where: { subjectId_unitNumber: { subjectId: subject.id, unitNumber: unit.number } },
              create: {
                subjectId: subject.id,
                unitNumber: unit.number,
                titleSi: unit.titleSi,
                titleEn: unit.titleEn,
              },
              update: {},
              select: { id: true },
            });
            unitIds.set(unit.number, created.id);
            for (const [code, titleSi, titleEn] of unit.subunits) {
              const sub = await tx.syllabusSubunit.upsert({
                where: { syllabusUnitId_code: { syllabusUnitId: created.id, code } },
                create: { syllabusUnitId: created.id, code, titleSi, titleEn },
                update: {},
                select: { id: true },
              });
              subunitIds.set(code, sub.id);
            }
          }
          syllabus.set(entry.subjectCode, { unitIds, subunitIds });
        }
        const physicsId = subjectIds.get('PHYSICS') ?? 0;
        const mathsId = subjectIds.get('COMBINED_MATHS') ?? 0;
        const chemistryId = subjectIds.get('CHEMISTRY') ?? 0;

        // --- Quotes -----------------------------------------------------------------
        await tx.motivationalContent.createMany({
          data: QUOTES.map(([quoteText, attribution], index) => ({
            quoteText,
            attribution,
            placement: ContentPlacement.BOTH,
            displayOrder: index + 1,
          })),
        });

        if (BASICS_ONLY) return;

        // --- Tutors -----------------------------------------------------------------
        const saman = await createTutor(tx, demoHash, {
          email: 'saman.tutor@example.com',
          fullName: 'සමන් කුමාර ජයසිංහ',
          displayName: 'සමන් සර්',
          bio: 'වසර 12ක පළපුරුද්දක් ඇති උසස් පෙළ භෞතික විද්‍යා ගුරුවරයෙක්.',
          years: 12,
          subjectIds: [physicsId],
          approved: true,
          youtube: 'https://www.youtube.com/@saman-physics',
          qualifications: [
            {
              type: QualificationType.DEGREE,
              title: 'BSc (Hons) in Physics',
              institution: 'University of Peradeniya',
              field: 'Physics',
              start: 2006,
              end: 2010,
              verified: true,
            },
            {
              type: QualificationType.DIPLOMA,
              title: 'Postgraduate Diploma in Education',
              institution: 'Open University of Sri Lanka',
              field: 'Education',
              start: 2011,
              end: 2012,
              verified: true,
            },
          ],
          achievements: [{ title: 'දිවයිනේ පළමු ස්ථානය ලැබූ සිසුන් 3 දෙනෙකු', year: 2023 }],
        });
        const dilini = await createTutor(tx, demoHash, {
          email: 'dilini.tutor@example.com',
          fullName: 'දිලිනි පෙරේරා',
          displayName: 'දිලිනි ටීචර්',
          bio: 'සංයුක්ත ගණිතය සරලව, පියවරෙන් පියවර.',
          years: 8,
          subjectIds: [mathsId],
          approved: true,
          qualifications: [
            {
              type: QualificationType.DEGREE,
              title: 'BSc in Mathematics',
              institution: 'University of Colombo',
              field: 'Mathematics',
              start: 2010,
              end: 2014,
              verified: true,
            },
            {
              type: QualificationType.DEGREE,
              title: 'MSc in Applied Mathematics',
              institution: 'University of Moratuwa',
              field: 'Applied Mathematics',
              start: 2023,
              end: null,
              verified: false,
            },
          ],
        });
        const ruwan = await createTutor(tx, demoHash, {
          email: 'ruwan.tutor@example.com',
          fullName: 'රුවන් බණ්ඩාර',
          displayName: 'රුවන් සර්',
          bio: 'රසායන විද්‍යාව - නව ගුරුවරයෙක්.',
          years: 3,
          subjectIds: [chemistryId],
          approved: false,
          qualifications: [
            {
              type: QualificationType.DEGREE,
              title: 'BSc in Chemistry',
              institution: 'University of Kelaniya',
              field: 'Chemistry',
              start: 2016,
              end: 2020,
              verified: false,
            },
          ],
        });

        // --- Courses -----------------------------------------------------------------
        const physics = await createPublishedCourse(
          tx,
          saman,
          PHYSICS_COURSE,
          syllabus,
          ADMIN_EMAIL,
          45,
        );
        const maths = await createPublishedCourse(
          tx,
          dilini,
          MATHS_COURSE,
          syllabus,
          ADMIN_EMAIL,
          30,
        );

        const physicsQuiz = await createQuiz(
          tx,
          { courseId: physics.id },
          {
            title: 'යාන්ත්‍ර විද්‍යාව - අවසාන පරීක්ෂණය',
            instructions: 'ප්‍රශ්න 10 කි. සමත් වීමට 80% අවශ්‍යයි. නැවත උත්සාහ කළ හැක.',
            isRequired: true,
            questions: PHYSICS_QUIZ,
            reviewLessonId: physics.lessonIds[1],
          },
        );
        const mathsQuiz = await createQuiz(
          tx,
          { courseId: maths.id },
          {
            title: 'අවකලනය - අවසාන පරීක්ෂණය',
            instructions: 'ප්‍රශ්න 5 කි. සමත් වීමට 80% අවශ්‍යයි.',
            isRequired: true,
            questions: MATHS_QUIZ,
          },
        );
        const firstPhysicsLesson = physics.lessonIds[0];
        if (firstPhysicsLesson === undefined) throw new Error('Physics course has no lessons');
        await createQuiz(
          tx,
          { lessonId: firstPhysicsLesson },
          {
            title: 'පුහුණු ප්‍රශ්න: චලිතය',
            instructions: 'ලකුණු ගණනය නොකෙරේ. ඔබේ දැනුම පරීක්ෂා කරන්න.',
            isRequired: false,
            questions: PHYSICS_QUIZ.slice(0, 3),
          },
        );

        // Draft course: tutor 1's next course, not yet submitted.
        await tx.course.create({
          data: {
            tutorId: saman,
            subjectId: physicsId,
            title: 'දෝලන සහ තරංග - 2028 A/L භෞතික විද්‍යාව',
            slug: 'physics-waves-2028',
            shortDescription: 'සරල අනුවර්තී චලිතය සහ තරංග.',
            targetExamYear: 2028,
            status: CourseStatus.DRAFT,
            ratingStats: { create: {} },
            units: {
              create: [
                {
                  title: 'සරල අනුවර්තී චලිතය',
                  position: 1,
                  syllabusUnitId: syllabus.get('PHYSICS')?.unitIds.get(3) ?? null,
                  subunits: {
                    create: [
                      {
                        title: 'සරල අනුවර්තී චලිතයේ සමීකරණ',
                        position: 1,
                        lessons: { create: [{ title: 'Lesson 1: හැඳින්වීම', position: 1 }] },
                      },
                    ],
                  },
                },
              ],
            },
          },
        });
        // The pending tutor may already draft (T-AUTH-06).
        await tx.course.create({
          data: {
            tutorId: ruwan,
            subjectId: chemistryId,
            title: 'පරමාණුක ව්‍යුහය - 2027 A/L රසායන විද්‍යාව',
            slug: 'chemistry-atomic-structure-2027',
            targetExamYear: 2027,
            status: CourseStatus.DRAFT,
            ratingStats: { create: {} },
          },
        });

        // "Coming soon" course (A16: a catalogue teaser, not a course row).
        await tx.comingSoonItem.create({
          data: {
            subjectId: chemistryId,
            title: 'කාබනික රසායනය - 2027 A/L',
            description: 'ඉක්මනින් පැමිණේ: කාබනික රසායනය සම්පූර්ණ පාඨමාලාව.',
            expectedLaunch: new Date(Date.UTC(now.getUTCFullYear() + 1, 1, 1)),
            displayOrder: 1,
          },
        });

        // --- Students, enrolments, progress, attempts, reviews ----------------------
        const kasun = await createStudent(tx, demoHash, {
          phone: '+94771000001',
          fullName: 'කසුන් පෙරේරා',
          districtNameEn: 'Colombo',
          school: 'Royal College',
          alYear: 2027,
        });
        const nimali = await createStudent(tx, demoHash, {
          phone: '+94771000002',
          fullName: 'නිමාලි සිල්වා',
          districtNameEn: 'Kandy',
          school: 'Mahamaya Girls College',
          alYear: 2027,
        });
        const tharindu = await createStudent(tx, demoHash, {
          phone: '+94771000003',
          fullName: 'තරිඳු බණ්ඩාර',
          districtNameEn: 'Galle',
          school: 'Richmond College',
          alYear: 2028,
        });

        // Kasun finished the physics course: every lesson, then a fail and a pass.
        const kasunPhysics = await tx.enrolment.create({
          data: {
            studentId: kasun,
            courseId: physics.id,
            enrolledAt: daysAgo(40),
            completedAt: daysAgo(20),
          },
          select: { id: true },
        });
        await completeLessons(tx, kasunPhysics.id, physics.lessonIds, 38);
        await createAttempt(tx, kasunPhysics.id, physicsQuiz, 1, 6, 24);
        await createAttempt(tx, kasunPhysics.id, physicsQuiz, 2, 9, 20);
        await tx.lessonNote.create({
          data: {
            enrolmentId: kasunPhysics.id,
            lessonId: firstPhysicsLesson,
            body: 'v-t ප්‍රස්තාරයේ අනුක්‍රමණය = ත්වරණය',
          },
        });
        for (let day = 0; day < 5; day += 1) {
          await tx.studyActivityDay.create({
            data: {
              studentId: kasun,
              activityDate: daysAgo(day),
              secondsStudied: 1800 + day * 300,
            },
          });
        }

        // Nimali: half way through physics, failed the quiz once; also enrolled in maths.
        const nimaliPhysics = await tx.enrolment.create({
          data: { studentId: nimali, courseId: physics.id, enrolledAt: daysAgo(25) },
          select: { id: true },
        });
        await completeLessons(tx, nimaliPhysics.id, physics.lessonIds.slice(0, 2), 22);
        const physicsThird = physics.lessonIds[2];
        if (physicsThird !== undefined) {
          await tx.lessonProgress.create({
            data: {
              enrolmentId: nimaliPhysics.id,
              lessonId: physicsThird,
              resumePositionSeconds: 610,
              furthestPositionSeconds: 640,
              firstOpenedAt: daysAgo(3),
              lastOpenedAt: daysAgo(1),
            },
          });
        }
        await createAttempt(tx, nimaliPhysics.id, physicsQuiz, 1, 5, 2);
        const nimaliMaths = await tx.enrolment.create({
          data: { studentId: nimali, courseId: maths.id, enrolledAt: daysAgo(15) },
          select: { id: true },
        });
        await completeLessons(tx, nimaliMaths.id, maths.lessonIds.slice(0, 1), 12);

        // Tharindu: maths, finished the lessons and passed the quiz first time.
        const tharinduMaths = await tx.enrolment.create({
          data: {
            studentId: tharindu,
            courseId: maths.id,
            enrolledAt: daysAgo(20),
            completedAt: daysAgo(8),
          },
          select: { id: true },
        });
        await completeLessons(tx, tharinduMaths.id, maths.lessonIds, 18);
        await createAttempt(tx, tharinduMaths.id, mathsQuiz, 1, 5, 8);

        // --- Pricing: list prices, a promo code and the paid orders behind the enrolments
        await tx.coursePrice.createMany({
          data: [
            { courseId: physics.id, amount: 3500, validFrom: daysAgo(90) },
            { courseId: maths.id, amount: 2500, validFrom: daysAgo(90) },
          ],
        });
        const welcomePromo = await tx.promoCode.create({
          data: {
            code: 'WELCOME10',
            description: 'Pilot welcome: 10% off any course',
            discountType: DiscountType.PERCENT,
            value: 10,
            scope: PromoScope.ALL_COURSES,
            startsAt: daysAgo(90),
          },
          select: { id: true },
        });
        await createPaidOrder(tx, kasun, kasunPhysics.id, physics.id, 3500, daysAgo(40));
        await createPaidOrder(tx, nimali, nimaliPhysics.id, physics.id, 3500, daysAgo(25), {
          promoCodeId: welcomePromo.id,
          percent: 10,
        });
        await createPaidOrder(tx, nimali, nimaliMaths.id, maths.id, 2500, daysAgo(15));
        await createPaidOrder(tx, tharindu, tharinduMaths.id, maths.id, 2500, daysAgo(20));

        const kasunReview = await tx.courseReview.create({
          data: {
            enrolmentId: kasunPhysics.id,
            rating: 5,
            comment: 'පැහැදිලිව උගන්වනවා. පසුගිය ප්‍රශ්න විසඳීම ගොඩක් උදව් වුණා!',
            createdAt: daysAgo(19),
          },
          select: { id: true },
        });
        await tx.reviewReply.create({
          data: { reviewId: kasunReview.id, body: 'බොහොම ස්තුතියි කසුන්! විභාගයට සුබ පැතුම්.' },
        });
        await tx.courseReview.create({
          data: {
            enrolmentId: nimaliPhysics.id,
            rating: 4,
            comment: 'හොඳ පාඨමාලාවක්. තව උදාහරණ තිබුණා නම් හොඳයි.',
            createdAt: daysAgo(5),
          },
        });
        await tx.courseReview.create({
          data: {
            enrolmentId: tharinduMaths.id,
            rating: 4,
            comment: 'සීමා කොටස හොඳටම තේරුණා.',
            createdAt: daysAgo(7),
          },
        });

        // A problem report and pilot feedback, so the back office has something to show.
        await tx.problemReport.create({
          data: {
            reporterId: nimali,
            lessonId: physicsThird ?? firstPhysicsLesson,
            category: ReportCategory.VIDEO_ISSUE,
            description: 'විනාඩි 10 පමණ වන විට හඬ අඩු වෙනවා.',
          },
        });
        await tx.platformFeedback.create({
          data: { userId: kasun, rating: 5, message: 'ඇප් එක ගොඩක් පහසුයි!', pageContext: 'dashboard' },
        });

        // --- Rating aggregates (same rules as RatingStatsService) -------------------
        await tx.$executeRaw`
          UPDATE course_rating_stats s
          SET rating_count = a.n,
              rating_sum = a.total,
              average_rating = round(a.total::numeric / a.n, 2),
              star_1_count = a.s1, star_2_count = a.s2, star_3_count = a.s3,
              star_4_count = a.s4, star_5_count = a.s5,
              updated_at = now()
          FROM (
            SELECT e.course_id,
                   count(*)::int AS n,
                   sum(r.rating)::int AS total,
                   count(*) FILTER (WHERE r.rating = 1)::int AS s1,
                   count(*) FILTER (WHERE r.rating = 2)::int AS s2,
                   count(*) FILTER (WHERE r.rating = 3)::int AS s3,
                   count(*) FILTER (WHERE r.rating = 4)::int AS s4,
                   count(*) FILTER (WHERE r.rating = 5)::int AS s5
            FROM course_reviews r
            JOIN enrolments e ON e.enrolment_id = r.enrolment_id
            WHERE r.hidden_at IS NULL
            GROUP BY e.course_id
          ) a
          WHERE s.course_id = a.course_id`;
      },
      { timeout: 120_000 },
    );

    if (BASICS_ONLY) {
      console.log(`Live basics created: admin ${ADMIN_EMAIL}, syllabus topics and quotes.`);
      return;
    }
    console.log('Demo data created.');
    console.log(`  Back office : ${ADMIN_EMAIL} (POST /api/v1/auth/backoffice/login)`);
    console.log(
      '  Tutors      : saman.tutor@example.com, dilini.tutor@example.com (approved), ruwan.tutor@example.com (pending)',
    );
    console.log('  Students    : +94771000001, +94771000002, +94771000003');
    console.log(
      '  Passwords   : SEED_ADMIN_PASSWORD / SEED_DEMO_PASSWORD (see .env.example for the defaults)',
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
