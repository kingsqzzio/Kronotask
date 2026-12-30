-- ============================================================================
-- ChronoTask · Esquema PostgreSQL + RLS + Realtime para Supabase Compartido
-- Todas las tablas, indices, politicas y funciones usan el prefijo chronotask_
-- para convivir sin conflictos con otras aplicaciones en el mismo Supabase.
-- Ejecutar completo en: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- Es idempotente: puedes volver a ejecutarlo de forma segura si actualizas tablas.
-- ============================================================================

-- 1. Configuracion de usuario y tableros
CREATE TABLE IF NOT EXISTS public.chronotask_user_settings (
  user_key TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  boards JSONB NOT NULL DEFAULT '[]'::jsonb,
  custom_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  custom_priorities JSONB NOT NULL DEFAULT '[]'::jsonb,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  quadrant_config JSONB,
  theme JSONB,
  bg_tone TEXT DEFAULT 'cream',
  accepted_collisions JSONB NOT NULL DEFAULT '[]'::jsonb,
  planning_period JSONB,
  notification_schedule JSONB,
  calendar_sync_settings JSONB,
  national_holidays JSONB,
  shared_boards JSONB NOT NULL DEFAULT '[]'::jsonb,
  shared_subscriptions JSONB NOT NULL DEFAULT '[]'::jsonb,
  current_board_id TEXT,
  migrated_from_firebase BOOLEAN NOT NULL DEFAULT false,
  migrated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.chronotask_user_settings
  ADD COLUMN IF NOT EXISTS national_holidays JSONB;

-- 2. Tareas normalizadas por fila (una edicion = una fila ligera, sin limite de documento)
CREATE TABLE IF NOT EXISTS public.chronotask_tasks (
  user_key TEXT NOT NULL,
  id TEXT NOT NULL,
  board_id TEXT NOT NULL DEFAULT 'board-work',
  status TEXT NOT NULL DEFAULT 'todo',
  title TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL DEFAULT '',
  end_date TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload JSONB NOT NULL,
  PRIMARY KEY (user_key, id)
);

CREATE INDEX IF NOT EXISTS idx_chronotask_tasks_user_updated
  ON public.chronotask_tasks (user_key, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_chronotask_tasks_user_status
  ON public.chronotask_tasks (user_key, status);

-- 3. Historial de copias completas en la nube (rotacion FIFO de hasta 4 copias)
CREATE TABLE IF NOT EXISTS public.chronotask_cloud_backups (
  user_key TEXT NOT NULL,
  id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  device_info TEXT DEFAULT 'Web',
  task_count INTEGER NOT NULL DEFAULT 0,
  completed_task_count INTEGER NOT NULL DEFAULT 0,
  board_count INTEGER NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,
  PRIMARY KEY (user_key, id)
);

CREATE INDEX IF NOT EXISTS idx_chronotask_cloud_backups_user_created
  ON public.chronotask_cloud_backups (user_key, created_at DESC);

-- 4. Tableros compartidos en vivo y enlaces para feed .ics
CREATE TABLE IF NOT EXISTS public.chronotask_shared_boards (
  share_id TEXT PRIMARY KEY,
  owner_key TEXT NOT NULL,
  owner_name TEXT NOT NULL DEFAULT 'Usuario ChronoTask',
  scope TEXT NOT NULL CHECK (scope IN ('board', 'master')),
  source_board_id TEXT NOT NULL,
  source_board_name TEXT NOT NULL DEFAULT 'Tablero',
  permission TEXT NOT NULL CHECK (permission IN ('view', 'edit')),
  allowed_editor_emails JSONB NOT NULL DEFAULT '[]'::jsonb,
  feed_token TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.chronotask_shared_boards
  ADD COLUMN IF NOT EXISTS allowed_editor_emails JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_chronotask_shared_boards_owner
  ON public.chronotask_shared_boards (owner_key);

-- 5. Tareas activas de tableros compartidos en vivo
CREATE TABLE IF NOT EXISTS public.chronotask_shared_tasks (
  share_id TEXT NOT NULL REFERENCES public.chronotask_shared_boards(share_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  origin_board_id TEXT NOT NULL DEFAULT 'board-work',
  origin_board_name TEXT NOT NULL DEFAULT 'Tablero',
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'waiting', 'in_review')),
  start_date TEXT NOT NULL DEFAULT '',
  end_date TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload JSONB NOT NULL,
  PRIMARY KEY (share_id, id)
);

CREATE INDEX IF NOT EXISTS idx_chronotask_shared_tasks_share
  ON public.chronotask_shared_tasks (share_id);

-- Replica Identity para emitir IDs completos en eventos DELETE de Realtime
ALTER TABLE public.chronotask_user_settings REPLICA IDENTITY FULL;
ALTER TABLE public.chronotask_tasks REPLICA IDENTITY FULL;
ALTER TABLE public.chronotask_shared_boards REPLICA IDENTITY FULL;
ALTER TABLE public.chronotask_shared_tasks REPLICA IDENTITY FULL;

-- Helper para extraer user_key tanto de JWT nativo de Supabase Auth (via email -> email_...) como de JWT personalizado
CREATE OR REPLACE FUNCTION public.chronotask_current_user_key()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(auth.jwt() ->> 'user_key', ''),
    CASE
      WHEN NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
      THEN 'email_' || regexp_replace(lower(auth.jwt() ->> 'email'), '[^a-z0-9]', '_', 'g')
      ELSE NULL
    END,
    NULLIF(auth.jwt() ->> 'sub', '')
  );
$$;

-- Habilitar Row Level Security (RLS) en todas las tablas
ALTER TABLE public.chronotask_user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chronotask_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chronotask_cloud_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chronotask_shared_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chronotask_shared_tasks ENABLE ROW LEVEL SECURITY;

-- Politicas RLS: chronotask_user_settings
DROP POLICY IF EXISTS chronotask_user_settings_owner_all ON public.chronotask_user_settings;
CREATE POLICY chronotask_user_settings_owner_all
  ON public.chronotask_user_settings
  FOR ALL
  USING (
    public.chronotask_current_user_key() = user_key
    OR user_key = NULLIF(auth.jwt() ->> 'email', '')
    OR email = NULLIF(auth.jwt() ->> 'email', '')
  )
  WITH CHECK (
    public.chronotask_current_user_key() = user_key
    OR user_key = NULLIF(auth.jwt() ->> 'email', '')
    OR email = NULLIF(auth.jwt() ->> 'email', '')
  );

-- Politicas RLS: chronotask_tasks
DROP POLICY IF EXISTS chronotask_tasks_owner_all ON public.chronotask_tasks;
CREATE POLICY chronotask_tasks_owner_all
  ON public.chronotask_tasks
  FOR ALL
  USING (
    public.chronotask_current_user_key() = user_key
    OR user_key = NULLIF(auth.jwt() ->> 'email', '')
  )
  WITH CHECK (
    public.chronotask_current_user_key() = user_key
    OR user_key = NULLIF(auth.jwt() ->> 'email', '')
  );

-- Politicas RLS: chronotask_cloud_backups
DROP POLICY IF EXISTS chronotask_cloud_backups_owner_all ON public.chronotask_cloud_backups;
CREATE POLICY chronotask_cloud_backups_owner_all
  ON public.chronotask_cloud_backups
  FOR ALL
  USING (
    public.chronotask_current_user_key() = user_key
    OR user_key = NULLIF(auth.jwt() ->> 'email', '')
  )
  WITH CHECK (
    public.chronotask_current_user_key() = user_key
    OR user_key = NULLIF(auth.jwt() ->> 'email', '')
  );

-- Politicas RLS: chronotask_shared_boards
DROP POLICY IF EXISTS chronotask_shared_boards_read_active_or_owner ON public.chronotask_shared_boards;
CREATE POLICY chronotask_shared_boards_read_active_or_owner
  ON public.chronotask_shared_boards
  FOR SELECT
  USING (
    active = true
    OR public.chronotask_current_user_key() = owner_key
    OR owner_key = NULLIF(auth.jwt() ->> 'email', '')
  );

DROP POLICY IF EXISTS chronotask_shared_boards_owner_all ON public.chronotask_shared_boards;
DROP POLICY IF EXISTS chronotask_shared_boards_owner_insert ON public.chronotask_shared_boards;
DROP POLICY IF EXISTS chronotask_shared_boards_owner_update ON public.chronotask_shared_boards;
DROP POLICY IF EXISTS chronotask_shared_boards_owner_delete ON public.chronotask_shared_boards;

CREATE POLICY chronotask_shared_boards_owner_all
  ON public.chronotask_shared_boards
  FOR ALL
  USING (
    public.chronotask_current_user_key() = owner_key
    OR owner_key = NULLIF(auth.jwt() ->> 'email', '')
  )
  WITH CHECK (
    public.chronotask_current_user_key() = owner_key
    OR owner_key = NULLIF(auth.jwt() ->> 'email', '')
  );

-- Politicas RLS: chronotask_shared_tasks
DROP POLICY IF EXISTS chronotask_shared_tasks_read_active ON public.chronotask_shared_tasks;
CREATE POLICY chronotask_shared_tasks_read_active
  ON public.chronotask_shared_tasks
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.chronotask_shared_boards sb
      WHERE sb.share_id = chronotask_shared_tasks.share_id
        AND (
          sb.active = true
          OR sb.owner_key = public.chronotask_current_user_key()
          OR sb.owner_key = NULLIF(auth.jwt() ->> 'email', '')
        )
    )
  );

DROP POLICY IF EXISTS chronotask_shared_tasks_owner_all ON public.chronotask_shared_tasks;
DROP POLICY IF EXISTS chronotask_shared_tasks_write_owner_or_editor ON public.chronotask_shared_tasks;
DROP POLICY IF EXISTS chronotask_shared_tasks_update_owner_or_editor ON public.chronotask_shared_tasks;
DROP POLICY IF EXISTS chronotask_shared_tasks_delete_owner_or_editor ON public.chronotask_shared_tasks;

-- 1. Propietario del tablero tiene control total sobre las tareas de su tablero
CREATE POLICY chronotask_shared_tasks_owner_all
  ON public.chronotask_shared_tasks
  FOR ALL
  USING (
    EXISTS (
      SELECT 1
      FROM public.chronotask_shared_boards sb
      WHERE sb.share_id = chronotask_shared_tasks.share_id
        AND (
          sb.owner_key = public.chronotask_current_user_key()
          OR sb.owner_key = NULLIF(auth.jwt() ->> 'email', '')
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.chronotask_shared_boards sb
      WHERE sb.share_id = chronotask_shared_tasks.share_id
        AND (
          sb.owner_key = public.chronotask_current_user_key()
          OR sb.owner_key = NULLIF(auth.jwt() ->> 'email', '')
        )
    )
  );

-- 2. Colaboradores autorizados explicitamente con permiso de edicion en tableros activos
DROP POLICY IF EXISTS chronotask_shared_tasks_editor_insert ON public.chronotask_shared_tasks;
CREATE POLICY chronotask_shared_tasks_editor_insert
  ON public.chronotask_shared_tasks
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.chronotask_shared_boards sb
      WHERE sb.share_id = chronotask_shared_tasks.share_id
        AND sb.active = true
        AND sb.permission = 'edit'
        AND jsonb_typeof(sb.allowed_editor_emails) = 'array'
        AND NULLIF(lower(COALESCE(auth.jwt() ->> 'email', '')), '') IS NOT NULL
        AND sb.allowed_editor_emails ? lower(auth.jwt() ->> 'email')
    )
  );

DROP POLICY IF EXISTS chronotask_shared_tasks_editor_update ON public.chronotask_shared_tasks;
CREATE POLICY chronotask_shared_tasks_editor_update
  ON public.chronotask_shared_tasks
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.chronotask_shared_boards sb
      WHERE sb.share_id = chronotask_shared_tasks.share_id
        AND sb.active = true
        AND sb.permission = 'edit'
        AND jsonb_typeof(sb.allowed_editor_emails) = 'array'
        AND NULLIF(lower(COALESCE(auth.jwt() ->> 'email', '')), '') IS NOT NULL
        AND sb.allowed_editor_emails ? lower(auth.jwt() ->> 'email')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.chronotask_shared_boards sb
      WHERE sb.share_id = chronotask_shared_tasks.share_id
        AND sb.active = true
        AND sb.permission = 'edit'
        AND jsonb_typeof(sb.allowed_editor_emails) = 'array'
        AND NULLIF(lower(COALESCE(auth.jwt() ->> 'email', '')), '') IS NOT NULL
        AND sb.allowed_editor_emails ? lower(auth.jwt() ->> 'email')
    )
  );

DROP POLICY IF EXISTS chronotask_shared_tasks_editor_delete ON public.chronotask_shared_tasks;
CREATE POLICY chronotask_shared_tasks_editor_delete
  ON public.chronotask_shared_tasks
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1
      FROM public.chronotask_shared_boards sb
      WHERE sb.share_id = chronotask_shared_tasks.share_id
        AND sb.active = true
        AND sb.permission = 'edit'
        AND jsonb_typeof(sb.allowed_editor_emails) = 'array'
        AND NULLIF(lower(COALESCE(auth.jwt() ->> 'email', '')), '') IS NOT NULL
        AND sb.allowed_editor_emails ? lower(auth.jwt() ->> 'email')
    )
  );

-- Habilitar publicacion Realtime para sincronizacion en vivo
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.chronotask_tasks;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.chronotask_user_settings;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.chronotask_shared_boards;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.chronotask_shared_tasks;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
