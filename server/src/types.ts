export interface OptionRow {
  id: number;
  question_id: number;
  label: string;
  content: string;
  is_correct: number;
  sort_order: number;
}

export interface QuestionRow {
  id: number;
  paper_id: number;
  number: number;
  type: 'single' | 'multi';
  stem: string;
  image_url: string | null;
  default_analysis: string;
  default_analysis_version: number;
  score: number;
  allow_option_shuffle: number;
  study_requirement: string | null;
  content_type: string | null;
  tags: string;
  current_version: number;
  blankCount: number;
  blankAnswer: string[];
  created_at: string;
  updated_at: string;
}

export interface OptionSnapshot {
  id: number;
  label: string;
  content: string;
  isCorrect: boolean;
  sortOrder: number;
}

export interface QuestionSnapshot {
  id: number;
  number: number;
  type: 'single' | 'multi';
  stem: string;
  imageUrl: string | null;
  score: number;
  allowOptionShuffle: boolean;
  defaultAnalysis: string;
  defaultAnalysisVersion: number;
  /** 填空题的空的个数；0 表示普通选择题/判断题 */
  blankCount: number;
  /** 每空一个参考答案；非填空题为空数组 */
  blankAnswer: string[];
  options: OptionSnapshot[];
}

export type SelfLevel = 'understand' | 'lucky' | 'dont_know';

export const SELF_LEVEL_LABELS: Record<SelfLevel, string> = {
  understand: '掌握',
  lucky: '模糊',
  dont_know: '不会',
};

export const CONTENT_TYPE_LABELS: Record<string, string> = {
  knowledge: '知识点',
  confusion: '易混点',
  wrong_option: '错误选项说明',
  supplement: '补充说明',
};

/** 六类语义角色：高亮依据是语义，不是颜色。 */
export type SemanticRole = 'core' | 'reasoning' | 'boundary' | 'distinction' | 'fact' | 'background';

export const SEMANTIC_ROLES: {
  code: SemanticRole;
  label: string;
  short: string;
  color: string;
  bg: string;
  fg: string;
  description: string;
}[] = [
  { code: 'core', label: '核心结论', short: '核心', color: 'core', bg: '#FEF3C7', fg: '#78350F', description: '本题直接考查、可独立复述的结论或对应' },
  { code: 'reasoning', label: '理解依据', short: '理解', color: 'reasoning', bg: '#DBEAFE', fg: '#1E3A8A', description: '为什么成立、证据如何支持结论、因果过程' },
  { code: 'boundary', label: '条件范围', short: '条件', color: 'boundary', bg: '#CCFBF1', fg: '#115E59', description: '时间、主体、对象、程度、范围、前提、否定/量词' },
  { code: 'distinction', label: '易混辨析', short: '辨析', color: 'distinction', bg: '#FFE4E6', fg: '#9F1239', description: '容易替换、颠倒、错配的区别与修正' },
  { code: 'fact', label: '事实对应', short: '事实', color: 'fact', bg: '#EDE9FE', fg: '#5B21B6', description: '日期、人物、会议、著作、文件名与特定事实' },
  { code: 'background', label: '背景补充', short: '补充', color: 'background', bg: '#F3F4F6', fg: '#4B5563', description: '不直接承担本题判断的铺垫、例子、扩展材料' },
];

export const SEMANTIC_ROLE_LABELS: Record<string, string> = Object.fromEntries(
  SEMANTIC_ROLES.map((r) => [r.code, r.label]),
);

export const PROCESSING_TYPES: { code: string; label: string; description: string }[] = [
  { code: 'C', label: '概念与机制', description: '需要解释定义、因果、条件、适用范围' },
  { code: 'P', label: '固定表述与对应', description: '根本、关键、核心、战略基点等与具体对象的对应' },
  { code: 'H', label: '历史与阶段', description: '人物、著作、会议、事件、时序、阶段变化' },
  { code: 'S', label: '范围与分类辨析', description: '母类/子类、必要性/可能性、全局/局部等' },
  { code: 'L', label: '并列清单与完整性', description: '同一问题下有多个须共同掌握的项目' },
  { code: 'E', label: '年度事件与文件', description: '具体日期、会议、文件及对应结果' },
];

export const REASON_CODES: { code: string; label: string; description: string }[] = [
  { code: 'supported', label: '入选依据', description: '内容正确且直接回应题目' },
  { code: 'false_claim', label: '本句错误', description: '命题本身错误，需给出具体错误与修正' },
  { code: 'pairing_mismatch', label: '对象错配', description: '结论与对象、人物、会议或文件错配' },
  { code: 'scope_mismatch', label: '范围不符', description: '属于其他范围、层级或类别' },
  { code: 'time_mismatch', label: '阶段不符', description: '阶段、时间先后或目标年份不对应' },
  { code: 'condition_missing', label: '条件缺失', description: '丢失必要条件或主体限制' },
  { code: 'overgeneralized', label: '以偏概全', description: '把部分说成全部、相对说成无条件等' },
  { code: 'relation_reversed', label: '关系倒置', description: '因果、包含、主客体或方向颠倒' },
  { code: 'not_supported', label: '依据不足', description: '材料或依据不能支持该项，但不能据此断言其普遍错误' },
  { code: 'unresolved', label: '待核对', description: '依据不清、原文缺失或来源冲突' },
];

export const CONTENT_JUDGEMENTS: { code: string; label: string }[] = [
  { code: 'true', label: '内容正确' },
  { code: 'false', label: '内容错误' },
  { code: 'context_dependent', label: '视语境而定' },
  { code: 'not_assessed', label: '未判断' },
];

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
  key_table_only: '仅速查表答案',
  proofread: '已校对',
  needs_review: '待核对',
};

export const STUDY_REQUIREMENT_LABELS: Record<string, string> = {
  memorize: '需要背诵',
  understand: '理解即可',
  direct: '直接记忆',
};

export const CARD_TYPE_LABELS: Record<string, string> = {
  qa: '问答卡',
  cloze: '挖空卡',
  compare: '易混对比卡',
  trap: '易错选项卡',
};

// 鉴权钩子挂在每个请求上，路由里直接读 req.user
declare module 'fastify' {
  interface FastifyRequest {
    user?: import('./services/authService.js').PublicUser;
  }
}
