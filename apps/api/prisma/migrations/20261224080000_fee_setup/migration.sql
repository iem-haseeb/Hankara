-- CreateEnum
CREATE TYPE "DiscountKind" AS ENUM ('SIBLING', 'STAFF', 'CHOSEN');

-- AlterTable
ALTER TABLE "FeeEntry" ADD COLUMN     "classFeeId" UUID,
ADD COLUMN     "discountId" UUID;

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "feeEmails" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "email" JSONB,
ADD COLUMN     "sendAfter" TIMESTAMPTZ,
ADD COLUMN     "tries" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Term" ADD COLUMN     "feesDueOn" DATE;

-- CreateTable
CREATE TABLE "ClassFee" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "kind" "FeeKind" NOT NULL,
    "label" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "setBy" TEXT NOT NULL,
    "setAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "takenBackAt" TIMESTAMPTZ,

    CONSTRAINT "ClassFee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscountRule" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "DiscountKind" NOT NULL,
    "fromChild" INTEGER,
    "percent" INTEGER,
    "amount" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "setBy" TEXT NOT NULL,
    "setAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscountRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscountStudent" (
    "schoolId" UUID NOT NULL,
    "discountId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "note" TEXT,
    "givenBy" TEXT NOT NULL,
    "givenAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscountStudent_pkey" PRIMARY KEY ("discountId","studentId")
);

-- CreateTable
CREATE TABLE "FeeSettings" (
    "schoolId" UUID NOT NULL,
    "payHow" TEXT,
    "combineDiscounts" BOOLEAN NOT NULL DEFAULT false,
    "isOn" BOOLEAN NOT NULL DEFAULT false,
    "beforeDays" INTEGER NOT NULL DEFAULT 7,
    "afterDays" INTEGER NOT NULL DEFAULT 3,
    "everyDays" INTEGER NOT NULL DEFAULT 14,
    "atMost" INTEGER NOT NULL DEFAULT 4,
    "leastOwed" INTEGER NOT NULL DEFAULT 0,
    "sendAt" TEXT NOT NULL DEFAULT '09:00',
    "email" BOOLEAN NOT NULL DEFAULT true,
    "setBy" TEXT,
    "setAt" TIMESTAMPTZ,
    "checkedOn" DATE,

    CONSTRAINT "FeeSettings_pkey" PRIMARY KEY ("schoolId")
);

-- CreateTable
CREATE TABLE "FeeReminder" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "people" INTEGER NOT NULL,
    "sentBy" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeeReminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushDevice" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sessionId" UUID,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "hideDetails" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClassFee_termId_classId_idx" ON "ClassFee"("termId", "classId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassFee_schoolId_id_key" ON "ClassFee"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DiscountRule_schoolId_name_key" ON "DiscountRule"("schoolId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "DiscountRule_schoolId_id_key" ON "DiscountRule"("schoolId", "id");

-- CreateIndex
CREATE INDEX "FeeReminder_schoolId_createdAt_idx" ON "FeeReminder"("schoolId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FeeReminder_studentId_key_key" ON "FeeReminder"("studentId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "PushDevice_endpoint_key" ON "PushDevice"("endpoint");

-- CreateIndex
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");

-- CreateIndex
CREATE INDEX "PushDevice_sessionId_idx" ON "PushDevice"("sessionId");

-- CreateIndex
CREATE INDEX "FeeEntry_schoolId_kind_on_idx" ON "FeeEntry"("schoolId", "kind", "on");

-- CreateIndex
CREATE UNIQUE INDEX "FeeEntry_studentId_classFeeId_key" ON "FeeEntry"("studentId", "classFeeId");

-- AddForeignKey
ALTER TABLE "FeeEntry" ADD CONSTRAINT "FeeEntry_schoolId_classFeeId_fkey" FOREIGN KEY ("schoolId", "classFeeId") REFERENCES "ClassFee"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeeEntry" ADD CONSTRAINT "FeeEntry_schoolId_discountId_fkey" FOREIGN KEY ("schoolId", "discountId") REFERENCES "DiscountRule"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassFee" ADD CONSTRAINT "ClassFee_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassFee" ADD CONSTRAINT "ClassFee_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassFee" ADD CONSTRAINT "ClassFee_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountRule" ADD CONSTRAINT "DiscountRule_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountStudent" ADD CONSTRAINT "DiscountStudent_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountStudent" ADD CONSTRAINT "DiscountStudent_schoolId_discountId_fkey" FOREIGN KEY ("schoolId", "discountId") REFERENCES "DiscountRule"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountStudent" ADD CONSTRAINT "DiscountStudent_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeeSettings" ADD CONSTRAINT "FeeSettings_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeeReminder" ADD CONSTRAINT "FeeReminder_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeeReminder" ADD CONSTRAINT "FeeReminder_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- One school never sees another's.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ClassFee', 'DiscountRule', 'DiscountStudent', 'FeeSettings', 'FeeReminder'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON "ClassFee", "DiscountStudent", "PushDevice" TO hankra_app;
GRANT SELECT, INSERT, UPDATE ON "DiscountRule", "FeeSettings" TO hankra_app;
GRANT SELECT, INSERT ON "FeeReminder" TO hankra_app;
ALTER TABLE "ClassFee" ADD CONSTRAINT "ClassFee_amount" CHECK ("amount" > 0 AND "kind" IN ('FEES', 'EXTRA'));
ALTER TABLE "DiscountRule" ADD CONSTRAINT "DiscountRule_value" CHECK (("percent" IS NULL) <> ("amount" IS NULL) AND ("percent" IS NULL OR "percent" BETWEEN 1 AND 100) AND ("amount" IS NULL OR "amount" > 0));
ALTER TABLE "DiscountRule" ADD CONSTRAINT "DiscountRule_child" CHECK (("kind" = 'SIBLING') = ("fromChild" IS NOT NULL));
-- A class has each line once, not counting those taken back.
CREATE UNIQUE INDEX "ClassFee_line" ON "ClassFee" ("termId", "classId", lower("label")) WHERE "takenBackAt" IS NULL;
CREATE INDEX "Notification_waiting" ON "Notification" ("schoolId", "sendAfter") WHERE "sendAfter" IS NOT NULL;
