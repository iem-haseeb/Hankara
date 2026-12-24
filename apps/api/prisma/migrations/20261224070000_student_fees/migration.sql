-- CreateEnum
CREATE TYPE "FeeKind" AS ENUM ('PREVIOUS', 'FEES', 'EXTRA', 'PENALTY', 'DISCOUNT', 'PAYMENT');

-- CreateEnum
CREATE TYPE "PayMethod" AS ENUM ('CASH', 'MOMO', 'BANK', 'CHEQUE');

-- CreateTable
CREATE TABLE "FeeEntry" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "kind" "FeeKind" NOT NULL,
    "label" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "on" DATE NOT NULL,
    "note" TEXT,
    "method" "PayMethod",
    "reference" TEXT,
    "payer" TEXT,
    "receiptNo" INTEGER,
    "recordedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMPTZ,
    "cancelledBy" TEXT,
    "cancelledWhy" TEXT,

    CONSTRAINT "FeeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FeeEntry_studentId_on_idx" ON "FeeEntry"("studentId", "on");

-- CreateIndex
CREATE UNIQUE INDEX "FeeEntry_schoolId_receiptNo_key" ON "FeeEntry"("schoolId", "receiptNo");

-- AddForeignKey
ALTER TABLE "FeeEntry" ADD CONSTRAINT "FeeEntry_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeeEntry" ADD CONSTRAINT "FeeEntry_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeeEntry" ADD CONSTRAINT "FeeEntry_schoolId_termId_fkey" FOREIGN KEY ("schoolId", "termId") REFERENCES "Term"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Money is never deleted, and only the cancelling of a line can be written later.
ALTER TABLE "FeeEntry" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FeeEntry" USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id());
GRANT SELECT, INSERT ON "FeeEntry" TO hankra_app;
GRANT UPDATE ("cancelledAt", "cancelledBy", "cancelledWhy") ON "FeeEntry" TO hankra_app;
ALTER TABLE "FeeEntry" ADD CONSTRAINT "FeeEntry_amount" CHECK ("amount" > 0);
ALTER TABLE "FeeEntry" ADD CONSTRAINT "FeeEntry_payment" CHECK (("kind" = 'PAYMENT') = ("method" IS NOT NULL) AND ("kind" = 'PAYMENT') = ("receiptNo" IS NOT NULL));
