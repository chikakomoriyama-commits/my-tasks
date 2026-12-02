-- Pending inspection of the My Tasks database (kzzdsibwjvocbihfqtlv).
-- Apply as a tracked Supabase migration only after verifying existing schema and RLS.
BEGIN;
CREATE TABLE public.task_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  template_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id, user_id),
  UNIQUE(user_id, template_key)
);
ALTER TABLE public.task_projects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_projects FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_projects TO authenticated;
CREATE POLICY task_projects_select ON public.task_projects FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);
CREATE POLICY task_projects_insert ON public.task_projects FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY task_projects_update ON public.task_projects FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY task_projects_delete ON public.task_projects FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);
ALTER TABLE public.tasks ADD COLUMN project_id uuid;
ALTER TABLE public.tasks ADD COLUMN category text CHECK (length(category) <= 80);
ALTER TABLE public.tasks ALTER COLUMN date DROP NOT NULL;
ALTER TABLE public.tasks ADD CONSTRAINT tasks_project_owner_fk
  FOREIGN KEY (project_id, user_id) REFERENCES public.task_projects(id, user_id);
CREATE INDEX tasks_project_id_idx ON public.tasks(project_id) WHERE project_id IS NOT NULL;
-- Invoker privileges preserve existing tasks ownership policies. Creation is atomic and idempotent.
CREATE FUNCTION public.create_holiday_task_project() RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  owner_id uuid := auth.uid();
  target_id uuid;
  starting_order numeric;
BEGIN
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  INSERT INTO public.task_projects(user_id, name, template_key)
    VALUES(owner_id, '年末年始の整備', 'holiday-2026-2027')
    ON CONFLICT(user_id, template_key) DO NOTHING
    RETURNING id INTO target_id;
  IF target_id IS NULL THEN
    SELECT id INTO target_id FROM public.task_projects
      WHERE user_id = owner_id AND template_key = 'holiday-2026-2027';
    RETURN target_id;
  END IF;
  SELECT COALESCE(MAX("order"),0) INTO starting_order FROM public.tasks WHERE user_id = owner_id;
  INSERT INTO public.tasks(id, user_id, project_id, category, text, date, duration_minutes, done, "order")
    SELECT gen_random_uuid(), owner_id, target_id, v.category, v.text, NULL::date, v.minutes, false, starting_order + v.position + 1
    FROM (VALUES
    (0, '掃除・物理環境', '大掃除する場所と順番を決める', 30),
    (1, '掃除・物理環境', '机・書類・配線を整理する', 180),
    (2, '掃除・物理環境', '部屋・水回りを掃除する', 240),
    (3, 'PC・AI環境', 'Mac miniをセットアップする', 120),
    (4, 'PC・AI環境', 'AIツールの役割と使い分けを決める', 60),
    (5, 'PC・AI環境', 'よく行う作業を1つ自動化する', 120),
    (6, 'Creating Roomの動画', '緊張構造チャートの描き方を制作する', 240),
    (7, 'Creating Roomの動画', '構造コンサルティングと他の方法の違いを制作する', 240),
    (8, 'Creating Roomの動画', 'コンサルティングのプロセスを制作する', 240),
    (9, 'YLA沖縄の告知LP', '今年のnoteと動画素材を集める', 30),
    (10, 'YLA沖縄の告知LP', 'LPの構成・文章・デザインを作る', 180),
    (11, 'YLA沖縄の告知LP', 'スマホ表示と申込み導線を確認する', 60),
    (12, 'Vimeo移行', '移行元と移行先の重複を確認する', 30),
    (13, 'Vimeo移行', '1本を移行して画質・再生を確認する（転送待ちは別）', 30),
    (14, 'Vimeo移行', '残りの移行と照合を進める', NULL),
    (15, '確定申告の準備', '領収書・明細を集める', 60),
    (16, '確定申告の準備', '経費・売上を整理する', 120),
    (17, '確定申告の準備', '不足書類と確認事項をまとめる', 60)
    ) AS v(position,category,text,minutes);
  RETURN target_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_holiday_task_project() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_holiday_task_project() TO authenticated;
COMMIT;
