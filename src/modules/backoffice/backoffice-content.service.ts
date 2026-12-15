import { Injectable, Logger } from '@nestjs/common';
import { orderedIdsMatching, type ReorderDto } from '../../common/dto/reorder.dto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import { dateColumnToString } from '../../common/utils/dates';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BackofficeComingSoonDto,
  BackofficeQuoteDto,
  type CreateComingSoonDto,
  type CreateQuoteDto,
  type UpdateComingSoonDto,
  type UpdateQuoteDto,
} from './dto/backoffice-content.dto';

type ComingSoonRow = Prisma.ComingSoonItemGetPayload<{ include: { subject: true } }>;
type QuoteRow = Prisma.MotivationalContentGetPayload<object>;

const ORDER = [{ displayOrder: 'asc' }, { id: 'asc' }] as const;

function toComingSoonDto(row: ComingSoonRow): BackofficeComingSoonDto {
  return toDto(BackofficeComingSoonDto, {
    ...row,
    expectedLaunch: row.expectedLaunch ? dateColumnToString(row.expectedLaunch) : null,
  });
}

function toQuoteDto(row: QuoteRow): BackofficeQuoteDto {
  return toDto(BackofficeQuoteDto, { ...row, hasImage: row.imageFileId !== null });
}

/** `undefined` keeps the column, `null` clears it, a date string sets it. */
function dateColumn(value: string | null | undefined): Date | null | undefined {
  if (value === undefined || value === null) return value;
  const date = new Date(`${value}T00:00:00.000Z`);
  // The pattern allows 2027-02-31; a real date round-trips unchanged.
  if (Number.isNaN(date.getTime()) || dateColumnToString(date) !== value) {
    throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, 'That date does not exist.', [
      { field: 'expectedLaunch', messages: ['That date does not exist.'] },
    ]);
  }
  return date;
}

/**
 * The student app's "Coming soon" row (S-CAT-05) and motivational quotes
 * (S-CAT-06), managed by the team. Hidden items stay listed here so they can
 * be shown again; students only ever see active ones.
 */
@Injectable()
export class BackofficeContentService {
  private readonly logger = new Logger(BackofficeContentService.name);

  constructor(private readonly prisma: PrismaService) {}

  // -------------------------------------------------------------------------
  // Coming soon
  // -------------------------------------------------------------------------

  async comingSoon(): Promise<BackofficeComingSoonDto[]> {
    const rows = await this.prisma.comingSoonItem.findMany({
      orderBy: [...ORDER],
      include: { subject: true },
    });
    return rows.map(toComingSoonDto);
  }

  async createComingSoon(
    adminId: bigint,
    dto: CreateComingSoonDto,
  ): Promise<BackofficeComingSoonDto> {
    await this.assertSubject(dto.subjectId);
    const row = await this.prisma.comingSoonItem.create({
      data: {
        title: dto.title,
        description: dto.description ?? null,
        subjectId: dto.subjectId ?? null,
        expectedLaunch: dateColumn(dto.expectedLaunch) ?? null,
        isActive: dto.isActive ?? true,
        // New items go last; the team reorders from there.
        displayOrder: await this.nextOrder('comingSoonItem'),
      },
      include: { subject: true },
    });
    this.logger.log(`Coming soon item ${row.id} created by admin ${adminId}`);
    return toComingSoonDto(row);
  }

  async updateComingSoon(
    adminId: bigint,
    id: number,
    dto: UpdateComingSoonDto,
  ): Promise<BackofficeComingSoonDto> {
    await this.assertSubject(dto.subjectId);
    const row = await this.prisma.comingSoonItem.update({
      where: { id },
      data: {
        title: dto.title,
        description: dto.description,
        subjectId: dto.subjectId,
        expectedLaunch: dateColumn(dto.expectedLaunch),
        isActive: dto.isActive,
      },
      include: { subject: true },
    });
    this.logger.log(`Coming soon item ${id} updated by admin ${adminId}`);
    return toComingSoonDto(row);
  }

  async deleteComingSoon(adminId: bigint, id: number): Promise<void> {
    await this.prisma.comingSoonItem.delete({ where: { id } });
    this.logger.log(`Coming soon item ${id} deleted by admin ${adminId}`);
  }

  async reorderComingSoon(dto: ReorderDto): Promise<BackofficeComingSoonDto[]> {
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.comingSoonItem.findMany({ select: { id: true } });
      const ordered = orderedIdsMatching(
        dto,
        current.map((row) => BigInt(row.id)),
      );
      for (const [index, id] of ordered.entries()) {
        await tx.comingSoonItem.update({
          where: { id: Number(id) },
          data: { displayOrder: index },
        });
      }
    });
    return this.comingSoon();
  }

  // -------------------------------------------------------------------------
  // Motivational quotes
  // -------------------------------------------------------------------------

  async quotes(): Promise<BackofficeQuoteDto[]> {
    const rows = await this.prisma.motivationalContent.findMany({ orderBy: [...ORDER] });
    return rows.map(toQuoteDto);
  }

  async createQuote(adminId: bigint, dto: CreateQuoteDto): Promise<BackofficeQuoteDto> {
    const row = await this.prisma.motivationalContent.create({
      data: {
        quoteText: dto.quoteText,
        attribution: dto.attribution ?? null,
        placement: dto.placement,
        isActive: dto.isActive ?? true,
        displayOrder: await this.nextOrder('motivationalContent'),
      },
    });
    this.logger.log(`Quote ${row.id} created by admin ${adminId}`);
    return toQuoteDto(row);
  }

  async updateQuote(adminId: bigint, id: number, dto: UpdateQuoteDto): Promise<BackofficeQuoteDto> {
    const row = await this.prisma.motivationalContent.update({
      where: { id },
      data: {
        quoteText: dto.quoteText,
        attribution: dto.attribution,
        placement: dto.placement,
        isActive: dto.isActive,
      },
    });
    this.logger.log(`Quote ${id} updated by admin ${adminId}`);
    return toQuoteDto(row);
  }

  async deleteQuote(adminId: bigint, id: number): Promise<void> {
    await this.prisma.motivationalContent.delete({ where: { id } });
    this.logger.log(`Quote ${id} deleted by admin ${adminId}`);
  }

  async reorderQuotes(dto: ReorderDto): Promise<BackofficeQuoteDto[]> {
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.motivationalContent.findMany({ select: { id: true } });
      const ordered = orderedIdsMatching(
        dto,
        current.map((row) => BigInt(row.id)),
      );
      for (const [index, id] of ordered.entries()) {
        await tx.motivationalContent.update({
          where: { id: Number(id) },
          data: { displayOrder: index },
        });
      }
    });
    return this.quotes();
  }

  // -------------------------------------------------------------------------

  private async nextOrder(table: 'comingSoonItem' | 'motivationalContent'): Promise<number> {
    const { _max } =
      table === 'comingSoonItem'
        ? await this.prisma.comingSoonItem.aggregate({ _max: { displayOrder: true } })
        : await this.prisma.motivationalContent.aggregate({ _max: { displayOrder: true } });
    // display_order is a SMALLINT.
    return Math.min((_max.displayOrder ?? -1) + 1, 32_767);
  }

  /** A subject students can browse; `null`/`undefined` mean none or unchanged. */
  private async assertSubject(subjectId: number | null | undefined): Promise<void> {
    if (subjectId === undefined || subjectId === null) return;
    const subject = await this.prisma.subject.findFirst({
      where: { id: subjectId, isActive: true },
      select: { id: true },
    });
    if (!subject) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, 'Pick a subject from the list.', [
        { field: 'subjectId', messages: ['Pick a subject from the list.'] },
      ]);
    }
  }
}
