-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('CHOICE', 'TRUE_FALSE', 'SHORT');

-- CreateEnum
CREATE TYPE "ActivityKind" AS ENUM ('CLUB', 'SPORT', 'TRIP', 'EVENT', 'PERMISSION');

-- CreateEnum
CREATE TYPE "ReplyStatus" AS ENUM ('ASKED', 'YES', 'NO');

-- AlterEnum
ALTER TYPE "LearningKind" ADD VALUE 'QUIZ';

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'STUDENT';

-- AlterTable
ALTER TABLE "PersonProfile" ADD COLUMN     "bloodGroup" TEXT,
ADD COLUMN     "medicalNote" TEXT;

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "accountId" UUID;

-- AlterTable
ALTER TABLE "StudentMedical" ADD COLUMN     "genotype" TEXT;

-- AlterTable
ALTER TABLE "Submission" ADD COLUMN     "answers" JSONB;

-- CreateTable
CREATE TABLE "QuizQuestion" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "type" "QuestionType" NOT NULL,
    "text" TEXT NOT NULL,
    "options" TEXT[],
    "answers" TEXT[],
    "points" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "QuizQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "link" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Activity" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "kind" "ActivityKind" NOT NULL,
    "name" TEXT NOT NULL,
    "details" TEXT,
    "place" TEXT,
    "timetable" TEXT,
    "startsOn" DATE,
    "endsOn" DATE,
    "replyBy" DATE,
    "capacity" INTEGER,
    "askAll" BOOLEAN NOT NULL DEFAULT false,
    "leaderId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changedAt" TIMESTAMPTZ,
    "closedAt" TIMESTAMPTZ,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityClass" (
    "schoolId" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "classId" UUID NOT NULL,

    CONSTRAINT "ActivityClass_pkey" PRIMARY KEY ("activityId","classId")
);

-- CreateTable
CREATE TABLE "ActivityReply" (
    "schoolId" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "status" "ReplyStatus" NOT NULL,
    "note" TEXT,
    "by" TEXT NOT NULL,
    "onPaper" BOOLEAN NOT NULL DEFAULT false,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityReply_pkey" PRIMARY KEY ("activityId","studentId")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "studentId" UUID,
    "membershipId" UUID,
    "type" TEXT NOT NULL,
    "title" TEXT,
    "issuedOn" DATE,
    "expiresOn" DATE,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "bytes" BYTEA,
    "storageKey" TEXT,
    "uploadedById" UUID NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QuizQuestion_itemId_position_key" ON "QuizQuestion"("itemId", "position");

-- CreateIndex
CREATE INDEX "Notification_membershipId_id_idx" ON "Notification"("membershipId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Activity_schoolId_id_key" ON "Activity"("schoolId", "id");

-- CreateIndex
CREATE INDEX "ActivityReply_studentId_idx" ON "ActivityReply"("studentId");

-- CreateIndex
CREATE INDEX "Document_studentId_idx" ON "Document"("studentId");

-- CreateIndex
CREATE INDEX "Document_membershipId_idx" ON "Document"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "Student_schoolId_accountId_key" ON "Student"("schoolId", "accountId");

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_schoolId_accountId_fkey" FOREIGN KEY ("schoolId", "accountId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuizQuestion" ADD CONSTRAINT "QuizQuestion_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuizQuestion" ADD CONSTRAINT "QuizQuestion_schoolId_itemId_fkey" FOREIGN KEY ("schoolId", "itemId") REFERENCES "LearningItem"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_schoolId_leaderId_fkey" FOREIGN KEY ("schoolId", "leaderId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityClass" ADD CONSTRAINT "ActivityClass_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityClass" ADD CONSTRAINT "ActivityClass_schoolId_activityId_fkey" FOREIGN KEY ("schoolId", "activityId") REFERENCES "Activity"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityClass" ADD CONSTRAINT "ActivityClass_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityReply" ADD CONSTRAINT "ActivityReply_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityReply" ADD CONSTRAINT "ActivityReply_schoolId_activityId_fkey" FOREIGN KEY ("schoolId", "activityId") REFERENCES "Activity"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityReply" ADD CONSTRAINT "ActivityReply_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Row-level security and rights, as for every school-owned table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['QuizQuestion','Notification','Activity','ActivityClass','ActivityReply','Document'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON "QuizQuestion", "Notification", "Activity", "ActivityClass", "ActivityReply", "Document" TO hankra_app;

ALTER TABLE "Document" ADD CONSTRAINT "Document_stored" CHECK (("bytes" IS NULL) <> ("storageKey" IS NULL));
ALTER TABLE "Document" ADD CONSTRAINT "Document_owner" CHECK (("studentId" IS NULL) <> ("membershipId" IS NULL));

-- Blood groups become a fixed list. A sickle-cell genotype written there moves to its own field, and anything else unclear moves to the notes, so nothing is lost.
UPDATE "StudentMedical" SET "genotype" = upper(trim("bloodGroup")), "bloodGroup" = NULL WHERE upper(trim("bloodGroup")) IN ('AA','AS','SS','AC','SC','CC');
UPDATE "StudentMedical" SET "bloodGroup" = upper(replace("bloodGroup", ' ', '')) WHERE "bloodGroup" IS NOT NULL;
UPDATE "StudentMedical" SET "notes" = concat_ws(E'\n', "notes", 'Blood group as first written: ' || "bloodGroup"), "bloodGroup" = NULL WHERE "bloodGroup" NOT IN ('A+','A-','B+','B-','AB+','AB-','O+','O-');
ALTER TABLE "StudentMedical" ADD CONSTRAINT "StudentMedical_blood" CHECK ("bloodGroup" IN ('A+','A-','B+','B-','AB+','AB-','O+','O-'));
ALTER TABLE "StudentMedical" ADD CONSTRAINT "StudentMedical_genotype" CHECK ("genotype" IN ('AA','AS','SS','AC','SC','CC'));
ALTER TABLE "PersonProfile" ADD CONSTRAINT "PersonProfile_blood" CHECK ("bloodGroup" IN ('A+','A-','B+','B-','AB+','AB-','O+','O-'));
