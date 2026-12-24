import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from '../config.js';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';

export type Tx = Prisma.TransactionClient;
/** An sslmode in the address would override the certificate below, so drop it when one is given. */
function databaseUrl() {
  if (!config.DATABASE_CA_CERT) return config.DATABASE_URL;
  const url = new URL(config.DATABASE_URL);
  url.searchParams.delete('sslmode');
  return url.toString();
}

type Scope = { schoolId?: string; userId?: string; platform?: boolean };
/** For work on hundreds of rows, which needs more than the usual 5 seconds. */
export const LONG = { timeout: 60_000, maxWait: 10_000 };

@Injectable()
export class Db implements OnModuleDestroy {
  private readonly client = new PrismaClient({ adapter: new PrismaPg({
    connectionString: databaseUrl(), max: 10, connectionTimeoutMillis: 10_000,
    ssl: config.DATABASE_CA_CERT ? { ca: config.DATABASE_CA_CERT.replace(/\\n/g, '\n') } : undefined,
  }) });

  /** Identity tables only: people, sessions and tokens. School-owned tables appear empty through this. */
  readonly identity: Pick<PrismaClient, 'user' | 'session' | 'authToken' | 'recoveryCode' | 'emailCode' | 'trustedDevice' | 'pushDevice' | '$queryRaw'> = this.client;

  /** Runs in one transaction whose row-level security scope is fixed. SET LOCAL semantics, so nothing leaks to the pool. */
  run<T>(scope: Scope, fn: (tx: Tx) => Promise<T>, limits?: typeof LONG): Promise<T> {
    return this.client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.school_id', ${scope.schoolId ?? ''}, true),
        set_config('app.user_id', ${scope.userId ?? ''}, true),
        set_config('app.platform', ${scope.platform ? 'on' : ''}, true)`;
      return fn(tx);
    }, limits);
  }
  forSchool<T>(schoolId: string, fn: (tx: Tx) => Promise<T>, limits?: typeof LONG): Promise<T> {
    return this.run({ schoolId }, fn, limits);
  }
  forUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({ userId }, fn);
  }

  async onModuleDestroy() {
    await this.client.$disconnect();
  }
}
