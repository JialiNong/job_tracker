-- Main frontend / backend stack for the card row: an agent's push or the JD at match time
ALTER TABLE "jobs" ADD COLUMN "tech_stack" JSONB;
