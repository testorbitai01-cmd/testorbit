-- Online code runner (Judge0): coding-question settings and test cases, the answer's language,
-- and automatic marking state. Additive only: existing questions, answers and marks are unchanged.

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "codeLanguages" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "memoryLimitMb" INTEGER NOT NULL DEFAULT 256,
ADD COLUMN     "outputMatch" TEXT NOT NULL DEFAULT 'TRIM',
ADD COLUMN     "sqlSetup" TEXT,
ADD COLUMN     "starterCode" JSONB,
ADD COLUMN     "timeLimitSeconds" DOUBLE PRECISION NOT NULL DEFAULT 3;

-- AlterTable
ALTER TABLE "SessionQuestion" ADD COLUMN     "autoEvalAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "autoEvalNextAt" TIMESTAMPTZ(3),
ADD COLUMN     "autoEvalResult" JSONB,
ADD COLUMN     "autoEvalStatus" TEXT,
ADD COLUMN     "runCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "StudentAnswer" ADD COLUMN     "language" TEXT;

-- CreateTable
CREATE TABLE "QuestionTestCase" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "input" TEXT NOT NULL DEFAULT '',
    "expectedOutput" TEXT NOT NULL,
    "isSample" BOOLEAN NOT NULL DEFAULT false,
    "weight" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "QuestionTestCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QuestionTestCase_questionId_idx" ON "QuestionTestCase"("questionId");

-- CreateIndex
CREATE INDEX "SessionQuestion_autoEvalStatus_autoEvalNextAt_idx" ON "SessionQuestion"("autoEvalStatus", "autoEvalNextAt");

-- AddForeignKey
ALTER TABLE "QuestionTestCase" ADD CONSTRAINT "QuestionTestCase_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;
