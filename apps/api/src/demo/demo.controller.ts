import { Controller, Get, NotFoundException } from '@nestjs/common';
import { totp } from '../auth/mfa.service.js';
import { DEMO_ACCOUNTS, DEMO_MFA_SECRET, DEMO_PASSWORD } from '../cli/demo.js';
import { Public } from '../common/access.js';
import { config } from '../config.js';

/** One-click demo sign-in. Exists only with DEMO_MODE=true, which the configuration refuses in production. */
@Controller('demo')
export class DemoController {
  @Get() @Public()
  show() {
    if (!config.DEMO_MODE) throw new NotFoundException('Not found');
    return { password: DEMO_PASSWORD, code: totp(DEMO_MFA_SECRET).generate(), accounts: DEMO_ACCOUNTS };
  }
}
