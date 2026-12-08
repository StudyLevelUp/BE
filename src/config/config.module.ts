import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AppConfig } from './app-config';
import { validateEnv } from './env.validation';

/** Typed accessor: `config.get('auth', { infer: true })` returns AppConfig['auth']. */
export type AppConfigService = ConfigService<AppConfig, true>;

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // .env.local overrides .env for a developer's machine; real environments
      // inject variables directly and never ship .env files.
      envFilePath: ['.env.local', '.env'],
      validate: validateEnv,
    }),
  ],
})
export class AppConfigModule {}
