-- Row-level security. The API sets these per transaction (see src/db/db.service.ts):
--   app.school_id  the school being worked in
--   app.user_id    the signed-in person, only to find their own memberships
--   app.platform   'on' for platform administrators managing the list of schools
-- With none set, every school-owned table looks empty.

CREATE FUNCTION app_school_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.school_id', true), '')::uuid $$;
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE FUNCTION app_is_platform() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('app.platform', true), '') = 'on' $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['AcademicYear','Term','SchoolClass','Subject','Department','ClassTeacher','Student','GuardianLink'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
  END LOOP;
END $$;

ALTER TABLE "Membership" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "Membership" USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id());
CREATE POLICY own ON "Membership" FOR SELECT USING ("userId" = app_user_id());

ALTER TABLE "School" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON "School" FOR SELECT USING (id = app_school_id());
CREATE POLICY tenant_update ON "School" FOR UPDATE USING (id = app_school_id()) WITH CHECK (id = app_school_id());
CREATE POLICY own ON "School" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "Membership" m WHERE m."schoolId" = "School".id AND m."userId" = app_user_id()));
CREATE POLICY platform ON "School" USING (app_is_platform()) WITH CHECK (app_is_platform());

ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON "AuditLog" FOR SELECT USING ("schoolId" = app_school_id());
CREATE POLICY append ON "AuditLog" FOR INSERT WITH CHECK ("schoolId" = app_school_id() OR "schoolId" IS NULL);

-- Only one current year and one current term per school.
CREATE UNIQUE INDEX "AcademicYear_one_current" ON "AcademicYear" ("schoolId") WHERE "isCurrent";
CREATE UNIQUE INDEX "Term_one_current" ON "Term" ("schoolId") WHERE "isCurrent";
ALTER TABLE "AcademicYear" ADD CONSTRAINT "AcademicYear_dates" CHECK ("startsOn" < "endsOn");
ALTER TABLE "Term" ADD CONSTRAINT "Term_dates" CHECK ("startsOn" < "endsOn");

-- Runtime role: least privilege. Later migrations must grant access to their own tables.
GRANT USAGE ON SCHEMA public TO hankra_app;
GRANT SELECT, INSERT, UPDATE ON "User", "Session", "AuthToken", "RecoveryCode", "School", "Membership",
  "AcademicYear", "Term", "SchoolClass", "Subject", "Department", "ClassTeacher", "Student", "GuardianLink" TO hankra_app;
GRANT DELETE ON "Session", "AuthToken", "RecoveryCode", "ClassTeacher", "GuardianLink" TO hankra_app;
GRANT SELECT, INSERT ON "AuditLog" TO hankra_app;
