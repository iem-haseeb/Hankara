-- CreateEnum
CREATE TYPE "AttendanceCode" AS ENUM ('P', 'L', 'A', 'I', 'E');

-- CreateEnum
CREATE TYPE "StaffAway" AS ENUM ('LEAVE', 'SICK', 'DUTY', 'ABSENT');

-- CreateEnum
CREATE TYPE "GradeType" AS ENUM ('SCORE', 'RATING');

-- CreateEnum
CREATE TYPE "Curriculum" AS ENUM ('OIC', 'GES');

-- AlterTable
ALTER TABLE "SchoolClass" ADD COLUMN     "timetableLive" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Subject" ADD COLUMN     "gradeType" "GradeType" NOT NULL DEFAULT 'SCORE';

-- AlterTable
ALTER TABLE "Term" ADD COLUMN     "examsLive" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AttendanceRules" (
    "schoolId" UUID NOT NULL,
    "dueAt" TEXT NOT NULL DEFAULT '09:00',
    "flagBelow" INTEGER NOT NULL DEFAULT 90,
    "tellParents" BOOLEAN NOT NULL DEFAULT true,
    "schoolDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "staffStartAt" TEXT NOT NULL DEFAULT '07:30',
    "clockKey" TEXT,

    CONSTRAINT "AttendanceRules_pkey" PRIMARY KEY ("schoolId")
);

-- CreateTable
CREATE TABLE "Closure" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,

    CONSTRAINT "Closure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Register" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "sentAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentBy" TEXT NOT NULL,
    "changedAt" TIMESTAMPTZ,
    "changedBy" TEXT,

    CONSTRAINT "Register_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegisterMark" (
    "schoolId" UUID NOT NULL,
    "registerId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "code" "AttendanceCode" NOT NULL,
    "note" TEXT,

    CONSTRAINT "RegisterMark_pkey" PRIMARY KEY ("registerId","studentId")
);

-- CreateTable
CREATE TABLE "AbsenceNote" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "ill" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "createdById" UUID NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AbsenceNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffDay" (
    "schoolId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "inAt" TEXT,
    "outAt" TEXT,
    "away" "StaffAway",
    "note" TEXT,
    "byHand" TEXT,

    CONSTRAINT "StaffDay_pkey" PRIMARY KEY ("membershipId","date")
);

-- CreateTable
CREATE TABLE "GradingRules" (
    "schoolId" UUID NOT NULL,
    "classWeight" INTEGER NOT NULL DEFAULT 50,
    "showPosition" BOOLEAN NOT NULL DEFAULT false,
    "bands" JSONB NOT NULL,
    "ratings" TEXT[],

    CONSTRAINT "GradingRules_pkey" PRIMARY KEY ("schoolId")
);

-- CreateTable
CREATE TABLE "BankComment" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "BankComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Result" (
    "schoolId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "classScore" DOUBLE PRECISION,
    "examScore" DOUBLE PRECISION,
    "rating" TEXT,
    "comment" TEXT,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Result_pkey" PRIMARY KEY ("termId","courseId","studentId")
);

-- CreateTable
CREATE TABLE "ResultSheet" (
    "schoolId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "handedInAt" TIMESTAMPTZ,
    "handedInBy" TEXT,
    "sentBack" TEXT,

    CONSTRAINT "ResultSheet_pkey" PRIMARY KEY ("termId","courseId")
);

-- CreateTable
CREATE TABLE "ClassReport" (
    "schoolId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "submittedAt" TIMESTAMPTZ,
    "submittedBy" TEXT,
    "sentBack" TEXT,
    "publishedAt" TIMESTAMPTZ,
    "publishedBy" TEXT,

    CONSTRAINT "ClassReport_pkey" PRIMARY KEY ("termId","classId")
);

-- CreateTable
CREATE TABLE "ReportCard" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "conduct" TEXT,
    "attitude" TEXT,
    "interest" TEXT,
    "teacherRemark" TEXT,
    "headRemark" TEXT,
    "issued" JSONB,
    "issuedAt" TIMESTAMPTZ,

    CONSTRAINT "ReportCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Period" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "startsAt" TEXT NOT NULL,
    "endsAt" TEXT NOT NULL,
    "isBreak" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Period_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lesson" (
    "schoolId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "periodId" UUID NOT NULL,
    "courseId" UUID,
    "label" TEXT,
    "room" TEXT,
    "curriculum" "Curriculum",

    CONSTRAINT "Lesson_pkey" PRIMARY KEY ("classId","weekday","periodId")
);

-- CreateTable
CREATE TABLE "Exam" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "startsAt" TEXT NOT NULL,
    "endsAt" TEXT NOT NULL,
    "room" TEXT,

    CONSTRAINT "Exam_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Closure_schoolId_startsOn_idx" ON "Closure"("schoolId", "startsOn");

-- CreateIndex
CREATE INDEX "Register_schoolId_date_idx" ON "Register"("schoolId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Register_classId_date_key" ON "Register"("classId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Register_schoolId_id_key" ON "Register"("schoolId", "id");

-- CreateIndex
CREATE INDEX "RegisterMark_studentId_idx" ON "RegisterMark"("studentId");

-- CreateIndex
CREATE INDEX "AbsenceNote_studentId_startsOn_idx" ON "AbsenceNote"("studentId", "startsOn");

-- CreateIndex
CREATE INDEX "StaffDay_schoolId_date_idx" ON "StaffDay"("schoolId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "BankComment_schoolId_kind_text_key" ON "BankComment"("schoolId", "kind", "text");

-- CreateIndex
CREATE INDEX "Result_studentId_idx" ON "Result"("studentId");

-- CreateIndex
CREATE INDEX "ReportCard_studentId_idx" ON "ReportCard"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "ReportCard_termId_studentId_key" ON "ReportCard"("termId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "ReportCard_schoolId_id_key" ON "ReportCard"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Period_schoolId_id_key" ON "Period"("schoolId", "id");

-- CreateIndex
CREATE INDEX "Lesson_courseId_idx" ON "Lesson"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "Exam_termId_courseId_key" ON "Exam"("termId", "courseId");

-- CreateIndex
CREATE UNIQUE INDEX "Exam_schoolId_id_key" ON "Exam"("schoolId", "id");

-- AddForeignKey
ALTER TABLE "AttendanceRules" ADD CONSTRAINT "AttendanceRules_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Closure" ADD CONSTRAINT "Closure_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Register" ADD CONSTRAINT "Register_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Register" ADD CONSTRAINT "Register_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Register" ADD CONSTRAINT "Register_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterMark" ADD CONSTRAINT "RegisterMark_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterMark" ADD CONSTRAINT "RegisterMark_schoolId_registerId_fkey" FOREIGN KEY ("schoolId", "registerId") REFERENCES "Register"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterMark" ADD CONSTRAINT "RegisterMark_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AbsenceNote" ADD CONSTRAINT "AbsenceNote_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AbsenceNote" ADD CONSTRAINT "AbsenceNote_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffDay" ADD CONSTRAINT "StaffDay_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffDay" ADD CONSTRAINT "StaffDay_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GradingRules" ADD CONSTRAINT "GradingRules_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankComment" ADD CONSTRAINT "BankComment_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Result" ADD CONSTRAINT "Result_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Result" ADD CONSTRAINT "Result_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Result" ADD CONSTRAINT "Result_schoolId_courseId_fkey" FOREIGN KEY ("schoolId", "courseId") REFERENCES "Course"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Result" ADD CONSTRAINT "Result_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultSheet" ADD CONSTRAINT "ResultSheet_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultSheet" ADD CONSTRAINT "ResultSheet_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultSheet" ADD CONSTRAINT "ResultSheet_schoolId_courseId_fkey" FOREIGN KEY ("schoolId", "courseId") REFERENCES "Course"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassReport" ADD CONSTRAINT "ClassReport_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassReport" ADD CONSTRAINT "ClassReport_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassReport" ADD CONSTRAINT "ClassReport_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportCard" ADD CONSTRAINT "ReportCard_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportCard" ADD CONSTRAINT "ReportCard_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportCard" ADD CONSTRAINT "ReportCard_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportCard" ADD CONSTRAINT "ReportCard_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Period" ADD CONSTRAINT "Period_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_schoolId_periodId_fkey" FOREIGN KEY ("schoolId", "periodId") REFERENCES "Period"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_schoolId_courseId_fkey" FOREIGN KEY ("schoolId", "courseId") REFERENCES "Course"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Exam" ADD CONSTRAINT "Exam_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Exam" ADD CONSTRAINT "Exam_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Exam" ADD CONSTRAINT "Exam_schoolId_courseId_fkey" FOREIGN KEY ("schoolId", "courseId") REFERENCES "Course"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Row-level security and rights, as for every school-owned table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['AttendanceRules','Closure','Register','RegisterMark','AbsenceNote','StaffDay','GradingRules','BankComment','Result','ResultSheet','ClassReport','ReportCard','Period','Lesson','Exam'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO hankra_app', t);
  END LOOP;
END $$;

ALTER TABLE "Result" ADD CONSTRAINT "Result_scores" CHECK ("classScore" BETWEEN 0 AND 100 AND "examScore" BETWEEN 0 AND 100);
ALTER TABLE "Closure" ADD CONSTRAINT "Closure_dates" CHECK ("startsOn" <= "endsOn");
ALTER TABLE "AbsenceNote" ADD CONSTRAINT "AbsenceNote_dates" CHECK ("startsOn" <= "endsOn");
ALTER TABLE "StaffDay" ADD CONSTRAINT "StaffDay_times" CHECK (("outAt" IS NULL OR "outAt" >= "inAt") AND ("away" IS NULL OR "inAt" IS NULL));
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_what" CHECK ("courseId" IS NOT NULL OR "label" IS NOT NULL);
ALTER TABLE "GradingRules" ADD CONSTRAINT "GradingRules_weight" CHECK ("classWeight" BETWEEN 0 AND 100);
