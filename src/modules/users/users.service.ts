import { Injectable } from '@nestjs/common';
import { toDto } from '../../common/serialization/serialization';
import { AppException } from '../../common/errors/app.exception';
import {
  looksLikeEmail,
  normalizeEmail,
  normalizeSriLankanMobile,
} from '../../common/utils/contact';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { MeResponseDto } from './dto/me-response.dto';

export type LoginLookup = { email: string } | { phone: string };

/** Shared account logic used by auth, profiles and the back office. */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Turns what the user typed ("email or mobile") into a unique lookup.
   * Returns null for input that can be neither, so callers can answer
   * with their usual generic message.
   */
  parseIdentifier(identifier: string): LoginLookup | null {
    const value = identifier.trim();
    if (looksLikeEmail(value)) return { email: normalizeEmail(value) };
    const phone = normalizeSriLankanMobile(value);
    return phone ? { phone } : null;
  }

  async getMe(userId: bigint, db: PrismaTx = this.prisma): Promise<MeResponseDto> {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        accountStatus: true,
        preferredLanguage: true,
        email: true,
        phone: true,
        passwordHash: true,
        createdAt: true,
        studentProfiles: { select: { fullName: true }, take: 1 },
        tutorProfiles: {
          select: { fullName: true, displayName: true, approvalStatus: true },
          take: 1,
        },
      },
    });
    if (!user) throw AppException.notFound();

    const student = user.studentProfiles[0];
    const tutor = user.tutorProfiles[0];
    return toDto(MeResponseDto, {
      id: user.id,
      role: user.role,
      accountStatus: user.accountStatus,
      preferredLanguage: user.preferredLanguage,
      fullName: student?.fullName ?? tutor?.fullName ?? null,
      displayName: tutor?.displayName ?? null,
      tutorStatus: tutor?.approvalStatus ?? null,
      email: user.email,
      phone: user.phone,
      hasPassword: user.passwordHash !== null,
      createdAt: user.createdAt,
    });
  }
}
