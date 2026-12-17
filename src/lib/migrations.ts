/**
 * SQL-миграции. Пишем максимально переносимый SQL (TEXT-идентификаторы, ISO-даты строками,
 * булевы как INTEGER 0/1), чтобы перед пилотом перенести схему в PostgreSQL почти без правок:
 * INTEGER 0/1 -> BOOLEAN, TEXT-даты -> DATE/TIMESTAMPTZ, details -> JSONB.
 * Применённые миграции фиксируются в schema_migrations; уже применённые не меняем — только новые файлы.
 */
export const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: "001_init",
    sql: `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE memberships (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('manager', 'accountant')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE companies (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL,
  short_label TEXT NOT NULL,
  tin TEXT,
  tax_profile TEXT NOT NULL DEFAULT 'unknown',
  profile_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_companies_ws ON companies(workspace_id);

CREATE TABLE company_assignments (
  company_id TEXT NOT NULL REFERENCES companies(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id)
);

CREATE TABLE rule_versions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  rule_key TEXT NOT NULL,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  form_code TEXT NOT NULL,
  applies_to_profile TEXT NOT NULL,
  period_type TEXT NOT NULL CHECK (period_type IN ('month', 'quarter')),
  deadline_days_after_period_end INTEGER NOT NULL,
  holiday_shift_policy TEXT,
  source_url TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  portal_key TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified', 'unverified')),
  verified_by TEXT REFERENCES users(id),
  verified_at TEXT,
  verification_note TEXT,
  is_fictional INTEGER NOT NULL DEFAULT 1,
  superseded_by TEXT REFERENCES rule_versions(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, rule_key, version)
);

CREATE TABLE report_tasks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  company_id TEXT NOT NULL REFERENCES companies(id),
  form_label TEXT NOT NULL,
  period_code TEXT NOT NULL,
  period_type TEXT NOT NULL CHECK (period_type IN ('month', 'quarter')),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  assignee_id TEXT REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('new', 'waiting_data', 'ready', 'submitted', 'accepted', 'rejected')),
  attempt INTEGER NOT NULL DEFAULT 1,
  internal_due TEXT NOT NULL,
  official_due TEXT,
  official_due_source TEXT CHECK (official_due_source IS NULL OR official_due_source IN ('rule', 'manual')),
  official_due_note TEXT,
  rule_version_id TEXT REFERENCES rule_versions(id),
  needs_recheck INTEGER NOT NULL DEFAULT 0,
  recheck_note TEXT,
  source_url TEXT,
  portal_key TEXT,
  waiting_note TEXT,
  submitted_on TEXT,
  submission_note TEXT,
  rejection_reason TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_tasks_ws ON report_tasks(workspace_id);
CREATE INDEX idx_tasks_company ON report_tasks(company_id);

CREATE TABLE checklist_items (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES report_tasks(id),
  position INTEGER NOT NULL,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  done_by TEXT REFERENCES users(id),
  done_at TEXT
);
CREATE INDEX idx_checklist_task ON checklist_items(task_id);

-- Реквизиты подтверждения приёма. portal_checked = 1 обязателен и на уровне БД:
-- без явной отметки о сверке на портале запись не создаётся.
CREATE TABLE evidence (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES report_tasks(id),
  attempt INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'acceptance' CHECK (kind IN ('acceptance')),
  reference TEXT NOT NULL,
  accepted_on TEXT NOT NULL,
  portal_checked INTEGER NOT NULL CHECK (portal_checked = 1),
  note TEXT,
  recorded_by TEXT NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL
);
CREATE INDEX idx_evidence_task ON evidence(task_id);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  company_id TEXT REFERENCES companies(id),
  task_id TEXT REFERENCES report_tasks(id),
  actor_id TEXT NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_audit_ws ON audit_events(workspace_id, at);
CREATE INDEX idx_audit_task ON audit_events(task_id);
`,
  },
  {
    id: "002_imports_assistant",
    sql: `
-- Ключ для автоотметки пункта чек-листа по данным из 1С (bank_statement, primary_docs, reconciled, report_prepared, period_closed).
ALTER TABLE checklist_items ADD COLUMN auto_key TEXT;
-- lower() в SQLite понимает только латиницу, поэтому кириллица — в обоих регистрах.
UPDATE checklist_items SET auto_key = CASE
  WHEN text LIKE '%выписк%' OR text LIKE '%Выписк%' OR lower(text) LIKE '%koʻchirma%' OR lower(text) LIKE '%ko''chirma%' OR lower(text) LIKE '%bank statement%' THEN 'bank_statement'
  WHEN text LIKE '%первичн%' OR text LIKE '%Первичн%' OR lower(text) LIKE '%birlamchi%' THEN 'primary_docs'
  WHEN text LIKE '%сверен%' OR text LIKE '%Сверен%' OR text LIKE '%сверк%' OR text LIKE '%Сверк%' OR lower(text) LIKE '%solishtir%' THEN 'reconciled'
  WHEN text LIKE '%тчёт подготовлен%' OR text LIKE '%тчет подготовлен%' OR lower(text) LIKE '%hisobot tayyorlandi%' THEN 'report_prepared'
  WHEN text LIKE '%ериод закрыт%' OR lower(text) LIKE '%davr yopil%' THEN 'period_closed'
  ELSE NULL END;

-- Загруженные файлы (выгрузка из 1С, реестр отчётов с портала/оператора ЭДО).
CREATE TABLE import_batches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  kind TEXT NOT NULL CHECK (kind IN ('onec_readiness', 'report_statuses')),
  file_name TEXT NOT NULL,
  headers TEXT NOT NULL,
  rows TEXT NOT NULL,
  mapping TEXT,
  status TEXT NOT NULL CHECK (status IN ('uploaded', 'processed')),
  result TEXT,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  uploaded_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE INDEX idx_import_ws ON import_batches(workspace_id, uploaded_at);

-- Сохранённое сопоставление колонок для каждого вида файла.
CREATE TABLE import_mappings (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  kind TEXT NOT NULL,
  mapping TEXT NOT NULL,
  PRIMARY KEY (workspace_id, kind)
);

-- Предложения ассистента, основанные на загруженных файлах. Применяет только человек.
CREATE TABLE assistant_proposals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  company_id TEXT NOT NULL REFERENCES companies(id),
  task_id TEXT NOT NULL REFERENCES report_tasks(id),
  batch_id TEXT REFERENCES import_batches(id),
  kind TEXT NOT NULL CHECK (kind IN ('mark_submitted', 'confirm_accepted', 'mark_rejected', 'request_data')),
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'applied', 'dismissed', 'superseded')),
  created_at TEXT NOT NULL,
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT
);
CREATE INDEX idx_proposals_task ON assistant_proposals(task_id, status);
`,
  },
  {
    id: "003_telegram",
    sql: `
-- Привязка чата Telegram к сотруднику фирмы. Бот действует с правами этого сотрудника.
CREATE TABLE telegram_links (
  chat_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  lang TEXT NOT NULL DEFAULT 'ru' CHECK (lang IN ('ru', 'uz')),
  digest INTEGER NOT NULL DEFAULT 1 CHECK (digest IN (0, 1)),
  last_digest_on TEXT,
  linked_at TEXT NOT NULL,
  UNIQUE (user_id, workspace_id)
);

-- Одноразовые коды привязки (хранится только хеш), живут 10 минут.
CREATE TABLE telegram_link_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
`,
  },
];
