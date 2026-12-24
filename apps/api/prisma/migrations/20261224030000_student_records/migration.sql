-- CreateEnum
CREATE TYPE "Sex" AS ENUM ('FEMALE', 'MALE');

-- CreateEnum
CREATE TYPE "StudentStatus" AS ENUM ('ACTIVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED');

-- CreateEnum
CREATE TYPE "StudentEventType" AS ENUM ('ADMITTED', 'CLASS_CHANGED', 'PROMOTED', 'REPEATED', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED', 'RETURNED');

-- AlterTable
ALTER TABLE "School" ADD COLUMN     "admissionDigits" INTEGER NOT NULL DEFAULT 4,
ADD COLUMN     "admissionNext" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "admissionPrefix" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "address" TEXT,
ADD COLUMN     "admittedOn" DATE,
ADD COLUMN     "dateOfBirth" DATE,
ADD COLUMN     "ghanaPostGps" TEXT,
ADD COLUMN     "leftOn" DATE,
ADD COLUMN     "preferredName" TEXT,
ADD COLUMN     "previousSchool" TEXT,
ADD COLUMN     "sex" "Sex",
ADD COLUMN     "status" "StudentStatus" NOT NULL DEFAULT 'ACTIVE';

-- CreateTable
CREATE TABLE "Contact" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT,
    "altPhone" TEXT,
    "email" TEXT,

    CONSTRAINT "Contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentContact" (
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "relationship" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "livesWith" BOOLEAN NOT NULL DEFAULT false,
    "isEmergency" BOOLEAN NOT NULL DEFAULT false,
    "mayCollect" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "StudentContact_pkey" PRIMARY KEY ("studentId","contactId")
);

-- CreateTable
CREATE TABLE "StudentMedical" (
    "studentId" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "bloodGroup" TEXT,
    "allergies" TEXT,
    "conditions" TEXT,
    "medication" TEXT,
    "dietaryNeeds" TEXT,
    "immunisations" TEXT,
    "doctorName" TEXT,
    "doctorPhone" TEXT,
    "notes" TEXT,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "StudentMedical_pkey" PRIMARY KEY ("studentId")
);

-- CreateTable
CREATE TABLE "StudentPhoto" (
    "id" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" BYTEA,
    "storageKey" TEXT,

    CONSTRAINT "StudentPhoto_pkey" PRIMARY KEY ("studentId")
);

-- CreateTable
CREATE TABLE "StudentEvent" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "type" "StudentEventType" NOT NULL,
    "on" DATE NOT NULL,
    "yearId" UUID,
    "fromClassId" UUID,
    "toClassId" UUID,
    "note" TEXT,
    "actorName" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Contact_schoolId_phone_idx" ON "Contact"("schoolId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "Contact_schoolId_id_key" ON "Contact"("schoolId", "id");

-- CreateIndex
CREATE INDEX "StudentContact_contactId_idx" ON "StudentContact"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentMedical_schoolId_studentId_key" ON "StudentMedical"("schoolId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentPhoto_id_key" ON "StudentPhoto"("id");

-- CreateIndex
CREATE UNIQUE INDEX "StudentPhoto_schoolId_studentId_key" ON "StudentPhoto"("schoolId", "studentId");

-- CreateIndex
CREATE INDEX "StudentEvent_studentId_on_idx" ON "StudentEvent"("studentId", "on");

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentContact" ADD CONSTRAINT "StudentContact_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentContact" ADD CONSTRAINT "StudentContact_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentContact" ADD CONSTRAINT "StudentContact_schoolId_contactId_fkey" FOREIGN KEY ("schoolId", "contactId") REFERENCES "Contact"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentMedical" ADD CONSTRAINT "StudentMedical_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentMedical" ADD CONSTRAINT "StudentMedical_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPhoto" ADD CONSTRAINT "StudentPhoto_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPhoto" ADD CONSTRAINT "StudentPhoto_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEvent" ADD CONSTRAINT "StudentEvent_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEvent" ADD CONSTRAINT "StudentEvent_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEvent" ADD CONSTRAINT "StudentEvent_schoolId_yearId_fkey" FOREIGN KEY ("schoolId", "yearId") REFERENCES "AcademicYear"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEvent" ADD CONSTRAINT "StudentEvent_schoolId_fromClassId_fkey" FOREIGN KEY ("schoolId", "fromClassId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEvent" ADD CONSTRAINT "StudentEvent_schoolId_toClassId_fkey" FOREIGN KEY ("schoolId", "toClassId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Row-level security and rights, as for every school-owned table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Contact','StudentContact','StudentMedical','StudentPhoto','StudentEvent'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON "Contact", "StudentContact", "StudentPhoto" TO hankra_app;
GRANT SELECT, INSERT, UPDATE ON "StudentMedical" TO hankra_app;
GRANT SELECT, INSERT ON "StudentEvent" TO hankra_app; -- History is never rewritten.

ALTER TABLE "StudentPhoto" ADD CONSTRAINT "StudentPhoto_stored" CHECK (("bytes" IS NULL) <> ("storageKey" IS NULL));
-- A student who has left is in no class, so teachers lose sight of them and class sizes stay right.
ALTER TABLE "Student" ADD CONSTRAINT "Student_left" CHECK (
  ("status" = 'ACTIVE' AND "leftOn" IS NULL) OR ("status" <> 'ACTIVE' AND "leftOn" IS NOT NULL AND "classId" IS NULL));
-- Nobody is moved up twice for the same year, even if two people press the button together.
CREATE UNIQUE INDEX "StudentEvent_one_move_up" ON "StudentEvent" ("studentId", "yearId") WHERE "type" IN ('PROMOTED', 'REPEATED');

UPDATE "Student" SET "admittedOn" = ("createdAt" AT TIME ZONE 'UTC')::date WHERE "admittedOn" IS NULL;
