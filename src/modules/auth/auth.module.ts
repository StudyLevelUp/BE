import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import type { AppConfigService } from '../../config/config.module';
import { RatingStatsService } from '../reviews/rating-stats.service';
import { MailModule } from '../mail/mail.module';
import { UsersModule } from '../users/users.module';
import { AuthCookieService } from './auth-cookie.service';
import { AuthMaintenanceService } from './auth-maintenance.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TrustedOriginGuard } from './guards/trusted-origin.guard';
import { PasswordResetService } from './password-reset.service';
import { PasswordService } from './password/password.service';
import { SessionService } from './sessions/session.service';
import { GoogleIdentityService } from './signup/google-identity.service';
import { StudentSignupService } from './signup/student-signup.service';
import { ConsoleSmsService, SmsService } from './sms/sms.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TutorInviteService } from './tutor-invite.service';

@Module({
  imports: [
    MailModule,
    UsersModule,
    PassportModule.register({ session: false }),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfigService) => {
        const auth = config.get('auth', { infer: true });
        return {
          secret: auth.accessSecret,
          signOptions: { algorithm: 'HS256', issuer: auth.issuer, audience: auth.audience },
          verifyOptions: { algorithms: ['HS256'], issuer: auth.issuer, audience: auth.audience },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionService,
    PasswordService,
    PasswordResetService,
    StudentSignupService,
    GoogleIdentityService,
    TutorInviteService,
    AuthCookieService,
    TrustedOriginGuard,
    JwtStrategy,
    AuthMaintenanceService,
    RatingStatsService,
    { provide: SmsService, useClass: ConsoleSmsService },
  ],
  exports: [SessionService, PasswordService, TutorInviteService],
})
export class AuthModule {}
