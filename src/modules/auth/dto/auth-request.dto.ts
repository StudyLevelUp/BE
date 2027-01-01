import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsPersonName, IsSafeText, TrimText } from '../../../common/validation/validators';
import { UiLanguage } from '../../../generated/prisma/enums';
import { PASSWORD_MAX_LENGTH } from '../password/password.service';

/** S-AUTH-01: name, email and password; school, district and A/L year optional. */
export class StudentRegisterDto {
  @ApiProperty({ example: 'කසුන් පෙරේරා', maxLength: 120 })
  @IsPersonName(120)
  fullName!: string;

  @ApiProperty({ example: 'kasun@example.com', description: 'A 6-digit code is sent here' })
  @TrimText()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    minLength: 8,
    maxLength: PASSWORD_MAX_LENGTH,
    description: '8+ characters with a letter and a number',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;

  @ApiPropertyOptional({ example: 'Ananda College', description: 'Requires districtId' })
  @IsOptional()
  @IsSafeText(2, 200)
  schoolName?: string;

  @ApiPropertyOptional({ example: 1, description: 'From GET /public/districts' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32_767)
  districtId?: number;

  @ApiPropertyOptional({ example: 2027, minimum: 2020, maximum: 2100 })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  alYear?: number;

  @ApiPropertyOptional({ enum: UiLanguage, default: UiLanguage.SI })
  @IsOptional()
  @IsEnum(UiLanguage)
  preferredLanguage?: UiLanguage;
}

/** Names a sign-up that waits for its code. */
export class ResendSignupCodeDto {
  @ApiProperty({ description: 'From POST /auth/student/register' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,128}$/)
  signupToken!: string;
}

/** The code from the email; finishes the sign-up. */
export class VerifySignupDto extends ResendSignupCodeDto {
  @ApiProperty({ example: '482913', description: '6-digit code sent by email' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' })
  code!: string;

  @ApiPropertyOptional({ default: false, description: 'Stay logged in on this device (S-AUTH-05)' })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}

/** "Continue with Google": signs in, or creates the account the first time. */
export class GoogleSignInDto {
  @ApiProperty({ description: 'ID token from Google Identity Services' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  credential!: string;

  @ApiPropertyOptional({ enum: UiLanguage, default: UiLanguage.SI, description: 'New accounts' })
  @IsOptional()
  @IsEnum(UiLanguage)
  preferredLanguage?: UiLanguage;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}

/** S-AUTH-02: email or mobile + password. */
export class StudentLoginDto {
  @ApiProperty({ example: '0771234567', description: 'Email address or Sri Lankan mobile number' })
  @TrimText()
  @IsString()
  @Length(3, 254)
  identifier!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Stay logged in: 30-day session instead of 1 day',
  })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}

/** T-AUTH-02 and back-office login: email + password. */
export class EmailLoginDto {
  @ApiProperty({ example: 'tutor@example.com' })
  @TrimText()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}

/** T-AUTH-01: accept a single-use invitation and set a password. */
export class AcceptInviteDto {
  @ApiProperty({ description: 'Token from the invitation link' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,128}$/, { message: 'This invitation link is not valid.' })
  token!: string;

  @ApiProperty({ example: 'නිමල් සිල්වා' })
  @IsPersonName(120)
  fullName!: string;

  @ApiPropertyOptional({
    example: 'Nimal Sir',
    maxLength: 80,
    description: 'Shown to students; defaults to full name',
  })
  @IsOptional()
  @IsSafeText(2, 80)
  displayName?: string;

  @ApiProperty({ minLength: 8, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}

/** Body for refresh/logout; only mobile clients (`X-Client-Type: mobile`) send the token here. */
export class RefreshTokenBodyDto {
  @ApiPropertyOptional({ description: 'Mobile clients only; browsers use the httpOnly cookie' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,128}$/)
  refreshToken?: string;
}

/** S-AUTH-04 / T-AUTH-04 */
export class ForgotPasswordDto {
  @ApiProperty({
    example: 'kasun@example.com',
    description: 'Email address or Sri Lankan mobile number',
  })
  @TrimText()
  @IsString()
  @Length(3, 254)
  identifier!: string;
}

/**
 * Either `token` (from the emailed link) or `identifier` + `code` (6-digit
 * SMS code), plus the new password.
 */
export class ResetPasswordDto {
  @ApiPropertyOptional({ description: 'Token from the reset link' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,128}$/, { message: 'This reset link is not valid.' })
  token?: string;

  @ApiPropertyOptional({ example: '0771234567', description: 'With `code`' })
  @IsOptional()
  @TrimText()
  @IsString()
  @Length(3, 254)
  identifier?: string;

  @ApiPropertyOptional({ example: '482913', description: '6-digit code sent by SMS' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' })
  code?: string;

  @ApiProperty({ minLength: 8, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  newPassword!: string;
}

/** S-AUTH-07 / T-AUTH-05 */
export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  currentPassword!: string;

  @ApiProperty({ minLength: 8, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  newPassword!: string;
}

/** S-AUTH-08: password plus an explicit confirmation word. */
export class DeleteAccountDto {
  @ApiPropertyOptional({ description: 'Required unless the account has no password (Google)' })
  @IsOptional()
  @IsString()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password?: string;

  @ApiProperty({ example: 'DELETE', description: 'Must be exactly DELETE' })
  @Equals('DELETE', { message: 'Type DELETE to confirm.' })
  confirmation!: string;
}
