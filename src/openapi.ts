import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { REFRESH_COOKIE_NAME } from './modules/auth/auth.constants';

/**
 * The OpenAPI document for the whole API, shared by the Swagger UI (main.ts)
 * and the exported spec file (generate-openapi.ts). DTO schemas come from
 * the @nestjs/swagger CLI plugin, so build with `nest build` first.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  return SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('A/L Self-Study Course Marketplace API')
      .setDescription(
        'Pilot REST API for the Student App and Tutor App. Feature IDs (S-*, T-*) refer to the pilot feature specification. ' +
          'IDs are decimal strings. Errors always use the ErrorResponseDto shape.',
      )
      .setVersion('1')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'access-token')
      .addCookieAuth(REFRESH_COOKIE_NAME, { type: 'apiKey', in: 'cookie' }, 'refresh-cookie')
      .build(),
  );
}
