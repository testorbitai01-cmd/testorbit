-- Clusters: separate workspaces (one per college / drive). Every existing domain, student,
-- audit entry and the settings row move into the "Default" cluster, which is also served at
-- the site root, so existing links and data keep working unchanged.

-- CreateTable
CREATE TABLE "Cluster" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Cluster_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Cluster_slug_key" ON "Cluster"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Cluster_name_key" ON "Cluster"("name");

INSERT INTO "Cluster" ("id", "slug", "name", "updatedAt") VALUES ('cluster_default', 'default', 'Default', CURRENT_TIMESTAMP);

-- DropIndex
DROP INDEX "Domain_name_key";

-- DropIndex
DROP INDEX "Domain_slug_key";

-- DropIndex
DROP INDEX "Student_collegeEmail_key";

-- DropIndex
DROP INDEX "Student_mobileNumber_key";

-- DropIndex
DROP INDEX "Student_personalEmail_key";

-- DropIndex
DROP INDEX "Student_registrationNumber_key";

-- AlterTable
ALTER TABLE "AdminAuditLog" ADD COLUMN     "clusterId" TEXT;
UPDATE "AdminAuditLog" SET "clusterId" = 'cluster_default';

-- AlterTable
ALTER TABLE "Domain" ADD COLUMN     "clusterId" TEXT NOT NULL DEFAULT 'cluster_default';

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "clusterId" TEXT NOT NULL DEFAULT 'cluster_default';

-- Settings are stored per cluster.
UPDATE "SystemSetting" SET "key" = 'cluster:cluster_default' WHERE "key" = 'app';

-- CreateIndex
CREATE INDEX "AdminAuditLog_clusterId_createdAt_idx" ON "AdminAuditLog"("clusterId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Domain_clusterId_slug_key" ON "Domain"("clusterId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "Domain_clusterId_name_key" ON "Domain"("clusterId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Student_clusterId_registrationNumber_key" ON "Student"("clusterId", "registrationNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Student_clusterId_mobileNumber_key" ON "Student"("clusterId", "mobileNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Student_clusterId_collegeEmail_key" ON "Student"("clusterId", "collegeEmail");

-- CreateIndex
CREATE UNIQUE INDEX "Student_clusterId_personalEmail_key" ON "Student"("clusterId", "personalEmail");

-- AddForeignKey
ALTER TABLE "Domain" ADD CONSTRAINT "Domain_clusterId_fkey" FOREIGN KEY ("clusterId") REFERENCES "Cluster"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_clusterId_fkey" FOREIGN KEY ("clusterId") REFERENCES "Cluster"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
