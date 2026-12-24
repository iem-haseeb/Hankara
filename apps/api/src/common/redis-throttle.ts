import { Logger } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';

const HIT = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('PTTL', KEYS[1])}`;

/** Request limits shared by every API process. */
export class RedisThrottle implements ThrottlerStorage {
  private readonly log = new Logger('Redis');
  private readonly redis: Redis;
  private lastWarning = 0;
  constructor(url: string) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 1, commandTimeout: 1500, connectTimeout: 5000 });
    this.redis.on('error', (e: Error) => this.warn(e));
  }
  async increment(key: string, ttl: number, limit: number) {
    try {
      const [totalHits, left] = (await this.redis.eval(HIT, 1, `throttle:${key}`, ttl)) as [number, number];
      const seconds = Math.max(1, Math.ceil(left / 1000));
      return { totalHits, timeToExpire: seconds, isBlocked: totalHits > limit, timeToBlockExpire: totalHits > limit ? seconds : 0 };
    } catch (e) {
      // Let people work while Redis is down. Accounts still lock after ten failures: that count is in the database.
      this.warn(e as Error);
      return { totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 };
    }
  }
  onApplicationShutdown() {
    this.redis.disconnect();
  }
  private warn(e: Error) {
    if (Date.now() - this.lastWarning < 60_000) return;
    this.lastWarning = Date.now();
    this.log.error(`Redis is not available, so request limits are off: ${e.message}`);
  }
}
