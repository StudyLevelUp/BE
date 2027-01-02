import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { MeResponseDto } from '../../users/dto/me-response.dto';
import type { IssuedTokens } from '../sessions/session.service';

/** Returned by register, login, accept-invite and refresh. */
export class AuthResponseDto {
  @ApiProperty({ description: 'Send as `Authorization: Bearer <token>`' })
  @Expose()
  accessToken!: string;

  @ApiProperty({ example: 'Bearer' })
  @Expose()
  tokenType!: 'Bearer';

  @ApiProperty({ example: 900, description: 'Access-token lifetime in seconds' })
  @Expose()
  expiresIn!: number;

  @ApiProperty({ description: 'Device session id (the `sid` claim)' })
  @Expose()
  sessionId!: string;

  @ApiProperty({ description: 'When the refresh token expires unless rotated' })
  @Expose()
  refreshTokenExpiresAt!: Date;

  @ApiPropertyOptional({
    description: 'Only for `X-Client-Type: mobile`; browsers get an httpOnly cookie',
  })
  @Expose()
  refreshToken?: string;

  @ApiProperty({ type: MeResponseDto })
  @Expose()
  user!: MeResponseDto;

  static of(
    tokens: IssuedTokens,
    user: MeResponseDto,
    includeRefreshToken: boolean,
  ): AuthResponseDto {
    return Object.assign(new AuthResponseDto(), {
      accessToken: tokens.accessToken,
      tokenType: 'Bearer' as const,
      expiresIn: tokens.accessTokenExpiresIn,
      sessionId: tokens.sessionId,
      refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
      ...(includeRefreshToken ? { refreshToken: tokens.refreshToken } : {}),
      user,
    });
  }
}

/** A sign-up that waits for the code sent to `email`. */
export class SignupStartedDto {
  @ApiProperty({ description: 'Send back with the code; keep it on this device' })
  @Expose()
  signupToken!: string;

  @ApiProperty({ example: 'kasun@example.com' })
  @Expose()
  email!: string;

  @ApiProperty({ example: 60, description: 'When a new code can be asked for' })
  @Expose()
  resendAfterSeconds!: number;
}

/** Back office: the invitation, which is also emailed to the tutor. */
export class TutorInviteResponseDto {
  @ApiProperty({ example: '12' })
  @Expose()
  userId!: bigint;

  @ApiProperty({ example: 'tutor@example.com' })
  @Expose()
  email!: string;

  @ApiProperty({ description: 'Single-use link; valid until expiresAt' })
  @Expose()
  inviteUrl!: string;

  @ApiProperty()
  @Expose()
  expiresAt!: Date;

  @ApiProperty({ description: 'False: the email failed, so the team sends the link themselves' })
  @Expose()
  emailSent!: boolean;
}
