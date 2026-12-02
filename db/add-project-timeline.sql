BEGIN;
ALTER TABLE public.task_projects
  ADD COLUMN plan_start date,
  ADD COLUMN plan_end date,
  ADD COLUMN daily_capacity_minutes integer CHECK (daily_capacity_minutes BETWEEN 15 AND 1440),
  ADD COLUMN plan_days_off date[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT project_plan_range CHECK ((plan_start IS NULL AND plan_end IS NULL) OR (plan_start IS NOT NULL AND plan_end IS NOT NULL AND plan_end >= plan_start AND plan_end-plan_start < 92));
ALTER TABLE public.tasks ADD COLUMN end_date date,
  ADD COLUMN is_background boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT task_plan_range CHECK (end_date IS NULL OR (date IS NOT NULL AND end_date >= date));
COMMIT;
