export type SelfLevel = 'understand' | 'lucky' | 'dont_know';
export type FeedbackMode = 'per_question' | 'whole_paper';
export type SessionKind = 'full' | 'mistakes' | 'custom';
export type SessionStatus = 'in_progress' | 'completed' | 'abandoned';
export type CardType = 'qa' | 'cloze' | 'compare' | 'trap';
export type CardRating = 'again' | 'hard' | 'good';

export const SELF_LEVEL_LABELS: Record<SelfLevel, string> = {
  understand: '掌握',
  lucky: '模糊',
  dont_know: '不会',
};

export const KIND_LABELS: Record<SessionKind, string> = {
  full: '整卷练习',
  mistakes: '错题练习',
  custom: '专项练习',
};

export const FEEDBACK_LABELS: Record<FeedbackMode, string> = {
  per_question: '逐题反馈',
  whole_paper: '整卷评分',
};

export const STATUS_LABELS: Record<SessionStatus, string> = {
  in_progress: '进行中',
  completed: '已完成',
  abandoned: '已放弃',
};

export const CARD_TYPE_LABELS: Record<CardType, string> = {
  qa: '问答卡',
  cloze: '挖空卡',
  compare: '易混对比卡',
  trap: '易错选项卡',
};

export const CONTENT_TYPE_LABELS: Record<string, string> = {
  knowledge: '知识点',
  confusion: '易混点',
  wrong_option: '错误选项说明',
  supplement: '补充说明',
};

export type SemanticRole = 'core' | 'reasoning' | 'boundary' | 'distinction' | 'fact' | 'background';

export const SEMANTIC_ROLES: {
  code: SemanticRole;
  label: string;
  short: string;
  bg: string;
  fg: string;
  description: string;
}[] = [
  { code: 'core', label: '核心结论', short: '核心', bg: '#FEF3C7', fg: '#78350F', description: '本题直接考查、可独立复述的结论或对应' },
  { code: 'reasoning', label: '理解依据', short: '理解', bg: '#DBEAFE', fg: '#1E3A8A', description: '为什么成立、证据如何支持结论、因果过程' },
  { code: 'boundary', label: '条件范围', short: '条件', bg: '#CCFBF1', fg: '#115E59', description: '时间、主体、对象、程度、范围、前提、否定与量词' },
  { code: 'distinction', label: '易混辨析', short: '辨析', bg: '#FFE4E6', fg: '#9F1239', description: '容易替换、颠倒、错配的区别与修正' },
  { code: 'fact', label: '事实对应', short: '事实', bg: '#EDE9FE', fg: '#5B21B6', description: '日期、人物、会议、著作、文件名与特定事实' },
  { code: 'background', label: '背景补充', short: '补充', bg: '#F3F4F6', fg: '#4B5563', description: '不直接承担本题判断的铺垫、例子、扩展材料' },
];

export const SEMANTIC_ROLE_LABELS: Record<string, string> = Object.fromEntries(
  SEMANTIC_ROLES.map((r) => [r.code, r.label]),
);

export const REASON_CODE_LABELS: Record<string, string> = {
  supported: '入选依据',
  false_claim: '本句错误',
  pairing_mismatch: '对象错配',
  scope_mismatch: '范围不符',
  time_mismatch: '阶段不符',
  condition_missing: '条件缺失',
  overgeneralized: '以偏概全',
  relation_reversed: '关系倒置',
  not_supported: '依据不足',
  unresolved: '待核对',
};

export const CONTENT_JUDGEMENT_LABELS: Record<string, string> = {
  true: '内容正确',
  false: '内容错误',
  context_dependent: '视语境而定',
  not_assessed: '未判断',
};

export const LEARN_MODE_LABELS: Record<string, string> = {
  understand: '理解即可',
  understand_memorize: '需要背诵',
  direct_memory: '直接记忆',
  memorize: '需要背诵',
  direct: '直接记忆',
};

export const PROOFREAD_STATUS_LABELS: Record<string, string> = {
  manual: '人工录入',
  ocr_draft: 'OCR 初稿',
  auto_checked: '结构已核对',
  cross_checked: '双路已核对',
  key_table_only: '仅速查表',
  proofread: '已校对',
  needs_review: '待核对',
};

export const PROCESSING_TYPE_LABELS: Record<string, string> = {
  C: '概念与机制',
  P: '固定表述与对应',
  H: '历史与阶段',
  S: '范围与分类辨析',
  L: '并列清单与完整性',
  E: '年度事件与文件',
};

export const STUDY_REQUIREMENT_LABELS: Record<string, string> = {
  memorize: '需要背诵',
  understand: '理解即可',
  direct: '直接记忆',
};

export interface CollectionSummary {
  id: number;
  name: string;
  year: number;
  publisher: string;
  description: string;
  is_demo: boolean;
  sort_order: number;
  paper_count: number;
  question_count: number;
  /** 直接挂在该题集上的知识点卡数量（纯卡题集只有卡、没有题） */
  card_count?: number;
}

export interface PaperSummary {
  id: number;
  collection_id: number;
  year: number;
  name: string;
  full_name: string;
  sequence: number;
  default_duration_minutes: number;
  is_demo: boolean;
  question_count: number;
  single_count: number;
  multi_count: number;
  blank_count?: number;
  max_score: number;
  fullCount?: number;
  mistakeCount?: number;
  inProgressCount?: number;
  lastScore?: number | null;
  lastMax?: number | null;
  lastSeq?: number | null;
}

export interface SessionSummary {
  id: number;
  title: string;
  kind: SessionKind;
  paperId: number | null;
  collectionId: number | null;
  paperName?: string;
  collectionName?: string;
  sequenceNumber: number;
  feedback: FeedbackMode;
  questionOrder: 'original' | 'random';
  optionOrder: 'original' | 'random';
  questionType: 'all' | 'single' | 'multi';
  scope: string;
  durationMinutes: number | null;
  status: SessionStatus;
  isGraded: boolean;
  score: number | null;
  maxScore: number | null;
  startedAt: string;
  completedAt: string | null;
  elapsedMs: number;
  lastPosition: number;
  version: number;
  total: number;
  submittedCount: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  draftCount: number;
  answeredCount: number;
}

export interface TimerState {
  elapsedMs: number;
  running: boolean;
  serverNow: string;
  startedAt: string;
  lastTickAt: string | null;
  durationMinutes: number | null;
  limitMs: number | null;
  overtimeMs: number;
  status: SessionStatus;
}

export interface Annotation {
  id: number;
  question_id: number;
  source: 'personal' | 'default' | 'stem';
  block_id: string;
  start_offset: number;
  end_offset: number;
  quote: string;
  color: string;
  note: string;
  content_type: string;
  role: SemanticRole;
  roles: SemanticRole[];
  reason: string;
  priority: 'primary' | 'secondary' | 'reference';
  learn_mode: string | null;
  layer: 'default' | 'personal' | 'assisted';
  author: string;
  study_requirement: string | null;
  tags: string[];
  analysis_version: number;
  status: 'active' | 'orphan';
  orphan_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface QuestionSource {
  question_id: number;
  exam_year: number;
  pdf_page_from: number | null;
  pdf_page_to: number | null;
  page_image: string | null;
  stem_status: string;
  options_status: string;
  answer_status: string;
  analysis_status: string;
  guide_status: string;
  processing_type: string | null;
  processing_subtypes: string;
  learn_mode: string | null;
  editorial_note: string;
  proofread_by: string | null;
  proofread_at: string | null;
  occluded: number;
  updated_at: string;
}

export interface AnswerEvidence {
  question_id: number;
  key_table_value: string;
  key_table_page: number;
  key_table_source: string;
  box_value: string | null;
  box_page: number | null;
  box_raw: string | null;
  status: string;
  note: string;
  reviewed_at: string | null;
}

export interface OptionAnalysisRow {
  option_id: number;
  label?: string;
  selected: number;
  content_judgement: string;
  reason_code: string;
  evidence: string;
  minimal_fix: string;
  scope_note: string;
  updated_at: string;
}

export interface GuideRow {
  id: number;
  question_id: number;
  layer: 'assisted' | 'personal';
  content: string;
  version: number;
  status: 'draft' | 'reviewed';
  evidence_json?: string;
  evidence?: { heading: string; kind: string; ref: string | null }[];
  created_at: string;
  updated_at: string;
}

export interface KnowledgeUnit {
  id: number;
  code: string;
  title: string;
  thesis: string;
  conditions: string;
  subject: string;
  learn_mode: string;
  exam_year: number;
  verified_status: string;
  source_note: string;
  questionCount?: number;
  cardCount?: number;
}

export interface ContentRevision {
  id: number;
  question_id?: number;
  field: string;
  page: number;
  before: string;
  after: string;
  count: number;
  reason: string;
  created_at: string;
}

export interface QualityIssue {
  id: number;
  kind: string;
  severity: 'error' | 'warning' | 'info';
  question_id: number | null;
  page: number | null;
  field: string | null;
  evidence: string;
  suggestion: string;
  status: 'open' | 'resolved' | 'ignored';
  resolution: string;
  created_at: string;
  resolved_at: string | null;
  number?: number | null;
  stem?: string | null;
  paper_name?: string | null;
  paper_id?: number | null;
}

export interface PracticeOption {
  id: number;
  label: string;
  content: string;
}

/**
 * 作答值：选择/判断题是选项 id 数组，填空题是每个空的文本数组。
 * 题目是哪种类型由 `blankCount > 0` 判断（type 仍然是 single）。
 */
export type AnswerValue = number[] | string[];

export interface SelfHistoryItem {
  level: SelfLevel | null;
  at: string;
}

export interface PracticeQuestion {
  id: number;
  questionId: number;
  position: number;
  originalNumber: number;
  sourcePaperId: number;
  sourcePaperName: string;
  type: 'single' | 'multi';
  score: number;
  stem: string;
  imageUrl: string | null;
  allowOptionShuffle: boolean;
  options: PracticeOption[];
  optionOrder: 'original' | 'random';
  submitted: boolean;
  submittedAt: string | null;
  draft: AnswerValue;
  draftVersion: number;
  draftUpdatedAt: string | null;
  answerMs: number;
  analysisMs: number;
  enterCount: number;
  selfLevel: SelfLevel | null;
  selfHistory: SelfHistoryItem[];
  canAssess: boolean;
  favorite: boolean;
  reveal?: boolean;
  result?: 'correct' | 'wrong' | 'unanswered' | null;
  correctOptionIds?: number[];
  answer?: AnswerValue;
  missed?: number[];
  extra?: number[];
  /** >0 表示填空题：题干里连续下划线的个数 */
  blankCount?: number;
  /** 填空题提交后才返回的参考答案，按空的顺序排列 */
  referenceAnswer?: string[];
  /** 填空题已提交但还没自评对错 */
  needsSelfGrade?: boolean;
  awardedScore?: number;
  analysis?: {
    default: { text: string; version: number };
    personal: { text: string; version: number } | null;
  };
  annotations?: Annotation[];
  knowledgePoints?: { id: number; name: string; category: string }[];
  hasPersonalAnalysis?: boolean;
  mistakeNote?: string;
  guides?: { id: number; layer: string; content: string; version: number; status: string }[];
  source?: {
    proofread_status?: string;
    stem_status?: string;
    options_status?: string;
    answer_status?: string;
    analysis_status?: string;
    guide_status?: string;
    processing_type?: string | null;
    processing_subtypes?: string;
    learn_mode?: string | null;
    editorial_note?: string;
    pdf_page_from?: number | null;
    occluded?: number;
    exam_year?: number;
  } | null;
  optionAnalysis?: {
    label: string;
    selected: number | null;
    content_judgement: string | null;
    reason_code: string | null;
    evidence: string | null;
    minimal_fix: string | null;
    scope_note: string | null;
  }[];
}

export interface AdminQuestion {
  id: number;
  paper_id: number;
  number: number;
  type: 'single' | 'multi';
  stem: string;
  image_url: string | null;
  default_analysis: string;
  default_analysis_version: number;
  score: number;
  allow_option_shuffle: boolean;
  study_requirement: string | null;
  content_type: string | null;
  tags: string[];
  current_version: number;
  proofread_status: string;
  exam_year: number | null;
  defaultAnalysis: string;
  defaultAnalysisVersion: number;
  paper: { id: number; fullName: string; collectionId: number; collectionName: string };
  options: { id: number; label: string; content: string; is_correct: boolean }[];
  knowledgePoints: { id: number; name: string; category: string }[];
  personalAnalysis: { content: string; version: number; updatedAt: string } | null;
  annotations: Annotation[];
  versions: {
    id: number;
    version: number;
    reason: string;
    createdAt: string;
    snapshot: {
      stem: string;
      type: string;
      score: number;
      allowOptionShuffle: boolean;
      options: { id: number; label: string; content: string; isCorrect: boolean }[];
      defaultAnalysis: string;
    } | null;
  }[];
  analysisEdits: { id: number; content: string; version: number; action: string; created_at: string }[];
  cards: { id: number; type: CardType; title: string }[];
  source: QuestionSource | null;
  answerEvidence: AnswerEvidence | null;
  optionAnalysis: OptionAnalysisRow[];
  guides: GuideRow[];
  units: KnowledgeUnit[];
  corrections: ContentRevision[];
  issues: QualityIssue[];
}

/** 收藏以「题–知识点」连通块为单位，服务端返回受影响的全集 */
export interface FavoriteResult {
  favorite: boolean;
  questions: number[];
  cards: number[];
}

export interface PracticeIndexItem {
  kind: 'question' | 'card';
  position: number;
  id: number | null;
  questionId: number | null;
  cardId?: number | null;
  type: 'single' | 'multi' | null;
  /** 渐进加载时占位用的题号：已知是填空题时带上空数 */
  blankCount?: number;
  result: 'correct' | 'wrong' | 'unanswered' | null;
  submitted: boolean;
  answered: boolean;
}

/** 漫游里混进来的知识点卡（不判分） */
export interface PracticeCardItem {
  kind: 'card';
  position: number;
  cardId: number;
  type: CardType;
  title: string;
  front: string;
  back: string;
  clozeText: string;
  compare: CompareItem[];
  trap: TrapData | null;
  kpNames: string[];
  sourceStem: string;
  /** 收藏状态：漫游里的卡也能像题目一样收藏 */
  favorite?: boolean;
  revealed: boolean;
}

export interface PracticeView {
  session: SessionSummary & {
    title: string;
    lastPosition: number;
    scopeRef: unknown;
    isGraded: boolean;
    running: boolean;
  };
  paper: { id: number; fullName: string; name: string; collectionId: number; collectionName: string; isDemo: boolean } | null;
  timer: TimerState;
  questions: PracticeQuestion[];
  /** 本窗里的知识点卡（漫游才可能有） */
  cards?: PracticeCardItem[];
  /** 本窗的混排顺序（题目 + 卡），「上一道/下一道」按它走 */
  items?: { kind: 'question'; position: number; questionId: number }[] | { kind: 'card'; position: number; cardId: number }[];
  cardCount?: number;
  /** 全卷题号索引：渐进加载时答题卡靠它显示整卷 */
  index: PracticeIndexItem[];
  /** 本次只取了一窗题时，window 说明窗口位置，total 是全卷题数 */
  window: { offset: number; limit: number; total: number };
  total: number;
  summary: Record<string, unknown>;
  permissions: {
    canDraft: boolean;
    canSubmitQuestion: boolean;
    canSubmitPaper: boolean;
    canComplete: boolean;
    canPause: boolean;
    canAssess: boolean;
  };
}

export interface PaperDetail {
  paper: PaperSummary & { collection_name: string; collection_is_demo: number };
  collection: { id: number; name: string; isDemo: boolean };
  questions: {
    id: number;
    number: number;
    type: 'single' | 'multi';
    stem: string;
    score: number;
    optionCount: number;
    correctCount: number;
    defaultAnalysis: string;
    knowledgePoints: { id: number; name: string }[];
  }[];
  stats: {
    questionCount: number;
    singleCount: number;
    multiCount: number;
    maxScore: number;
    mistakeStats: { question_count: number; attempt_count: number; wrong_count: number | null; unanswered_count: number | null };
  };
  overview: {
    groups: {
      kind: SessionKind;
      label: string;
      total: number;
      inProgress: number;
      items: SessionSummary[];
    }[];
    fullScores: { score: number; max_score: number; completed_at: string }[];
  };
  recentRecords: { items: SessionSummary[]; total: number };
}

export interface KnowledgePoint {
  id: number;
  name: string;
  category: string;
  description: string;
  question_count: number;
  card_count: number;
}

export interface MistakeItem {
  questionId: number;
  stem: string;
  imageUrl: string | null;
  number: number;
  type: 'single' | 'multi';
  score: number;
  paperId: number;
  paperName: string;
  collectionId: number;
  collectionName: string;
  attemptCount: number;
  wrongCount: number;
  unansweredCount: number;
  correctCount: number;
  lastAttemptAt: string;
  lastWrongAt: string | null;
  selfLevel: SelfLevel | null;
  note: string;
  archivedAt: string | null;
  favorite: boolean;
  kpNames: string[];
  latest: {
    sessionId: number;
    sessionTitle: string;
    sessionKind: SessionKind;
    sessionSequence: number;
    answerLabels: string[];
    correctLabels: string[];
    result: string;
    missedLabels: string[];
    extraLabels: string[];
    answeredAt: string;
  } | null;
}

export interface QuestionHistory {
  question: {
    id: number;
    stem: string;
    number: number;
    type: 'single' | 'multi';
    paper_name: string;
    paper_id: number;
    options: { id: number; label: string; content: string; is_correct: boolean }[];
  };
  attempts: {
    id: number;
    sessionId: number;
    sessionTitle: string;
    kind: SessionKind;
    sequenceNumber: number;
    feedback: FeedbackMode;
    answeredAt: string;
    answerLabels: string[];
    correctLabels: string[];
    missedLabels: string[];
    extraLabels: string[];
    result: 'correct' | 'wrong' | 'unanswered';
    selfLevel: SelfLevel | null;
  }[];
  note: string;
  archivedAt: string | null;
  selfLevel: SelfLevel | null;
  favorite: boolean;
  knowledgePoints: { id: number; name: string; category: string }[];
}

/** 题目管理视图（GET /questions/:id），题目详情页用它做唯一可编辑入口 */
export interface QuestionAdmin {
  id: number;
  number: number;
  type: 'single' | 'multi';
  stem: string;
  score: number;
  image_url: string | null;
  /** >0 表示填空题（题干里的连续下划线），此时没有选项 */
  blankCount?: number;
  /** 每空一个参考答案 */
  blankAnswer?: string[];
  defaultAnalysis: string;
  personalAnalysis: { content: string; version: number; updatedAt: string } | null;
  options: { id: number; label: string; content: string; is_correct: boolean }[];
  knowledgePoints: { id: number; name: string; category: string }[];
  paper: { id: number; fullName: string; collectionId: number; collectionName: string };
  cards: { id: number; type: CardType; title: string }[];
  favorite: boolean;
}

export interface CompareItem {
  label: string;
  content: string;
  basis: string;
}

export interface TrapData {
  statement: string;
  verdict: '正确' | '错误';
  explanation: string;
  correction: string;
}

export interface Card {
  id: number;
  type: CardType;
  title: string;
  front: string;
  back: string;
  clozeText: string;
  compare: CompareItem[];
  trap: TrapData | null;
  sourceQuestionId: number | null;
  sourceAnnotationId: number | null;
  sourceKind: string;
  sourceAnalysisVersion: number | null;
  edited: boolean;
  favorite: boolean;
  studyRequirement: string | null;
  contentType: string | null;
  createdAt: string;
  updatedAt: string;
  knowledgePoints: { id: number; name: string; category: string }[];
  questions: {
    id: number;
    number: number;
    type: string;
    paperId: number;
    paperName: string;
    collectionId: number;
    collectionName: string;
  }[];
  review: {
    lastRating: CardRating | 'seen' | null;
    lastReviewedAt: string | null;
    nextDueAt: string | null;
    intervalDays: number | null;
    /** 成熟度档位：0 待确认；>=3 较稳 */
    level: number;
    stable: boolean;
    due: boolean;
  };
  needsUpdate: boolean;
  reviews?: {
    id: number;
    rating: CardRating | 'seen';
    reviewedAt: string;
    nextDueAt: string;
    intervalDays: number;
    revisions?: number;
  }[];
}

export interface CardProgress {
  total: number;
  unseen: number;
  reviewed: number;
  due: number;
  stable?: number;
  ratings: { again: number; hard: number; good: number };
}

/** 背诵会话（一轮快刷 / 只复习） */
export interface StudyGroupState {
  shown: number;
  limit: number | null;
  forward: number;
  lookback: number;
  finished: boolean;
  reason: string | null;
}

export interface StudySessionInfo {
  roundId: number;
  sessionId: number;
  mode: 'study' | 'review';
  groupSize: number;
  total: number;
  covered: number;
  remaining: number;
  group: StudyGroupState;
}

export interface StudyNextResult {
  done: boolean;
  reason?: 'group_full' | 'round_complete' | 'no_candidate';
  card?: Card;
  attemptId?: string;
  kind?: 'forward' | 'lookback';
  group?: StudyGroupState;
  round?: { covered: number; total: number };
}

export interface StudyAttemptResult {
  attemptId: string;
  effectiveRating: CardRating | 'seen';
  duplicate: boolean;
  stale: boolean;
  review: {
    exists: boolean;
    level: number;
    stable: boolean;
    dueAt: string | null;
    due: boolean;
    lastRating: CardRating | null;
    lastRatedAt: string | null;
    days: number;
    lapses: number;
    reps: number;
  };
  group?: StudyGroupState;
  round?: { covered: number; total: number };
}

export interface CardDraft {
  type: CardType;
  title?: string;
  front?: string;
  back?: string;
  clozeText?: string;
  compare?: CompareItem[];
  trap?: TrapData | null;
  knowledgePointIds?: number[];
  questionIds?: number[];
  sourceQuestionId?: number | null;
  sourceAnnotationId?: number | null;
  sourceKind?: string;
  studyRequirement?: string | null;
  contentType?: string | null;
}

export interface AppSettings {
  readingFontSize: number;
  /** 正文行距（倍数） */
  readingLineHeight: number;
  /** 正文字间距（em） */
  readingLetterSpacing: number;
  timerMinutes: number;
  autoPauseOnHidden: boolean;
  reviewIntervals: { again: number; hard: number; good: number[]; seen: number };
  showDemoNotice: boolean;
  /** 答题、交卷提示音 */
  soundEnabled: boolean;
  /** 首页顶部那一行：日期或倒计时 */
  headerMode: 'date' | 'countdown' | 'custom';
  /** 倒计时前缀，如「距离考研还有」 */
  headerLabel: string;
  /** 倒计时目标：`2026-12-19`、`2026-12-19T08:30` 或每日时刻 `20:00` */
  headerTarget: string;
  /** 倒计时到期后的文案 */
  headerDoneText: string;
  /** 自定义内容 */
  headerText: string;
}

export interface Stats {
  counts: Record<string, number>;
  fullScores: {
    id: number;
    title: string;
    sequence_number: number;
    score: number;
    max_score: number;
    completed_at: string;
    elapsed_ms: number;
    correct: number;
    wrong: number;
    unanswered: number;
  }[];
  byKindType: {
    kind: SessionKind;
    type: 'single' | 'multi';
    attempts: number;
    correct: number;
    wrong: number;
    unanswered: number;
  }[];
  repeatedErrors: {
    question_id: number;
    stem: string;
    type: string;
    number: number;
    paper_name: string;
    paper_id: number;
    attempt_count: number;
    wrong_count: number;
    last_wrong_at: string;
    kp_names: string | null;
  }[];
  kpErrors: {
    id: number;
    name: string;
    category: string;
    attempts: number;
    wrong: number;
    unanswered: number;
    question_count: number;
  }[];
  selfLatest: { level: SelfLevel | null; n: number }[];
  sessionsByKind: { kind: SessionKind; status: SessionStatus; n: number }[];
  practiceDaily: { day: string; attempts: number; correct: number }[];
  cards: {
    total: number;
    due: number;
    reviewedToday: number;
    ratingsLast30Days: { rating: CardRating | 'seen'; n: number }[];
  };
}

export interface BackupManifest {
  name: string;
  createdAt: string;
  dbFile: string;
  schemaVersion: number;
  counts: Record<string, number>;
  attachments: { name: string; size: number }[];
  note?: string;
  size?: number;
}

export interface HomeData {
  collections: CollectionSummary[];
  papers: PaperSummary[];
  inProgress: SessionSummary[];
  recent: SessionSummary[];
  dueCards: number;
  sessionCount: number;
  mistakesTotal: number;
  mistakeStats: { question_count: number; attempt_count: number; wrong_count: number | null; unanswered_count: number | null };
  demo: boolean;
}
