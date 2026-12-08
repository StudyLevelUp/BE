import type { ExtendedPrismaClient } from './prisma.client';

/**
 * DI token and type for the extended Prisma client.
 *
 * `$extends` returns a new object rather than a subclass, so the service
 * cannot simply `extend PrismaClient`. This abstract class is the injection
 * token, and interface merging gives it the full extended-client type:
 *
 *   constructor(private readonly prisma: PrismaService) {}
 *   this.prisma.course.findMany(...);   // fully typed, extensions included
 *
 * PrismaModule provides the instance and owns connect/disconnect.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export abstract class PrismaService {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging, @typescript-eslint/no-empty-object-type
export interface PrismaService extends ExtendedPrismaClient {}
