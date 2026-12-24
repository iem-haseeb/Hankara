-- CreateEnum
CREATE TYPE "MfaMethod" AS ENUM ('APP', 'EMAIL');

-- CreateEnum
CREATE TYPE "AssetKind" AS ENUM ('LOGO', 'ICON');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mfaMethod" "MfaMethod" NOT NULL DEFAULT 'APP',
ADD COLUMN     "mfaPendingSecret" TEXT;

-- CreateTable
CREATE TABLE "EmailCode" (
    "userId" UUID NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "EmailCode_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "TrustedDevice" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrustedDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchoolBranding" (
    "schoolId" UUID NOT NULL,
    "appName" TEXT NOT NULL DEFAULT 'Hankra',
    "tagline" TEXT,
    "loginMessage" TEXT,
    "primaryColor" TEXT NOT NULL DEFAULT '#1e4a38',
    "accentColor" TEXT NOT NULL DEFAULT '#e2a93b',
    "supportEmail" TEXT,
    "supportPhone" TEXT,
    "customDomain" TEXT,
    "showPoweredBy" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "SchoolBranding_pkey" PRIMARY KEY ("schoolId")
);

-- CreateTable
CREATE TABLE "BrandAsset" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "kind" "AssetKind" NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,

    CONSTRAINT "BrandAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityPolicy" (
    "schoolId" UUID NOT NULL,
    "privilegedIdleMinutes" INTEGER NOT NULL DEFAULT 30,
    "privilegedSessionHours" INTEGER NOT NULL DEFAULT 12,
    "standardSessionDays" INTEGER NOT NULL DEFAULT 30,
    "trustedDeviceDays" INTEGER NOT NULL DEFAULT 14,
    "allowEmailCodes" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "SecurityPolicy_pkey" PRIMARY KEY ("schoolId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TrustedDevice_tokenHash_key" ON "TrustedDevice"("tokenHash");

-- CreateIndex
CREATE INDEX "TrustedDevice_userId_idx" ON "TrustedDevice"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "SchoolBranding_customDomain_key" ON "SchoolBranding"("customDomain");

-- CreateIndex
CREATE UNIQUE INDEX "BrandAsset_schoolId_kind_key" ON "BrandAsset"("schoolId", "kind");

-- AddForeignKey
ALTER TABLE "EmailCode" ADD CONSTRAINT "EmailCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrustedDevice" ADD CONSTRAINT "TrustedDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolBranding" ADD CONSTRAINT "SchoolBranding_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandAsset" ADD CONSTRAINT "BrandAsset_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecurityPolicy" ADD CONSTRAINT "SecurityPolicy_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Row-level security. Platform scope is used for public sign-in pages (read) and custom domains (write).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['SchoolBranding','BrandAsset','SecurityPolicy'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
  END LOOP;
END $$;
CREATE POLICY platform ON "SchoolBranding" USING (app_is_platform()) WITH CHECK (app_is_platform());
CREATE POLICY platform_read ON "BrandAsset" FOR SELECT USING (app_is_platform());
-- A person's sign-in rules come from every school they belong to.
CREATE POLICY own ON "SecurityPolicy" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "Membership" m WHERE m."schoolId" = "SecurityPolicy"."schoolId" AND m."userId" = app_user_id()));

GRANT SELECT, INSERT, UPDATE ON "SchoolBranding", "BrandAsset", "SecurityPolicy", "EmailCode", "TrustedDevice" TO hankra_app;
GRANT DELETE ON "BrandAsset", "EmailCode", "TrustedDevice" TO hankra_app;
