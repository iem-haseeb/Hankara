-- CreateEnum
CREATE TYPE "RequestKind" AS ENUM ('ABSENCE', 'EARLY_PICKUP', 'OTHER_COLLECTOR', 'DOCUMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('WAITING', 'APPROVED', 'DECLINED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "BusRun" AS ENUM ('MORNING', 'AFTERNOON');

-- CreateEnum
CREATE TYPE "RideStatus" AS ENUM ('WAITING', 'ABOARD', 'DELIVERED', 'MISSED', 'RETURNED');

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'TIMETABLE_OFFICER';

-- AlterTable
ALTER TABLE "GradingRules" ADD COLUMN     "showAverage" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "LearningFile" ADD COLUMN     "activityId" UUID,
ADD COLUMN     "requestId" UUID,
ADD COLUMN     "studentId" UUID;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "urgent" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ReportCard" ADD COLUMN     "seenAt" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "ActivitySeen" (
    "schoolId" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivitySeen_pkey" PRIMARY KEY ("activityId","membershipId")
);

-- CreateTable
CREATE TABLE "FamilyRequest" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "kind" "RequestKind" NOT NULL,
    "details" TEXT NOT NULL,
    "startsOn" DATE,
    "endsOn" DATE,
    "atTime" TEXT,
    "status" "RequestStatus" NOT NULL DEFAULT 'WAITING',
    "sentById" UUID NOT NULL,
    "sentBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenAt" TIMESTAMPTZ,
    "seenBy" TEXT,
    "answeredAt" TIMESTAMPTZ,
    "answeredBy" TEXT,
    "answer" TEXT,
    "answerSeenAt" TIMESTAMPTZ,

    CONSTRAINT "FamilyRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimetableChange" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "by" TEXT NOT NULL,
    "note" TEXT,
    "changes" JSONB NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimetableChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vehicle" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "registration" TEXT NOT NULL,
    "seats" INTEGER NOT NULL,
    "roadworthyTo" DATE,
    "insuredTo" DATE,
    "nextServiceOn" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusRoute" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "vehicleId" UUID,
    "driverId" UUID,
    "escortId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "BusRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusStop" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "gps" TEXT,
    "position" INTEGER NOT NULL,
    "morningAt" TEXT,
    "afternoonAt" TEXT,

    CONSTRAINT "BusStop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusRider" (
    "studentId" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "stopId" UUID NOT NULL,
    "morning" BOOLEAN NOT NULL DEFAULT true,
    "afternoon" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "BusRider_pkey" PRIMARY KEY ("studentId")
);

-- CreateTable
CREATE TABLE "BusDayOff" (
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "run" "BusRun" NOT NULL,
    "by" TEXT NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusDayOff_pkey" PRIMARY KEY ("studentId","date","run")
);

-- CreateTable
CREATE TABLE "BusTrip" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "run" "BusRun" NOT NULL,
    "startedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedBy" TEXT NOT NULL,
    "delayMinutes" INTEGER,
    "delayWhy" TEXT,
    "delayAt" TIMESTAMPTZ,
    "problem" TEXT,
    "problemAt" TIMESTAMPTZ,
    "closedAt" TIMESTAMPTZ,
    "closedBy" TEXT,
    "warnedAt" TIMESTAMPTZ,

    CONSTRAINT "BusTrip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusRide" (
    "schoolId" UUID NOT NULL,
    "tripId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "stop" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "dueAt" TEXT,
    "status" "RideStatus" NOT NULL DEFAULT 'WAITING',
    "aboardAt" TIMESTAMPTZ,
    "doneAt" TIMESTAMPTZ,
    "handedTo" TEXT,
    "by" TEXT,

    CONSTRAINT "BusRide_pkey" PRIMARY KEY ("tripId","studentId")
);

-- CreateIndex
CREATE INDEX "FamilyRequest_studentId_idx" ON "FamilyRequest"("studentId");

-- CreateIndex
CREATE INDEX "FamilyRequest_schoolId_status_idx" ON "FamilyRequest"("schoolId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FamilyRequest_schoolId_id_key" ON "FamilyRequest"("schoolId", "id");

-- CreateIndex
CREATE INDEX "TimetableChange_classId_id_idx" ON "TimetableChange"("classId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_schoolId_registration_key" ON "Vehicle"("schoolId", "registration");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_schoolId_id_key" ON "Vehicle"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "BusRoute_schoolId_name_key" ON "BusRoute"("schoolId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "BusRoute_schoolId_id_key" ON "BusRoute"("schoolId", "id");

-- CreateIndex
CREATE INDEX "BusStop_routeId_idx" ON "BusStop"("routeId");

-- CreateIndex
CREATE UNIQUE INDEX "BusStop_schoolId_id_key" ON "BusStop"("schoolId", "id");

-- CreateIndex
CREATE INDEX "BusRider_routeId_idx" ON "BusRider"("routeId");

-- CreateIndex
CREATE UNIQUE INDEX "BusRider_schoolId_studentId_key" ON "BusRider"("schoolId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "BusTrip_routeId_date_run_key" ON "BusTrip"("routeId", "date", "run");

-- CreateIndex
CREATE UNIQUE INDEX "BusTrip_schoolId_id_key" ON "BusTrip"("schoolId", "id");

-- CreateIndex
CREATE INDEX "BusRide_studentId_idx" ON "BusRide"("studentId");

-- CreateIndex
CREATE INDEX "LearningFile_activityId_idx" ON "LearningFile"("activityId");

-- CreateIndex
CREATE INDEX "LearningFile_requestId_idx" ON "LearningFile"("requestId");

-- AddForeignKey
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_schoolId_activityId_fkey" FOREIGN KEY ("schoolId", "activityId") REFERENCES "Activity"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_schoolId_requestId_fkey" FOREIGN KEY ("schoolId", "requestId") REFERENCES "FamilyRequest"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivitySeen" ADD CONSTRAINT "ActivitySeen_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivitySeen" ADD CONSTRAINT "ActivitySeen_schoolId_activityId_fkey" FOREIGN KEY ("schoolId", "activityId") REFERENCES "Activity"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivitySeen" ADD CONSTRAINT "ActivitySeen_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyRequest" ADD CONSTRAINT "FamilyRequest_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyRequest" ADD CONSTRAINT "FamilyRequest_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableChange" ADD CONSTRAINT "TimetableChange_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableChange" ADD CONSTRAINT "TimetableChange_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRoute" ADD CONSTRAINT "BusRoute_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRoute" ADD CONSTRAINT "BusRoute_schoolId_vehicleId_fkey" FOREIGN KEY ("schoolId", "vehicleId") REFERENCES "Vehicle"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRoute" ADD CONSTRAINT "BusRoute_schoolId_driverId_fkey" FOREIGN KEY ("schoolId", "driverId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRoute" ADD CONSTRAINT "BusRoute_schoolId_escortId_fkey" FOREIGN KEY ("schoolId", "escortId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusStop" ADD CONSTRAINT "BusStop_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusStop" ADD CONSTRAINT "BusStop_schoolId_routeId_fkey" FOREIGN KEY ("schoolId", "routeId") REFERENCES "BusRoute"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRider" ADD CONSTRAINT "BusRider_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRider" ADD CONSTRAINT "BusRider_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRider" ADD CONSTRAINT "BusRider_schoolId_routeId_fkey" FOREIGN KEY ("schoolId", "routeId") REFERENCES "BusRoute"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRider" ADD CONSTRAINT "BusRider_schoolId_stopId_fkey" FOREIGN KEY ("schoolId", "stopId") REFERENCES "BusStop"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusDayOff" ADD CONSTRAINT "BusDayOff_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusDayOff" ADD CONSTRAINT "BusDayOff_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusTrip" ADD CONSTRAINT "BusTrip_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusTrip" ADD CONSTRAINT "BusTrip_schoolId_routeId_fkey" FOREIGN KEY ("schoolId", "routeId") REFERENCES "BusRoute"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRide" ADD CONSTRAINT "BusRide_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRide" ADD CONSTRAINT "BusRide_schoolId_tripId_fkey" FOREIGN KEY ("schoolId", "tripId") REFERENCES "BusTrip"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusRide" ADD CONSTRAINT "BusRide_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One school never sees another's.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ActivitySeen', 'FamilyRequest', 'TimetableChange', 'Vehicle', 'BusRoute', 'BusStop', 'BusRider', 'BusDayOff', 'BusTrip', 'BusRide'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, DELETE ON "ActivitySeen" TO hankra_app;
GRANT SELECT, INSERT, UPDATE ON "FamilyRequest", "Vehicle", "BusRoute", "BusTrip" TO hankra_app;
GRANT SELECT, INSERT ON "TimetableChange" TO hankra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "BusStop", "BusRider", "BusDayOff", "BusRide" TO hankra_app;
-- A file belongs to exactly one thing. Only an answer to an activity also names a student.
ALTER TABLE "LearningFile" DROP CONSTRAINT "LearningFile_owner";
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_owner" CHECK (num_nonnulls("itemId", "submissionId", "activityId", "requestId") = 1 AND ("studentId" IS NULL OR "activityId" IS NOT NULL));
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_seats" CHECK ("seats" BETWEEN 1 AND 200);
ALTER TABLE "BusRider" ADD CONSTRAINT "BusRider_run" CHECK ("morning" OR "afternoon");
