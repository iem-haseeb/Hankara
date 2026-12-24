import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { inviteUserSchema, setStatusSchema, teacherClassesSchema, updateRolesSchema } from '@hankra/shared';
import type { z } from 'zod';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get() @Can('users.view')
  list(@CurrentSchool() ctx: SchoolCtx) {
    return this.users.list(ctx);
  }
  @Post() @Can('users.manage')
  invite(@CurrentSchool() ctx: SchoolCtx, @Body(zod(inviteUserSchema)) dto: z.output<typeof inviteUserSchema>) {
    return this.users.invite(ctx, dto);
  }
  @Post(':id/resend-invite') @Can('users.manage') @HttpCode(200)
  resend(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.resendInvite(ctx, id);
  }
  @Put(':id/roles') @Can('users.manage') @HttpCode(204)
  async roles(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateRolesSchema)) dto: z.output<typeof updateRolesSchema>) {
    await this.users.setRoles(ctx, id, dto.roles);
  }
  @Put(':id/status') @Can('users.manage') @HttpCode(204)
  async status(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(setStatusSchema)) dto: z.output<typeof setStatusSchema>) {
    await this.users.setStatus(ctx, id, dto.status);
  }
  @Put(':id/classes') @Can('users.manage') @HttpCode(204)
  async classes(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(teacherClassesSchema)) dto: z.output<typeof teacherClassesSchema>) {
    await this.users.setClasses(ctx, id, dto.classIds);
  }
  @Post(':id/reset-mfa') @Can('users.manage') @HttpCode(204)
  async resetMfa(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.users.resetMfa(ctx, id);
  }
}
