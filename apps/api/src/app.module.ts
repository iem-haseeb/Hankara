import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ActivitiesController } from './activities/activities.controller.js';
import { AttendanceController } from './attendance/attendance.controller.js';
import { StaffAttendanceController } from './attendance/staff.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { MfaService } from './auth/mfa.service.js';
import { SessionsService } from './auth/sessions.service.js';
import { RedisThrottle } from './common/redis-throttle.js';
import { ErrorsFilter } from './common/errors.filter.js';
import { BrandingController } from './branding/branding.controller.js';
import { BrandingService } from './branding/branding.service.js';
import { ClassesController } from './classes/classes.controller.js';
import { config } from './config.js';
import { DashboardController } from './dashboard/dashboard.controller.js';
import { Db } from './db/db.service.js';
import { DemoController } from './demo/demo.controller.js';
import { DocumentsController } from './documents/documents.controller.js';
import { NoticesController } from './notices/notices.controller.js';
import { StorageService } from './storage/storage.service.js';
import { HealthController } from './health.controller.js';
import { LearningController } from './learning/learning.controller.js';
import { WorkController } from './learning/work.controller.js';
import { MailService } from './mail/mail.service.js';
import { PeopleController } from './people/people.controller.js';
import { PlatformController } from './platform/platform.controller.js';
import { FeesController } from './fees/fees.controller.js';
import { FeeMoneyController } from './fees/money.controller.js';
import { FeePapersController } from './fees/papers.controller.js';
import { FeeSetupController } from './fees/setup.controller.js';
import { OutboxService } from './notices/outbox.service.js';
import { PushController } from './notices/push.controller.js';
import { PushService } from './notices/push.service.js';
import { PapersService } from './papers/papers.service.js';
import { AnnouncementsController } from './announcements/announcements.controller.js';
import { VouchersController } from './vouchers/vouchers.controller.js';
import { InventoryController } from './inventory/inventory.controller.js';
import { OrdersController } from './inventory/orders.controller.js';
import { RequestsController } from './requests/requests.controller.js';
import { ProgressController } from './results/progress.controller.js';
import { ResultsController } from './results/results.controller.js';
import { SchoolController } from './school/school.controller.js';
import { SecurityController } from './security/security.controller.js';
import { AccountsController } from './students/accounts.controller.js';
import { HistoryController } from './students/history.controller.js';
import { PromotionController } from './students/promotion.controller.js';
import { StudentsController } from './students/students.controller.js';
import { TransferController } from './students/transfer.controller.js';
import { TimetableController } from './timetable/timetable.controller.js';
import { TransportController } from './transport/transport.controller.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';

@Module({
  imports: [
    // Without Redis the counts are in memory, which is correct for one API process only.
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 600 }], storage: config.REDIS_URL ? new RedisThrottle(config.REDIS_URL) : undefined, skipIf: () => config.NODE_ENV === 'test' }),
  ],
  controllers: [HealthController, AuthController, UsersController, SchoolController, TransferController, PromotionController, AccountsController, HistoryController, StudentsController, PeopleController, ClassesController, LearningController, WorkController, ActivitiesController, AttendanceController, StaffAttendanceController, ProgressController, ResultsController, TimetableController, TransportController, RequestsController, AnnouncementsController, VouchersController, InventoryController, OrdersController, FeesController, FeeSetupController, FeeMoneyController, FeePapersController, PushController, DocumentsController, NoticesController, PlatformController, BrandingController, SecurityController, DashboardController, DemoController],
  providers: [
    Db, StorageService, BrandingService, MailService, PushService, OutboxService, PapersService, MfaService, SessionsService, AuthService, UsersService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorsFilter },
  ],
})
export class AppModule {}
