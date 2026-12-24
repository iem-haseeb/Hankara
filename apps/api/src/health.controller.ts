import { Controller, Get } from '@nestjs/common';
import { Public } from './common/access.js';
import { Db } from './db/db.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly db: Db) {}
  @Get() @Public()
  async check() {
    await this.db.identity.$queryRaw`SELECT 1`;
    return { ok: true };
  }
}
