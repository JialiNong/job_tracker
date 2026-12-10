-- Tailor CV: the latest suggestions for aiming the CV at this job (nullable, additive)
ALTER TABLE "applications" ADD COLUMN "cv_tailoring" JSONB;
