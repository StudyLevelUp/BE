import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { toDtos } from '../../common/serialization/serialization';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DistrictDto,
  SchoolDto,
  SchoolSearchQueryDto,
  SubjectDto,
  SyllabusUnitDto,
} from './dto/reference.dto';

const SCHOOL_SUGGESTIONS = 20;

/** Escapes `%`, `_` and `\` for a LIKE/ILIKE pattern. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Reference data: subjects, the national syllabus, districts and schools. */
@Injectable()
export class SubjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async listSubjects(): Promise<SubjectDto[]> {
    const subjects = await this.prisma.subject.findMany({
      where: { isActive: true },
      orderBy: { nameEn: 'asc' },
    });
    return toDtos(SubjectDto, subjects);
  }

  /** Units and subunits of a subject's syllabus (filters, tagging pickers). */
  async getSyllabus(subjectId: number): Promise<SyllabusUnitDto[]> {
    const subject = await this.prisma.subject.findFirst({
      where: { id: subjectId, isActive: true },
      select: {
        syllabusUnits: {
          orderBy: { unitNumber: 'asc' },
          include: { subunits: { orderBy: { code: 'asc' } } },
        },
      },
    });
    if (!subject) throw AppException.notFound('We could not find that subject.');
    return toDtos(SyllabusUnitDto, subject.syllabusUnits);
  }

  async listDistricts(): Promise<DistrictDto[]> {
    const districts = await this.prisma.district.findMany({ orderBy: { nameEn: 'asc' } });
    return toDtos(DistrictDto, districts);
  }

  /** Schools already known in a district, for autocomplete. New names are added on save. */
  async searchSchools(query: SchoolSearchQueryDto): Promise<SchoolDto[]> {
    const schools = await this.prisma.school.findMany({
      where: {
        districtId: query.districtId,
        ...(query.q ? { name: { contains: query.q.normalize('NFC'), mode: 'insensitive' } } : {}),
      },
      orderBy: { name: 'asc' },
      take: SCHOOL_SUGGESTIONS,
    });
    return toDtos(SchoolDto, schools);
  }
}
