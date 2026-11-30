import type { DB } from './index.js';
import { replayCardReviews } from '../services/reviewPolicy.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** 需要在同一事务里跑 JS 的数据迁移（例如回放历史评级） */
  run?: (db: DB) => void;
}

/**
 * 数据库版本迁移。只追加，不修改已经发布的迁移。
 * 通过 schema_migrations 表记录已应用版本。
 */
export const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial-schema',
    sql: `
CREATE TABLE collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  publisher TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  is_demo INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE papers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  name TEXT NOT NULL,
  full_name TEXT NOT NULL,
  sequence INTEGER NOT NULL DEFAULT 1,
  default_duration_minutes INTEGER NOT NULL DEFAULT 40,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_papers_collection ON papers(collection_id);

CREATE TABLE knowledge_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT '综合',
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('single','multi')),
  stem TEXT NOT NULL,
  image_url TEXT,
  default_analysis TEXT NOT NULL DEFAULT '',
  default_analysis_version INTEGER NOT NULL DEFAULT 1,
  score REAL NOT NULL DEFAULT 1,
  allow_option_shuffle INTEGER NOT NULL DEFAULT 1,
  study_requirement TEXT CHECK(study_requirement IN ('memorize','understand','direct')),
  content_type TEXT CHECK(content_type IN ('knowledge','confusion','wrong_option','supplement')),
  tags TEXT NOT NULL DEFAULT '[]',
  current_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(paper_id, number)
);

CREATE TABLE options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  content TEXT NOT NULL,
  is_correct INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL
);
CREATE INDEX idx_options_question ON options(question_id);

CREATE TABLE question_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'edit',
  created_at TEXT NOT NULL,
  UNIQUE(question_id, version)
);

CREATE TABLE question_knowledge (
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  knowledge_point_id INTEGER NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, knowledge_point_id)
);

CREATE TABLE question_personal_analysis (
  question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE analysis_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  version INTEGER NOT NULL,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_analysis_edits_question ON analysis_edits(question_id);

CREATE TABLE annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'personal',
  block_id TEXT NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  quote TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'yellow',
  note TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT 'knowledge',
  study_requirement TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  analysis_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  orphan_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_annotations_question ON annotations(question_id);

CREATE TABLE practice_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER REFERENCES papers(id) ON DELETE SET NULL,
  collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK(kind IN ('full','mistakes','custom')),
  title TEXT NOT NULL,
  sequence_scope TEXT NOT NULL,
  sequence_number INTEGER NOT NULL,
  feedback TEXT NOT NULL CHECK(feedback IN ('per_question','whole_paper')),
  question_order TEXT NOT NULL CHECK(question_order IN ('original','random')),
  option_order TEXT NOT NULL CHECK(option_order IN ('original','random')),
  question_type TEXT NOT NULL CHECK(question_type IN ('all','single','multi')),
  scope TEXT NOT NULL,
  scope_ref TEXT,
  duration_minutes INTEGER,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','completed','abandoned')),
  is_graded INTEGER NOT NULL DEFAULT 0,
  score REAL,
  max_score REAL,
  last_position INTEGER NOT NULL DEFAULT 1,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  last_tick_at TEXT,
  running INTEGER NOT NULL DEFAULT 0,
  last_question_id INTEGER,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  submitted_at TEXT,
  submit_token TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(sequence_scope, sequence_number)
);
CREATE INDEX idx_sessions_paper ON practice_sessions(paper_id);
CREATE INDEX idx_sessions_status ON practice_sessions(status);

CREATE TABLE practice_session_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id),
  question_version_id INTEGER NOT NULL REFERENCES question_versions(id),
  source_paper_id INTEGER NOT NULL,
  source_paper_name TEXT NOT NULL,
  position INTEGER NOT NULL,
  original_number INTEGER NOT NULL,
  type TEXT NOT NULL,
  score REAL NOT NULL,
  option_order TEXT NOT NULL,
  answer TEXT,
  draft TEXT,
  draft_version INTEGER NOT NULL DEFAULT 0,
  draft_updated_at TEXT,
  submitted_at TEXT,
  result TEXT,
  missed TEXT,
  extra TEXT,
  answer_ms INTEGER NOT NULL DEFAULT 0,
  analysis_ms INTEGER NOT NULL DEFAULT 0,
  enter_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE(session_id, position),
  UNIQUE(session_id, question_id)
);
CREATE INDEX idx_psq_question ON practice_session_questions(question_id);

CREATE TABLE practice_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  question_id INTEGER,
  type TEXT NOT NULL,
  at TEXT NOT NULL,
  meta TEXT
);
CREATE INDEX idx_events_session ON practice_events(session_id);

CREATE TABLE question_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  session_question_id INTEGER NOT NULL REFERENCES practice_session_questions(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id),
  paper_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  question_version_id INTEGER NOT NULL,
  answer TEXT NOT NULL,
  correct TEXT NOT NULL,
  result TEXT NOT NULL CHECK(result IN ('correct','wrong','unanswered')),
  missed TEXT NOT NULL DEFAULT '[]',
  extra TEXT NOT NULL DEFAULT '[]',
  answered_at TEXT NOT NULL,
  UNIQUE(session_id, question_id)
);
CREATE INDEX idx_attempts_question ON question_attempts(question_id);

CREATE TABLE self_assessments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  session_question_id INTEGER NOT NULL REFERENCES practice_session_questions(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id),
  level TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_self_sq ON self_assessments(session_question_id);

CREATE TABLE mistake_notes (
  question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE mistake_archives (
  question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  archived_at TEXT NOT NULL
);

CREATE TABLE cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK(type IN ('qa','cloze','compare','trap')),
  title TEXT NOT NULL DEFAULT '',
  front TEXT NOT NULL DEFAULT '',
  back TEXT NOT NULL DEFAULT '',
  cloze_text TEXT NOT NULL DEFAULT '',
  compare TEXT NOT NULL DEFAULT '[]',
  trap TEXT,
  source_question_id INTEGER REFERENCES questions(id) ON DELETE SET NULL,
  source_annotation_id INTEGER,
  source_analysis_version INTEGER,
  source_kind TEXT NOT NULL DEFAULT 'manual',
  edited INTEGER NOT NULL DEFAULT 0,
  study_requirement TEXT,
  content_type TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE card_knowledge (
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  knowledge_point_id INTEGER NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  PRIMARY KEY (card_id, knowledge_point_id)
);

CREATE TABLE card_questions (
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  PRIMARY KEY (card_id, question_id)
);

CREATE TABLE card_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  rating TEXT NOT NULL CHECK(rating IN ('again','hard','good')),
  reviewed_at TEXT NOT NULL,
  next_due_at TEXT NOT NULL,
  interval_days REAL NOT NULL,
  prev_interval_days REAL
);
CREATE INDEX idx_reviews_card ON card_reviews(card_id);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
  },
  {
    version: 2,
    name: 'collection-year',
    sql: `
ALTER TABLE collections ADD COLUMN year INTEGER NOT NULL DEFAULT 0;
UPDATE collections SET year = CAST(strftime('%Y', 'now') AS INTEGER) WHERE year = 0;
CREATE INDEX idx_collections_year ON collections(year);
`,
  },
  {
    version: 3,
    name: 'source-provenance-guides-semantic-roles',
    sql: `
-- 2026 肖四题库加工：来源、校对状态、六类语义角色、选项分析、辅助讲解、知识单元、待核对清单

ALTER TABLE questions ADD COLUMN exam_year INTEGER;
ALTER TABLE questions ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE questions ADD COLUMN proofread_status TEXT NOT NULL DEFAULT 'manual';

CREATE TABLE source_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  pdf_pages INTEGER NOT NULL,
  exam_year INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE source_fragments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
  question_id INTEGER REFERENCES questions(id) ON DELETE SET NULL,
  role TEXT NOT NULL,
  pdf_page INTEGER NOT NULL,
  printed_page TEXT,
  x REAL,
  y REAL,
  w REAL,
  h REAL,
  raw_ocr TEXT NOT NULL DEFAULT '',
  corrected_text TEXT NOT NULL DEFAULT '',
  occluded INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_fragments_question ON source_fragments(question_id);
CREATE INDEX idx_fragments_doc_page ON source_fragments(document_id, pdf_page);

CREATE TABLE question_source (
  question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  exam_year INTEGER NOT NULL,
  pdf_page_from INTEGER,
  pdf_page_to INTEGER,
  page_image TEXT,
  stem_status TEXT NOT NULL DEFAULT 'ocr_draft',
  options_status TEXT NOT NULL DEFAULT 'ocr_draft',
  answer_status TEXT NOT NULL DEFAULT 'ocr_draft',
  analysis_status TEXT NOT NULL DEFAULT 'ocr_draft',
  guide_status TEXT NOT NULL DEFAULT 'none',
  processing_type TEXT,
  processing_subtypes TEXT NOT NULL DEFAULT '[]',
  learn_mode TEXT,
  editorial_note TEXT NOT NULL DEFAULT '',
  proofread_by TEXT,
  proofread_at TEXT,
  occluded INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE answer_evidence (
  question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  key_table_value TEXT NOT NULL,
  key_table_page INTEGER NOT NULL,
  key_table_source TEXT NOT NULL DEFAULT 'image_transcription',
  box_value TEXT,
  box_page INTEGER,
  box_raw TEXT,
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT
);

CREATE TABLE option_analysis (
  option_id INTEGER PRIMARY KEY REFERENCES options(id) ON DELETE CASCADE,
  selected INTEGER NOT NULL DEFAULT 0,
  content_judgement TEXT NOT NULL DEFAULT 'not_assessed',
  reason_code TEXT NOT NULL DEFAULT 'unresolved',
  evidence TEXT NOT NULL DEFAULT '',
  minimal_fix TEXT NOT NULL DEFAULT '',
  scope_note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE question_guides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  layer TEXT NOT NULL DEFAULT 'assisted',
  content TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft',
  evidence_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(question_id, layer)
);

CREATE TABLE guide_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL REFERENCES question_guides(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE knowledge_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  thesis TEXT NOT NULL,
  conditions TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '综合',
  learn_mode TEXT NOT NULL DEFAULT 'understand',
  exam_year INTEGER NOT NULL,
  verified_status TEXT NOT NULL DEFAULT 'draft',
  source_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE question_units (
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  unit_id INTEGER NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
  relation TEXT NOT NULL DEFAULT 'related',
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (question_id, unit_id)
);

CREATE TABLE card_units (
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  unit_id INTEGER NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
  PRIMARY KEY (card_id, unit_id)
);

CREATE TABLE content_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER REFERENCES questions(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  page INTEGER,
  before TEXT NOT NULL DEFAULT '',
  after TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_revisions_question ON content_revisions(question_id);

CREATE TABLE quality_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  question_id INTEGER REFERENCES questions(id) ON DELETE CASCADE,
  page INTEGER,
  field TEXT,
  evidence TEXT NOT NULL DEFAULT '',
  suggestion TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  resolution TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX idx_issues_status ON quality_issues(status);

ALTER TABLE annotations ADD COLUMN role TEXT NOT NULL DEFAULT 'core';
ALTER TABLE annotations ADD COLUMN roles TEXT NOT NULL DEFAULT '[]';
ALTER TABLE annotations ADD COLUMN reason TEXT NOT NULL DEFAULT '';
ALTER TABLE annotations ADD COLUMN priority TEXT NOT NULL DEFAULT 'primary';
ALTER TABLE annotations ADD COLUMN learn_mode TEXT;
ALTER TABLE annotations ADD COLUMN layer TEXT NOT NULL DEFAULT 'default';
ALTER TABLE annotations ADD COLUMN author TEXT NOT NULL DEFAULT 'editor';

-- 旧标注的内容类型映射到六类语义角色，保留 content_type 作为历史字段。
UPDATE annotations SET role = CASE content_type
  WHEN 'knowledge' THEN 'core'
  WHEN 'confusion' THEN 'distinction'
  WHEN 'wrong_option' THEN 'distinction'
  WHEN 'supplement' THEN 'background'
  ELSE 'core' END;

ALTER TABLE cards ADD COLUMN review_status TEXT NOT NULL DEFAULT 'reviewed';
ALTER TABLE cards ADD COLUMN source_guide_id INTEGER;
ALTER TABLE cards ADD COLUMN layer TEXT NOT NULL DEFAULT 'default';

CREATE INDEX idx_qa_reason ON option_analysis(reason_code);
CREATE INDEX idx_units_subject ON knowledge_units(subject);
`
  },
  {
    version: 6,
    name: 'question-source-proofread-status',
    sql: `
ALTER TABLE question_source ADD COLUMN proofread_status TEXT NOT NULL DEFAULT 'ocr_draft';
UPDATE question_source SET proofread_status = COALESCE((SELECT q.proofread_status FROM questions q WHERE q.id = question_source.question_id), 'ocr_draft');
CREATE INDEX IF NOT EXISTS idx_source_status ON question_source(proofread_status);
`
  },
  {
    version: 5,
    name: 'content-revisions',
    sql: `
CREATE TABLE IF NOT EXISTS content_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER REFERENCES questions(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  page INTEGER,
  before TEXT NOT NULL DEFAULT '',
  after TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revisions_question ON content_revisions(question_id);
`
  },
  {
    version: 4,
    name: 'annotation-color-blue',
    sql: `
UPDATE annotations SET color = 'blue' WHERE color = 'yellow';
`,
  },
  {
    version: 7,
    name: 'question-self-marks',
    sql: `
CREATE TABLE IF NOT EXISTS question_marks (
  question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  level TEXT,
  updated_at TEXT NOT NULL
);
`,
  },
  {
    version: 8,
    name: 'favorites',
    sql: `
ALTER TABLE questions ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cards ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_questions_favorite ON questions(favorite);
CREATE INDEX IF NOT EXISTS idx_cards_favorite ON cards(favorite);
`,
  },
  {
    version: 9,
    name: 'card-review-seen',
    sql: `
CREATE TABLE card_reviews_v9 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  rating TEXT NOT NULL CHECK(rating IN ('again','hard','good','seen')),
  reviewed_at TEXT NOT NULL,
  next_due_at TEXT NOT NULL,
  interval_days REAL NOT NULL,
  prev_interval_days REAL
);
INSERT INTO card_reviews_v9 (id, card_id, rating, reviewed_at, next_due_at, interval_days, prev_interval_days)
  SELECT id, card_id, rating, reviewed_at, next_due_at, interval_days, prev_interval_days FROM card_reviews;
DROP TABLE card_reviews;
ALTER TABLE card_reviews_v9 RENAME TO card_reviews;
CREATE INDEX IF NOT EXISTS idx_reviews_card ON card_reviews(card_id);
`,
  },
  {
    version: 10,
    name: 'paper-label-set-first',
    sql: `
-- 卷名改成「第一套·肖秀荣 2027 八套卷」：套号在前，题集名当大标题
UPDATE practice_sessions
SET title = (
    SELECT p.name || '·' || c.name
    FROM papers p JOIN collections c ON c.id = p.collection_id
    WHERE p.id = practice_sessions.paper_id
  ) || CASE
    WHEN title LIKE '%· 专项练习' THEN ' · 专项练习'
    WHEN title LIKE '%· 错题练习' THEN ' · 错题练习'
    WHEN title LIKE '%· 本次错题' THEN ' · 本次错题'
    ELSE ''
  END
WHERE paper_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM papers p WHERE p.id = practice_sessions.paper_id);
`,
  },
  {
    version: 11,
    name: 'paper-full-name-order',
    sql: `
-- 卷名存盘也改成「第一套·肖秀荣 2027 八套卷」，所有直接查 full_name 的地方（题目页、错题页）跟着变
UPDATE papers
SET full_name = name || '·' || COALESCE((SELECT c.name FROM collections c WHERE c.id = papers.collection_id), '')
WHERE name IS NOT NULL AND name <> '';
`,
  },
  {
    version: 12,
    name: 'practice-session-cards',
    sql: `
-- 漫游可以把知识点卡混进题目里，卡不判分、不记复习进度，只占一个「第几道」的位置
CREATE TABLE practice_session_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  revealed_at TEXT,
  UNIQUE(session_id, card_id)
);
CREATE INDEX idx_psc_session ON practice_session_cards(session_id, position);
`,
  },
  {
    version: 14,
    name: 'card-collection',
    sql: `
-- 知识点卡直接挂题集：CardsPage 的「题集」筛选不再依赖 card_questions / card_knowledge 绕路
ALTER TABLE cards ADD COLUMN collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL;
CREATE INDEX idx_cards_collection ON cards(collection_id);
`,
  },
  {
    version: 13,
    name: 'question-blanks',
    sql: `
-- 填空题仍存 type='single'，靠 blank_count > 0 识别；blank_answer 是每空参考答案的 JSON 数组。
ALTER TABLE questions ADD COLUMN blank_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE questions ADD COLUMN blank_answer TEXT NOT NULL DEFAULT '[]';
`,
  },
  {
    version: 15,
    name: 'mastery-scheduler',
    sql: `
-- 背诵调度：成熟度档位（熟练档）+ 本轮轮次 + 组会话，三者分开记
CREATE TABLE card_progress (
  card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
  level INTEGER NOT NULL DEFAULT 0,
  due_at TEXT,
  due_day TEXT,
  last_rating TEXT CHECK(last_rating IN ('again','hard','good')),
  last_rated_at TEXT,
  last_success_day TEXT,
  look_day TEXT,
  lapses INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_card_progress_due ON card_progress(due_at);
CREATE INDEX idx_card_progress_day ON card_progress(due_day);

CREATE TABLE card_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER,
  attempt_id TEXT NOT NULL,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  host TEXT NOT NULL DEFAULT 'study',
  answered_at TEXT NOT NULL,
  graded_at TEXT NOT NULL,
  effective_rating TEXT NOT NULL CHECK(effective_rating IN ('again','hard','good','seen')),
  revisions INTEGER NOT NULL DEFAULT 0,
  stale INTEGER NOT NULL DEFAULT 0,
  progress_before TEXT,
  progress_after TEXT
);
CREATE UNIQUE INDEX idx_attempt_idem ON card_attempts(round_id, attempt_id)
  WHERE round_id IS NOT NULL;
CREATE UNIQUE INDEX idx_attempt_single ON card_attempts(attempt_id)
  WHERE round_id IS NULL;
CREATE INDEX idx_attempt_card ON card_attempts(card_id, answered_at);

CREATE TABLE study_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope_key TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'study',
  order_mode TEXT NOT NULL DEFAULT 'stable',
  seed INTEGER,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  invalidated_at TEXT
);
CREATE UNIQUE INDEX idx_round_open ON study_rounds(scope_key, mode)
  WHERE completed_at IS NULL AND invalidated_at IS NULL;

CREATE TABLE study_round_members (
  round_id INTEGER NOT NULL REFERENCES study_rounds(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  covered_at TEXT,
  covered_rating TEXT,
  PRIMARY KEY (round_id, card_id)
);
CREATE INDEX idx_members_open ON study_round_members(round_id, position);
CREATE INDEX idx_members_covered ON study_round_members(round_id, covered_at);

CREATE TABLE study_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL REFERENCES study_rounds(id) ON DELETE CASCADE,
  group_size INTEGER NOT NULL DEFAULT 10,
  shown INTEGER NOT NULL DEFAULT 0,
  forward_count INTEGER NOT NULL DEFAULT 0,
  lookback_count INTEGER NOT NULL DEFAULT 0,
  since_lookback INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  finish_reason TEXT
);
CREATE INDEX idx_sessions_round ON study_sessions(round_id);

CREATE TABLE study_session_shows (
  session_id INTEGER NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  shown_at TEXT NOT NULL,
  PRIMARY KEY (session_id, card_id)
);
CREATE UNIQUE INDEX idx_shows_position ON study_session_shows(session_id, position);
`,
    run(db) {
      replayCardReviews(db);
    },
  },
  {
    version: 16,
    name: 'multi-user',
    sql: `
-- 账号：只能手动建（CLI），没有注册；password_hash 为 scrypt$N$r$p$salt$hash
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin','member')),
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

-- 会话：只存 token 的 sha256，cookie 里才是明文
CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id);

-- 1 号账号：先占位（密码锁定），启动时由 bootstrap 设成环境变量密码或随机密码
INSERT INTO users (id, username, display_name, password_hash, role, created_at)
VALUES (1, 'admin', '管理员', '!', 'admin', strftime('%Y-%m-%dT%H:%M:%fZ','now'));

-- ── 用户数据加 user_id：老数据全归 1 号账号 ───────────────────────
-- ADD COLUMN 带 REFERENCES 时默认值必须为 NULL，所以先可空再加，非空由应用层保证
ALTER TABLE practice_sessions ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE practice_sessions SET user_id = 1;
CREATE INDEX idx_sessions_user ON practice_sessions(user_id, id);
-- 练习编号改成按人递增（sequence_scope 带上用户前缀，UNIQUE 约束自然按人分）
UPDATE practice_sessions SET sequence_scope = 'u' || user_id || ':' || sequence_scope;

ALTER TABLE question_attempts ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE question_attempts SET user_id = 1;
CREATE INDEX idx_attempts_user_question ON question_attempts(user_id, question_id);

ALTER TABLE card_reviews ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE card_reviews SET user_id = 1;
CREATE INDEX idx_reviews_user_card ON card_reviews(user_id, card_id);

ALTER TABLE card_attempts ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE card_attempts SET user_id = 1;
CREATE INDEX idx_attempt_card_user ON card_attempts(user_id, card_id, answered_at);

ALTER TABLE study_rounds ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE study_rounds SET user_id = 1;
DROP INDEX idx_round_open;
CREATE UNIQUE INDEX idx_round_open ON study_rounds(user_id, scope_key, mode)
  WHERE completed_at IS NULL AND invalidated_at IS NULL;

ALTER TABLE annotations ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE annotations SET user_id = 1;
CREATE INDEX idx_annotations_user ON annotations(user_id, question_id);

ALTER TABLE self_assessments ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE self_assessments SET user_id = 1;
CREATE INDEX idx_self_user ON self_assessments(user_id, question_id);

-- 下面六张表的主键里带内容 id（card_id / question_id / key），不重建就没法按人分开
CREATE TABLE card_progress_new (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  level INTEGER NOT NULL DEFAULT 0,
  due_at TEXT,
  due_day TEXT,
  last_rating TEXT CHECK(last_rating IN ('again','hard','good')),
  last_rated_at TEXT,
  last_success_day TEXT,
  look_day TEXT,
  lapses INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, card_id)
);
INSERT INTO card_progress_new (user_id, card_id, level, due_at, due_day, last_rating, last_rated_at,
  last_success_day, look_day, lapses, reps, updated_at)
SELECT 1, card_id, level, due_at, due_day, last_rating, last_rated_at,
  last_success_day, look_day, lapses, reps, updated_at FROM card_progress;
DROP TABLE card_progress;
ALTER TABLE card_progress_new RENAME TO card_progress;
CREATE INDEX idx_card_progress_due ON card_progress(user_id, due_at);
CREATE INDEX idx_card_progress_day ON card_progress(user_id, due_day);

CREATE TABLE question_marks_new (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  level TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id)
);
INSERT INTO question_marks_new (user_id, question_id, level, updated_at)
SELECT 1, question_id, level, updated_at FROM question_marks;
DROP TABLE question_marks;
ALTER TABLE question_marks_new RENAME TO question_marks;

CREATE TABLE mistake_notes_new (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id)
);
INSERT INTO mistake_notes_new (user_id, question_id, content, updated_at)
SELECT 1, question_id, content, updated_at FROM mistake_notes;
DROP TABLE mistake_notes;
ALTER TABLE mistake_notes_new RENAME TO mistake_notes;

CREATE TABLE mistake_archives_new (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  archived_at TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id)
);
INSERT INTO mistake_archives_new (user_id, question_id, archived_at)
SELECT 1, question_id, archived_at FROM mistake_archives;
DROP TABLE mistake_archives;
ALTER TABLE mistake_archives_new RENAME TO mistake_archives;

CREATE TABLE question_personal_analysis_new (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id)
);
INSERT INTO question_personal_analysis_new (user_id, question_id, content, version, updated_at)
SELECT 1, question_id, content, version, updated_at FROM question_personal_analysis;
DROP TABLE question_personal_analysis;
ALTER TABLE question_personal_analysis_new RENAME TO question_personal_analysis;

-- 设置也按人存：梯子、时区这些是个人偏好
CREATE TABLE settings_new (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
INSERT INTO settings_new (user_id, key, value, updated_at)
SELECT 1, key, value, updated_at FROM settings;
DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;

-- 收藏原本是 questions.favorite / cards.favorite 两个字段，多人用必须拆成每人一张表
CREATE TABLE question_favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id)
);
INSERT INTO question_favorites (user_id, question_id, created_at)
SELECT 1, id, strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM questions WHERE favorite = 1;
CREATE TABLE card_favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, card_id)
);
INSERT INTO card_favorites (user_id, card_id, created_at)
SELECT 1, id, strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM cards WHERE favorite = 1;
`,
  },
];

export const LATEST_VERSION = migrations.reduce((max, m) => Math.max(max, m.version), 0);
