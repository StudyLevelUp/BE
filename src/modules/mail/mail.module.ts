import { Module } from '@nestjs/common';
import { DefaultMailService, MailService } from './mail.service';

@Module({
  providers: [{ provide: MailService, useClass: DefaultMailService }],
  exports: [MailService],
})
export class MailModule {}
