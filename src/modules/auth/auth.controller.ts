import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
  SerializeOptions,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { OptionalAuth, Public } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SignedInRoute, StudentRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { MessageResponseDto } from '../../common/dto/message-response.dto';
import { SerializationGroup, toDto } from '../../common/serialization/serialization';
import { AuthRateLimit } from '../../common/throttling/throttling';
import { UserRole } from '../../generated/prisma/enums';
import { MeResponseDto } from '../users/dto/me-response.dto';
import { UsersService } from '../users/users.service';
import { AuthCookieService } from './auth-cookie.service';
import {
  APP_HEADER,
  APP_HEADER_ROLES,
  CLIENT_TYPE_HEADER,
  MOBILE_CLIENT_TYPE,
} from './auth.constants';
import { AuthService } from './auth.service';
import {
  AcceptInviteDto,
  ChangePasswordDto,
  DeleteAccountDto,
  EmailLoginDto,
  ForgotPasswordDto,
  GoogleSignInDto,
  RefreshTokenBodyDto,
  ResendSignupCodeDto,
  ResetPasswordDto,
  StudentLoginDto,
  StudentRegisterDto,
  VerifySignupDto,
} from './dto/auth-request.dto';
import { AuthResponseDto, SignupStartedDto } from './dto/auth-response.dto';
import { TrustedOriginGuard } from './guards/trusted-origin.guard';
import { PasswordResetService } from './password-reset.service';
import type { ClientMeta, IssuedTokens } from './sessions/session.service';
import { StudentSignupService } from './signup/student-signup.service';
import { TutorInviteService } from './tutor-invite.service';

const MobileClientHeader = () =>
  ApiHeader({
    name: CLIENT_TYPE_HEADER,
    required: false,
    description: `Send "${MOBILE_CLIENT_TYPE}" to also receive/send the refresh token in the body`,
  });

const AppHeader = () =>
  ApiHeader({
    name: APP_HEADER,
    required: false,
    enum: Object.keys(APP_HEADER_ROLES),
    description:
      'Which web app is calling, so the API uses the refresh cookie of that app. ' +
      'Required when several apps are signed in on one browser.',
  });

const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for these details, we have sent password reset instructions.';

@ApiTags('auth')
@Controller('auth')
@SerializeOptions({ groups: [SerializationGroup.Owner] })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly signups: StudentSignupService,
    private readonly users: UsersService,
    private readonly resets: PasswordResetService,
    private readonly invites: TutorInviteService,
    private readonly cookies: AuthCookieService,
  ) {}

  @Post('student/register')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Start a student sign-up; emails a 6-digit code [S-AUTH-01]' })
  @ApiAcceptedResponse({ type: SignupStartedDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'VALIDATION_FAILED or AUTH_WEAK_PASSWORD',
  })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'ACCOUNT_ALREADY_EXISTS' })
  @ApiServiceUnavailableResponse({ type: ErrorResponseDto, description: 'EMAIL_NOT_SENT' })
  async registerStudent(@Body() dto: StudentRegisterDto): Promise<SignupStartedDto> {
    return toDto(SignupStartedDto, await this.signups.start(dto));
  }

  @Post('student/register/resend')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Email a new sign-up code [S-AUTH-01]' })
  @ApiAcceptedResponse({ type: SignupStartedDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'AUTH_SIGNUP_EXPIRED' })
  @ApiTooManyRequestsResponse({ type: ErrorResponseDto, description: 'RATE_LIMITED' })
  async resendSignupCode(@Body() dto: ResendSignupCodeDto): Promise<SignupStartedDto> {
    return toDto(SignupStartedDto, await this.signups.resend(dto.signupToken));
  }

  @Post('student/register/verify')
  @Public()
  @AuthRateLimit()
  @MobileClientHeader()
  @ApiOperation({ summary: 'Finish the sign-up with the code and sign in [S-AUTH-01, S-AUTH-06]' })
  @ApiCreatedResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'AUTH_VERIFICATION_CODE_INVALID or AUTH_SIGNUP_EXPIRED',
  })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'ACCOUNT_ALREADY_EXISTS' })
  async verifySignup(
    @Body() dto: VerifySignupDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    return this.respond(await this.signups.verify(dto, clientMeta(req)), req, res);
  }

  @Post('student/google')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.OK)
  @MobileClientHeader()
  @ApiOperation({ summary: 'Sign in with Google; creates the student the first time [S-AUTH-01]' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'AUTH_GOOGLE_FAILED' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'AUTH_GOOGLE_NOT_STUDENT or AUTH_ACCOUNT_SUSPENDED',
  })
  async googleSignIn(
    @Body() dto: GoogleSignInDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    return this.respond(await this.signups.signInWithGoogle(dto, clientMeta(req)), req, res);
  }

  @Post('student/login')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.OK)
  @MobileClientHeader()
  @ApiOperation({ summary: 'Student login with email or mobile [S-AUTH-02, S-AUTH-05]' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'AUTH_INVALID_CREDENTIALS' })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED or AUTH_ACCOUNT_LOCKED',
  })
  async studentLogin(
    @Body() dto: StudentLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    const tokens = await this.auth.login(
      UserRole.STUDENT,
      this.users.parseIdentifier(dto.identifier),
      dto.password,
      dto.rememberMe ?? false,
      clientMeta(req),
    );
    return this.respond(tokens, req, res);
  }

  @Post('tutor/login')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.OK)
  @MobileClientHeader()
  @ApiOperation({ summary: 'Tutor login [T-AUTH-02]' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'AUTH_INVALID_CREDENTIALS (also for non-tutors)',
  })
  async tutorLogin(
    @Body() dto: EmailLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    const tokens = await this.auth.login(
      UserRole.TUTOR,
      this.users.parseIdentifier(dto.email),
      dto.password,
      dto.rememberMe ?? false,
      clientMeta(req),
    );
    return this.respond(tokens, req, res);
  }

  @Post('backoffice/login')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Back-office (team) login [§8.6]' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'AUTH_INVALID_CREDENTIALS' })
  async backofficeLogin(
    @Body() dto: EmailLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    const tokens = await this.auth.login(
      UserRole.ADMIN,
      this.users.parseIdentifier(dto.email),
      dto.password,
      dto.rememberMe ?? false,
      clientMeta(req),
    );
    return this.respond(tokens, req, res);
  }

  @Post('tutor/accept-invite')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.OK)
  @MobileClientHeader()
  @ApiOperation({ summary: 'Accept a tutor invitation, set a password and sign in [T-AUTH-01]' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'AUTH_INVITE_INVALID or AUTH_WEAK_PASSWORD',
  })
  async acceptInvite(
    @Body() dto: AcceptInviteDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    const tokens = await this.invites.acceptInvite(dto, clientMeta(req));
    return this.respond(tokens, req, res);
  }

  @Post('refresh')
  @Public()
  @AuthRateLimit()
  @UseGuards(TrustedOriginGuard)
  @HttpCode(HttpStatus.OK)
  @MobileClientHeader()
  @AppHeader()
  @ApiCookieAuth('refresh-cookie')
  @ApiOperation({
    summary: 'Rotate the refresh token and get a new access token [S-AUTH-05]',
    description:
      'Every call revokes the presented refresh token and issues a new one in the same family. Presenting a revoked token again (outside a short grace window for parallel tabs) revokes the whole family.',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description:
      'AUTH_REFRESH_TOKEN_MISSING, AUTH_REFRESH_TOKEN_INVALID or AUTH_REFRESH_TOKEN_REUSED',
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'AUTH_ORIGIN_REJECTED' })
  async refresh(
    @Body() dto: RefreshTokenBodyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    const presented = this.cookies.readPresentedToken(req, dto.refreshToken);
    if (!presented) {
      throw this.missingRefreshToken();
    }
    try {
      const tokens = await this.auth.refresh(presented.token, clientMeta(req), presented.role);
      return await this.respond(tokens, req, res);
    } catch (error) {
      if (presented.source === 'cookie') this.cookies.clearRefreshCookie(res, presented.role);
      throw error;
    }
  }

  @Post('logout')
  @OptionalAuth()
  @UseGuards(TrustedOriginGuard)
  @HttpCode(HttpStatus.OK)
  @MobileClientHeader()
  @AppHeader()
  @ApiCookieAuth('refresh-cookie')
  @ApiOperation({ summary: 'Log out of this device only [S-AUTH-03, T-AUTH-03]' })
  @ApiOkResponse({ type: MessageResponseDto })
  async logout(
    @Body() dto: RefreshTokenBodyDto,
    @CurrentUser({ optional: true }) user: AuthUser | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MessageResponseDto> {
    const presented = this.cookies.readPresentedToken(req, dto.refreshToken);
    await this.auth.logout(presented?.token, user);
    this.cookies.clearRefreshCookie(
      res,
      presented?.role ?? user?.role ?? this.cookies.appRole(req),
    );
    return MessageResponseDto.of('You have been logged out.');
  }

  @Post('logout-all')
  @SignedInRoute(Permission.AccountUpdateOwn)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log out of every device' })
  @ApiOkResponse({ type: MessageResponseDto })
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MessageResponseDto> {
    await this.auth.logoutAll(user);
    this.cookies.clearRefreshCookie(res, user.role);
    return MessageResponseDto.of('You have been logged out on all devices.');
  }

  @Post('forgot-password')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request a password reset code (SMS) or link [S-AUTH-04, T-AUTH-04]',
    description: 'Always returns 200 with the same message, whether or not the account exists.',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  forgotPassword(@Body() dto: ForgotPasswordDto): MessageResponseDto {
    this.resets.requestReset(dto.identifier);
    return MessageResponseDto.of(FORGOT_PASSWORD_MESSAGE);
  }

  @Post('reset-password')
  @Public()
  @AuthRateLimit()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Set a new password with a reset link token or SMS code; signs out all devices [S-AUTH-04, T-AUTH-04]',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'AUTH_RESET_TOKEN_INVALID, AUTH_RESET_CODE_INVALID or AUTH_WEAK_PASSWORD',
  })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MessageResponseDto> {
    await this.resets.resetPassword(dto);
    this.cookies.clearRefreshCookie(res, this.cookies.appRole(req));
    return MessageResponseDto.of(
      'Your password has been changed. Please log in with your new password.',
    );
  }

  @Patch('change-password')
  @SignedInRoute(Permission.AccountUpdateOwn)
  @ApiOperation({ summary: 'Change password; other devices are signed out [S-AUTH-07, T-AUTH-05]' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'AUTH_CURRENT_PASSWORD_INCORRECT, AUTH_PASSWORD_REUSED or AUTH_WEAK_PASSWORD',
  })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
  ): Promise<MessageResponseDto> {
    await this.auth.changePassword(user, dto);
    return MessageResponseDto.of('Your password has been changed.');
  }

  @Delete('account')
  @StudentRoute(Permission.AccountDeleteOwn)
  @ApiOperation({ summary: 'Delete my account with all personal data and progress [S-AUTH-08]' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'AUTH_CURRENT_PASSWORD_INCORRECT' })
  async deleteAccount(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeleteAccountDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MessageResponseDto> {
    await this.auth.deleteStudentAccount(user, dto);
    this.cookies.clearRefreshCookie(res, user.role);
    return MessageResponseDto.of('Your account and all of your data have been deleted.');
  }

  @Get('me')
  @SignedInRoute(Permission.AccountReadOwn)
  @ApiOperation({ summary: 'Current user, role and tutor approval status' })
  @ApiOkResponse({ type: MeResponseDto })
  me(@CurrentUser('id') userId: bigint): Promise<MeResponseDto> {
    return this.users.getMe(userId);
  }

  /** Transport only: httpOnly cookie for browsers, body token for mobile clients. */
  private async respond(
    tokens: IssuedTokens,
    req: Request,
    res: Response,
  ): Promise<AuthResponseDto> {
    const mobile = this.cookies.isMobileClient(req);
    if (!mobile) this.cookies.setRefreshCookie(res, tokens);
    const me = await this.users.getMe(tokens.userId);
    return AuthResponseDto.of(tokens, me, mobile);
  }

  private missingRefreshToken(): AppException {
    return AppException.unauthorized(
      ErrorCode.AUTH_REFRESH_TOKEN_MISSING,
      'You are not logged in on this device. Please log in.',
    );
  }
}

function clientMeta(req: Request): ClientMeta {
  const userAgent = req.headers['user-agent'];
  return { userAgent: typeof userAgent === 'string' ? userAgent : null, ip: req.ip ?? null };
}
