-- CreateEnum
CREATE TYPE "LearningKind" AS ENUM ('LESSON', 'HOMEWORK');

-- CreateTable
CREATE TABLE "PersonProfile" (
    "membershipId" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "altPhone" TEXT,
    "address" TEXT,
    "ghanaPostGps" TEXT,
    "dateOfBirth" DATE,
    "sex" "Sex",
    "emergencyName" TEXT,
    "emergencyRelationship" TEXT,
    "emergencyPhone" TEXT,
    "about" TEXT,

    CONSTRAINT "PersonProfile_pkey" PRIMARY KEY ("membershipId")
);

-- CreateTable
CREATE TABLE "StaffRecord" (
    "membershipId" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "staffNo" TEXT,
    "jobTitle" TEXT,
    "departmentId" UUID,
    "startedOn" DATE,
    "qualifications" TEXT,
    "ntcNumber" TEXT,
    "ntcExpiresOn" DATE,
    "licenceNumber" TEXT,
    "licenceClass" TEXT,
    "licenceExpiresOn" DATE,
    "policeCheckOn" DATE,
    "firstAidExpiresOn" DATE,
    "foodCertExpiresOn" DATE,

    CONSTRAINT "StaffRecord_pkey" PRIMARY KEY ("membershipId")
);

-- CreateTable
CREATE TABLE "PersonPhoto" (
    "id" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" BYTEA,
    "storageKey" TEXT,

    CONSTRAINT "PersonPhoto_pkey" PRIMARY KEY ("membershipId")
);

-- CreateTable
CREATE TABLE "Course" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "teacherId" UUID,

    CONSTRAINT "Course_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LearningItem" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "kind" "LearningKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "dueOn" DATE,
    "maxMark" INTEGER,
    "publishedAt" TIMESTAMPTZ,
    "authorName" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LearningItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Submission" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "text" TEXT,
    "submittedAt" TIMESTAMPTZ,
    "submittedBy" TEXT,
    "mark" DOUBLE PRECISION,
    "feedback" TEXT,
    "markedAt" TIMESTAMPTZ,
    "markedBy" TEXT,

    CONSTRAINT "Submission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LearningFile" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "itemId" UUID,
    "submissionId" UUID,
    "name" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "bytes" BYTEA,
    "storageKey" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LearningFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItemSeen" (
    "schoolId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "seenAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ItemSeen_pkey" PRIMARY KEY ("itemId","membershipId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PersonProfile_schoolId_membershipId_key" ON "PersonProfile"("schoolId", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "StaffRecord_schoolId_membershipId_key" ON "StaffRecord"("schoolId", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "StaffRecord_schoolId_staffNo_key" ON "StaffRecord"("schoolId", "staffNo");

-- CreateIndex
CREATE UNIQUE INDEX "PersonPhoto_id_key" ON "PersonPhoto"("id");

-- CreateIndex
CREATE UNIQUE INDEX "PersonPhoto_schoolId_membershipId_key" ON "PersonPhoto"("schoolId", "membershipId");

-- CreateIndex
CREATE INDEX "Course_teacherId_idx" ON "Course"("teacherId");

-- CreateIndex
CREATE UNIQUE INDEX "Course_classId_subjectId_key" ON "Course"("classId", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "Course_schoolId_id_key" ON "Course"("schoolId", "id");

-- CreateIndex
CREATE INDEX "LearningItem_courseId_termId_idx" ON "LearningItem"("courseId", "termId");

-- CreateIndex
CREATE UNIQUE INDEX "LearningItem_schoolId_id_key" ON "LearningItem"("schoolId", "id");

-- CreateIndex
CREATE INDEX "Submission_studentId_idx" ON "Submission"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "Submission_itemId_studentId_key" ON "Submission"("itemId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "Submission_schoolId_id_key" ON "Submission"("schoolId", "id");

-- CreateIndex
CREATE INDEX "LearningFile_itemId_idx" ON "LearningFile"("itemId");

-- CreateIndex
CREATE INDEX "LearningFile_submissionId_idx" ON "LearningFile"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "Department_schoolId_id_key" ON "Department"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_schoolId_id_key" ON "Subject"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Term_schoolId_id_key" ON "Term"("schoolId", "id");

-- AddForeignKey
ALTER TABLE "PersonProfile" ADD CONSTRAINT "PersonProfile_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonProfile" ADD CONSTRAINT "PersonProfile_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffRecord" ADD CONSTRAINT "StaffRecord_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffRecord" ADD CONSTRAINT "StaffRecord_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffRecord" ADD CONSTRAINT "StaffRecord_schoolId_departmentId_fkey" FOREIGN KEY ("schoolId", "departmentId") REFERENCES "Department"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonPhoto" ADD CONSTRAINT "PersonPhoto_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonPhoto" ADD CONSTRAINT "PersonPhoto_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_schoolId_subjectId_fkey" FOREIGN KEY ("schoolId", "subjectId") REFERENCES "Subject"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_schoolId_teacherId_fkey" FOREIGN KEY ("schoolId", "teacherId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningItem" ADD CONSTRAINT "LearningItem_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningItem" ADD CONSTRAINT "LearningItem_schoolId_courseId_fkey" FOREIGN KEY ("schoolId", "courseId") REFERENCES "Course"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningItem" ADD CONSTRAINT "LearningItem_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_schoolId_itemId_fkey" FOREIGN KEY ("schoolId", "itemId") REFERENCES "LearningItem"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_schoolId_itemId_fkey" FOREIGN KEY ("schoolId", "itemId") REFERENCES "LearningItem"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_schoolId_submissionId_fkey" FOREIGN KEY ("schoolId", "submissionId") REFERENCES "Submission"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemSeen" ADD CONSTRAINT "ItemSeen_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemSeen" ADD CONSTRAINT "ItemSeen_schoolId_itemId_fkey" FOREIGN KEY ("schoolId", "itemId") REFERENCES "LearningItem"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemSeen" ADD CONSTRAINT "ItemSeen_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Row-level security and rights, as for every school-owned table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['PersonProfile','StaffRecord','PersonPhoto','Course','LearningItem','LearningFile','Submission','ItemSeen'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON "PersonProfile", "StaffRecord" TO hankra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "PersonPhoto", "Course", "LearningItem", "LearningFile", "Submission", "ItemSeen" TO hankra_app;

ALTER TABLE "PersonPhoto" ADD CONSTRAINT "PersonPhoto_stored" CHECK (("bytes" IS NULL) <> ("storageKey" IS NULL));
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_stored" CHECK (("bytes" IS NULL) <> ("storageKey" IS NULL));
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_owner" CHECK (("itemId" IS NULL) <> ("submissionId" IS NULL));
