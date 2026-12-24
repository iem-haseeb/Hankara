-- CreateEnum
CREATE TYPE "Audience" AS ENUM ('ALL', 'CLASSES', 'STUDENTS');

-- CreateEnum
CREATE TYPE "VoucherStatus" AS ENUM ('WAITING', 'APPROVED', 'DECLINED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockKind" AS ENUM ('STATIONERY', 'TEXTBOOK', 'UNIFORM', 'CLEANING', 'FOOD', 'ASSET', 'OTHER');

-- CreateEnum
CREATE TYPE "MoveKind" AS ENUM ('RECEIVED', 'ISSUED', 'RETURNED', 'DAMAGED', 'MISSING', 'COUNTED');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('WAITING', 'ORDERED', 'RECEIVED', 'DECLINED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "curriculum" "Curriculum";

-- AlterTable
ALTER TABLE "GradingRules" ADD COLUMN     "curricula" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "LearningFile" ADD COLUMN     "announcementId" UUID,
ADD COLUMN     "voucherId" UUID;

-- CreateTable
CREATE TABLE "Announcement" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" "Audience" NOT NULL,
    "staffToo" BOOLEAN NOT NULL DEFAULT false,
    "expiresOn" DATE,
    "sentById" UUID NOT NULL,
    "sentBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changedAt" TIMESTAMPTZ,
    "withdrawnAt" TIMESTAMPTZ,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnouncementClass" (
    "schoolId" UUID NOT NULL,
    "announcementId" UUID NOT NULL,
    "classId" UUID NOT NULL,

    CONSTRAINT "AnnouncementClass_pkey" PRIMARY KEY ("announcementId","classId")
);

-- CreateTable
CREATE TABLE "AnnouncementStudent" (
    "schoolId" UUID NOT NULL,
    "announcementId" UUID NOT NULL,
    "studentId" UUID NOT NULL,

    CONSTRAINT "AnnouncementStudent_pkey" PRIMARY KEY ("announcementId","studentId")
);

-- CreateTable
CREATE TABLE "AnnouncementSeen" (
    "schoolId" UUID NOT NULL,
    "announcementId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnouncementSeen_pkey" PRIMARY KEY ("announcementId","membershipId")
);

-- CreateTable
CREATE TABLE "ExpenseCategory" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ExpenseCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Voucher" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "payee" TEXT NOT NULL,
    "payeeDetails" TEXT,
    "purpose" TEXT NOT NULL,
    "categoryId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "neededOn" DATE,
    "requestedById" UUID NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "VoucherStatus" NOT NULL DEFAULT 'WAITING',
    "decidedById" UUID,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ,
    "decision" TEXT,
    "paidOn" DATE,
    "method" "PayMethod",
    "reference" TEXT,
    "paidBy" TEXT,
    "paidAt" TIMESTAMPTZ,
    "cancelledBy" TEXT,
    "cancelledAt" TIMESTAMPTZ,
    "cancelledWhy" TEXT,

    CONSTRAINT "Voucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockItem" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "StockKind" NOT NULL,
    "unit" TEXT NOT NULL,
    "place" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "lowAt" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "StockItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMove" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "kind" "MoveKind" NOT NULL,
    "change" INTEGER NOT NULL,
    "left" INTEGER NOT NULL,
    "departmentId" UUID,
    "person" TEXT,
    "note" TEXT,
    "orderId" UUID,
    "by" TEXT NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMove_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Supplier" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "supplies" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "supplierId" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'WAITING',
    "note" TEXT,
    "askedById" UUID NOT NULL,
    "askedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ,
    "decision" TEXT,
    "closedBy" TEXT,
    "closedAt" TIMESTAMPTZ,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseLine" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "received" INTEGER NOT NULL DEFAULT 0,
    "price" INTEGER NOT NULL,

    CONSTRAINT "PurchaseLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Announcement_schoolId_id_key" ON "Announcement"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseCategory_schoolId_name_key" ON "ExpenseCategory"("schoolId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseCategory_schoolId_id_key" ON "ExpenseCategory"("schoolId", "id");

-- CreateIndex
CREATE INDEX "Voucher_schoolId_status_idx" ON "Voucher"("schoolId", "status");

-- CreateIndex
CREATE INDEX "Voucher_schoolId_paidOn_idx" ON "Voucher"("schoolId", "paidOn");

-- CreateIndex
CREATE UNIQUE INDEX "Voucher_schoolId_number_key" ON "Voucher"("schoolId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Voucher_schoolId_id_key" ON "Voucher"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "StockItem_schoolId_name_key" ON "StockItem"("schoolId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "StockItem_schoolId_id_key" ON "StockItem"("schoolId", "id");

-- CreateIndex
CREATE INDEX "StockMove_itemId_id_idx" ON "StockMove"("itemId", "id");

-- CreateIndex
CREATE INDEX "StockMove_schoolId_at_idx" ON "StockMove"("schoolId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_schoolId_name_key" ON "Supplier"("schoolId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_schoolId_id_key" ON "Supplier"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_schoolId_number_key" ON "PurchaseOrder"("schoolId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_schoolId_id_key" ON "PurchaseOrder"("schoolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseLine_orderId_itemId_key" ON "PurchaseLine"("orderId", "itemId");

-- CreateIndex
CREATE INDEX "LearningFile_announcementId_idx" ON "LearningFile"("announcementId");

-- CreateIndex
CREATE INDEX "LearningFile_voucherId_idx" ON "LearningFile"("voucherId");

-- AddForeignKey
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_schoolId_announcementId_fkey" FOREIGN KEY ("schoolId", "announcementId") REFERENCES "Announcement"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_schoolId_voucherId_fkey" FOREIGN KEY ("schoolId", "voucherId") REFERENCES "Voucher"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementClass" ADD CONSTRAINT "AnnouncementClass_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementClass" ADD CONSTRAINT "AnnouncementClass_schoolId_announcementId_fkey" FOREIGN KEY ("schoolId", "announcementId") REFERENCES "Announcement"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementClass" ADD CONSTRAINT "AnnouncementClass_schoolId_classId_fkey" FOREIGN KEY ("schoolId", "classId") REFERENCES "SchoolClass"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementStudent" ADD CONSTRAINT "AnnouncementStudent_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementStudent" ADD CONSTRAINT "AnnouncementStudent_schoolId_announcementId_fkey" FOREIGN KEY ("schoolId", "announcementId") REFERENCES "Announcement"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementStudent" ADD CONSTRAINT "AnnouncementStudent_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "Student"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementSeen" ADD CONSTRAINT "AnnouncementSeen_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementSeen" ADD CONSTRAINT "AnnouncementSeen_schoolId_announcementId_fkey" FOREIGN KEY ("schoolId", "announcementId") REFERENCES "Announcement"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementSeen" ADD CONSTRAINT "AnnouncementSeen_schoolId_membershipId_fkey" FOREIGN KEY ("schoolId", "membershipId") REFERENCES "Membership"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseCategory" ADD CONSTRAINT "ExpenseCategory_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_schoolId_categoryId_fkey" FOREIGN KEY ("schoolId", "categoryId") REFERENCES "ExpenseCategory"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockItem" ADD CONSTRAINT "StockItem_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_schoolId_itemId_fkey" FOREIGN KEY ("schoolId", "itemId") REFERENCES "StockItem"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_schoolId_departmentId_fkey" FOREIGN KEY ("schoolId", "departmentId") REFERENCES "Department"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_schoolId_orderId_fkey" FOREIGN KEY ("schoolId", "orderId") REFERENCES "PurchaseOrder"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_schoolId_supplierId_fkey" FOREIGN KEY ("schoolId", "supplierId") REFERENCES "Supplier"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseLine" ADD CONSTRAINT "PurchaseLine_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseLine" ADD CONSTRAINT "PurchaseLine_schoolId_orderId_fkey" FOREIGN KEY ("schoolId", "orderId") REFERENCES "PurchaseOrder"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseLine" ADD CONSTRAINT "PurchaseLine_schoolId_itemId_fkey" FOREIGN KEY ("schoolId", "itemId") REFERENCES "StockItem"("schoolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One school never sees another's.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['Announcement', 'AnnouncementClass', 'AnnouncementStudent', 'AnnouncementSeen', 'ExpenseCategory', 'Voucher', 'StockItem', 'StockMove', 'Supplier', 'PurchaseOrder', 'PurchaseLine'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING ("schoolId" = app_school_id()) WITH CHECK ("schoolId" = app_school_id())', t);
  END LOOP;
END $$;
-- Vouchers, orders and stock moves are never removed.
GRANT SELECT, INSERT, UPDATE ON "Announcement", "ExpenseCategory", "Voucher", "StockItem", "Supplier", "PurchaseOrder", "PurchaseLine" TO hankra_app;
GRANT SELECT, INSERT ON "AnnouncementClass", "AnnouncementStudent", "AnnouncementSeen", "StockMove" TO hankra_app;

-- A file belongs to exactly one thing. Only an answer to an activity also names a student.
ALTER TABLE "LearningFile" DROP CONSTRAINT "LearningFile_owner";
ALTER TABLE "LearningFile" ADD CONSTRAINT "LearningFile_owner" CHECK (num_nonnulls("itemId", "submissionId", "activityId", "requestId", "announcementId", "voucherId") = 1 AND ("studentId" IS NULL OR "activityId" IS NOT NULL));

-- Money and stock that cannot be wrong in ways a form should have caught.
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_amount" CHECK ("amount" > 0);
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_paid" CHECK ("status" <> 'PAID' OR ("paidOn" IS NOT NULL AND "method" IS NOT NULL AND "decidedAt" IS NOT NULL));
ALTER TABLE "StockItem" ADD CONSTRAINT "StockItem_quantity" CHECK ("quantity" >= 0 AND "lowAt" >= 0);
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_left" CHECK ("left" >= 0);
ALTER TABLE "PurchaseLine" ADD CONSTRAINT "PurchaseLine_amounts" CHECK ("quantity" > 0 AND "price" >= 0 AND "received" BETWEEN 0 AND "quantity");
