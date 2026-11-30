import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bookmark,
  Check,
  ChevronRight,
  EyeOff,
  FileText,
  Layers,
  Library,
  ListChecks,
  PenLine,
  Play,
  Plus,
  Search,
  Scale,
  Star,
  Weight,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { SessionRow } from '../components/SessionRow';
import { Button } from '../components/ui/button';
import { Modal } from '../components/ui/responsive-dialog';
import { Input } from '../components/ui/form-controls';
import { Switch } from '../components/ui/switch';
import { ErrorState, LoadingState } from '../components/ui/states';
import { usePersisted } from '../hooks/use-persisted';
import { cn } from '../lib/cn';
import { useToast } from '../context/ToastContext';
import type { CollectionSummary, PaperSummary, SelfLevel, SessionSummary } from '../types';

type QuestionType = 'single' | 'multi' | 'blank';
const TYPE_LABELS: Record<QuestionType, string> = { single: '单选', multi: '多选', blank: '填空' };

type CondKind =
  | 'wrong'
  | 'unseen'
  | 'balance'
  | 'cards'
  | 'weight'
  | 'self'
  | 'type'
  | 'collection'
  | 'paper'
  | 'favorite'
  | 'search';

/** 一条加权规则的命中范围 */
type WeightScope =
  | { kind: 'wrong'; minWrong: number }
  | { kind: 'self'; level: SelfLevel }
  | { kind: 'unseen' }
  | { kind: 'favorite' }
  | { kind: 'type'; value: QuestionType }
  | { kind: 'collection'; ids: number[] }
  | { kind: 'paper'; ids: number[] };

type WeightScopeKind = WeightScope['kind'];

interface WeightRule {
  id: string;
  scope: WeightScope;
  /** 命中时的权重倍数；多条规则同时命中会连乘 */
  factor: number;
}

const WEIGHT_FACTORS = [2, 3, 5, 10, 20, 50];

/** 服务端算回来的加权效果：命中多少题、一组里预计出几道 */
interface RoamWeightStat {
  hit: number;
  expected: number;
  baseline: number;
}

interface RoamWeightPreview {
  pool: number;
  draw: number;
  groupSize: number;
  rules: RoamWeightStat[];
  boosted: RoamWeightStat;
}

/** 「加一条加权规则」里的固定选项（需要选具体范围的题集/套卷进选择器） */
const WEIGHT_RULE_OPTIONS: { key: string; label: string; scope: WeightScope }[] = [
  { key: 'wrong1', label: '错 1 次及以上的题', scope: { kind: 'wrong', minWrong: 1 } },
  { key: 'wrong2', label: '错 2 次及以上的题', scope: { kind: 'wrong', minWrong: 2 } },
  { key: 'wrong3', label: '错 3 次及以上的题', scope: { kind: 'wrong', minWrong: 3 } },
  { key: 'self-dont', label: '自评「不会」的题', scope: { kind: 'self', level: 'dont_know' } },
  { key: 'self-lucky', label: '自评「侥幸」的题', scope: { kind: 'self', level: 'lucky' } },
  { key: 'self-understand', label: '自评「掌握」的题', scope: { kind: 'self', level: 'understand' } },
  { key: 'unseen', label: '没作答过的题', scope: { kind: 'unseen' } },
  { key: 'favorite', label: '收藏过的题', scope: { kind: 'favorite' } },
  { key: 'type-single', label: '单选题', scope: { kind: 'type', value: 'single' } },
  { key: 'type-multi', label: '多选题', scope: { kind: 'type', value: 'multi' } },
  { key: 'type-blank', label: '填空题', scope: { kind: 'type', value: 'blank' } },
  { key: 'collection', label: '按题集…', scope: { kind: 'collection', ids: [] } },
  { key: 'paper', label: '按套卷…', scope: { kind: 'paper', ids: [] } },
];

const WEIGHT_SCOPE_LABELS: Record<WeightScopeKind, string> = {
  wrong: '错题次数',
  self: '自评',
  unseen: '无作答记录',
  favorite: '已收藏',
  type: '题型',
  collection: '题集',
  paper: '套卷',
};

type Cond =
  | { id: string; kind: 'wrong'; minWrong: number }
  | { id: string; kind: 'unseen' }
  | { id: string; kind: 'balance' }
  | { id: string; kind: 'cards'; every: number; types: string[]; collectionIds: number[] }
  | { id: string; kind: 'weight'; rules: WeightRule[] }
  | { id: string; kind: 'self'; level: SelfLevel }
  | { id: string; kind: 'type'; value: QuestionType }
  | { id: string; kind: 'collection'; ids: number[] }
  | { id: string; kind: 'paper'; ids: number[] }
  | { id: string; kind: 'favorite' }
  | { id: string; kind: 'search'; value: string };

interface RoamConfig {
  conds: Cond[];
  timed: boolean;
  duration: number;
  random: boolean;
  /** 选项乱序：允许打乱选项的题才乱序，真题这类依赖选项顺序的题保持原序 */
  optionRandom: boolean;
  /** 知识点卡每隔多少道题插一张 */
  cardEvery: number;
  /** whole_paper = 交卷才看解析；per_question = 答完立即看答案 */
  feedback: 'whole_paper' | 'per_question';
  /** 作答状态开关：关掉时保留选择但不生效（和计时一样） */
  statusOn: boolean;
  /** 题型开关：关掉时保留选择但不生效 */
  typeOn: boolean;
}

const CONFIG_KEY = 'kaoyan.roam.config';
const PRESET_KEY = 'kaoyan.roam.presets';

interface RoamPreset {
  id: string;
  name: string;
  config: RoamConfig;
}

const DEFAULTS: RoamConfig = {
  conds: [
    { id: 'c1', kind: 'wrong', minWrong: 1 },
    { id: 'c2', kind: 'cards', every: 5, types: [], collectionIds: [] },
    { id: 'c3', kind: 'weight', rules: [] },
  ],
  timed: true,
  duration: 60,
  random: true,
  optionRandom: false,
  cardEvery: 5,
  feedback: 'whole_paper',
  statusOn: true,
  typeOn: false,
};

const DURATIONS: { value: number; label: string }[] = [
  { value: 30, label: '0.5h' },
  { value: 60, label: '1h' },
  { value: 90, label: '1.5h' },
  { value: 120, label: '2h' },
];
const SELF_LABELS: Record<SelfLevel, string> = { dont_know: '不会', lucky: '侥幸', understand: '掌握' };
const CARD_TYPE_NAMES: Record<string, string> = { qa: '问答', cloze: '挖空', compare: '易混', trap: '易错' };

/** 每条条件一行：图标 + 名称 + 一行摘要，点击进弹窗配置，×移除 */
const COND_ICONS: Record<CondKind, LucideIcon> = {
  wrong: XCircle,
  unseen: EyeOff,
  balance: Scale,
  cards: Layers,
  weight: Weight,
  self: PenLine,
  type: ListChecks,
  collection: Library,
  paper: FileText,
  favorite: Star,
  search: Search,
};

const KIND_LABELS: Record<CondKind, string> = {
  wrong: '错题次数',
  unseen: '无作答记录',
  balance: '平衡作答',
  cards: '知识点卡',
  weight: '加权',
  self: '自评',
  type: '题型',
  collection: '题集',
  paper: '套卷',
  favorite: '已收藏',
  search: '关键词',
};

/** 老配置归一化：新版加的字段在这里补齐，避免读到旧 localStorage 就白屏 */
function normalizeConfig(raw: RoamConfig | null | undefined): RoamConfig {
  const base = raw ?? DEFAULTS;
  const rawConds = base.conds ?? [];
  const weightCond = rawConds.find((cond): cond is Extract<Cond, { kind: 'weight' }> => cond.kind === 'weight');
  const conds = rawConds.map((cond): Cond => {
    if (cond.kind === 'cards') {
      return { ...cond, every: cond.every ?? base.cardEvery ?? 5, types: cond.types ?? [], collectionIds: cond.collectionIds ?? [] };
    }
    if (cond.kind === 'weight') {
      return {
        ...cond,
        rules: (cond.rules ?? []).map((rule) => ({
          ...rule,
          id: rule.id ?? Math.random().toString(36).slice(2, 8),
          factor: Number.isFinite(rule.factor) && rule.factor > 0 ? rule.factor : 2,
        })),
      };
    }
    if (cond.kind === 'wrong') return { ...cond, minWrong: cond.minWrong ?? 1 };
    if (cond.kind === 'type') return { ...cond, value: cond.value ?? 'single' };
    if (cond.kind === 'self') return { ...cond, level: cond.level ?? 'dont_know' };
    if (cond.kind === 'collection' || cond.kind === 'paper') return { ...cond, ids: cond.ids ?? [] };
    return cond;
  });
  // 同类条件合并：老配置里可能加过多条，这里统一成每个维度一条（自评/题型保留多值）
  const of = <K extends Cond['kind']>(kind: K) => conds.filter((cond): cond is Extract<Cond, { kind: K }> => cond.kind === kind);
  const unique = <T,>(values: T[]) => Array.from(new Set(values));
  const wrongCond = of('wrong').sort((a, b) => b.minWrong - a.minWrong)[0];
  const unseenCond = of('unseen')[0];
  const balanceCond = of('balance')[0];
  const favoriteCond = of('favorite')[0];
  const cardsCond = of('cards')[0];
  const collectionCond = of('collection')[0];
  const paperCond = of('paper')[0];
  const searchCond = of('search').reverse().find((cond) => cond.value.trim());
  const selfLevels = unique(of('self').map((cond) => cond.level));
  const typeValues = unique(of('type').map((cond) => cond.value));
  // 作答状态互斥：未练过 > 错题 > 自评 > 收藏（老配置里如果叠加了，只留优先级最高的一条）
  const statusCandidate = unseenCond
    ? 'unseen'
    : wrongCond
      ? 'wrong'
      : selfLevels.length
        ? 'self'
        : favoriteCond
          ? 'favorite'
          : null;
  const keepStatus = (kind: string) => statusCandidate === kind;
  const others: Cond[] = [
    ...(collectionCond ? [{ ...collectionCond, ids: unique(of('collection').flatMap((cond) => cond.ids)) }] : []),
    ...(paperCond ? [{ ...paperCond, ids: unique(of('paper').flatMap((cond) => cond.ids)) }] : []),
    ...(searchCond ? [{ ...searchCond, value: searchCond.value.trim() }] : []),
    ...(keepStatus('wrong') && wrongCond ? [wrongCond] : []),
    ...(keepStatus('unseen') && unseenCond ? [unseenCond] : []),
    ...(balanceCond ? [balanceCond] : []),
    ...(keepStatus('favorite') && favoriteCond ? [favoriteCond] : []),
    ...(cardsCond ? [cardsCond] : []),
    ...(keepStatus('self')
      ? selfLevels.map((level): Cond => ({ id: `self-${level}`, kind: 'self', level }))
      : []),
    ...typeValues.map((value): Cond => ({ id: `type-${value}`, kind: 'type', value })),
  ];
  const weight: Extract<Cond, { kind: 'weight' }> = weightCond
    ? {
        ...weightCond,
        rules: (weightCond.rules ?? []).map((rule) => ({
          ...rule,
          id: rule.id ?? Math.random().toString(36).slice(2, 8),
          factor: Number.isFinite(rule.factor) && rule.factor > 0 ? rule.factor : 2,
        })),
      }
    : { id: 'weight', kind: 'weight', rules: [] };
  // 老的 20/25/30/40 分钟档已下线，落在新档位之外就回到 1h
  const duration = DURATIONS.some((item) => item.value === base.duration) ? base.duration : DEFAULTS.duration;
  return {
    ...DEFAULTS,
    ...base,
    duration,
    conds: [...others, weight],
    cardEvery: base.cardEvery ?? DEFAULTS.cardEvery,
    optionRandom: base.optionRandom ?? DEFAULTS.optionRandom,
    feedback: base.feedback ?? DEFAULTS.feedback,
    statusOn:
      base.statusOn ??
      rawConds.some((cond) => ['unseen', 'wrong', 'self', 'favorite'].includes(cond.kind)),
    typeOn: base.typeOn ?? rawConds.some((cond) => cond.kind === 'type'),
  };
}

/** 加权规则的一行标题：错题次数：错≥2 次 / 题型：单选 / 题集：肖八 */
function weightRuleTitle(scope: WeightScope, allCollections: CollectionSummary[], allPapers: PaperSummary[]): string {
  switch (scope.kind) {
    case 'wrong':
      return `错题次数：错 ≥${scope.minWrong} 次`;
    case 'self':
      return `自评：${SELF_LABELS[scope.level]}`;
    case 'unseen':
      return '无作答记录';
    case 'favorite':
      return '已收藏的题';
    case 'type':
      return `题型：${TYPE_LABELS[scope.value]}`;
    case 'collection':
      return `题集：${scope.ids.length ? scope.ids.map((id) => allCollections.find((item) => item.id === id)?.name ?? `#${id}`).join('、') : '未选'}`;
    case 'paper':
      return `套卷：${scope.ids.length ? scope.ids.map((id) => allPapers.find((item) => item.id === id)?.full_name ?? `#${id}`).join('、') : '未选'}`;
  }
}

/** 一条加权规则的命中范围，一句话说清楚 */
function weightScopeLabel(scope: WeightScope, allCollections: CollectionSummary[], allPapers: PaperSummary[]): string {
  switch (scope.kind) {
    case 'wrong':
      return `错≥${scope.minWrong} 次`;
    case 'self':
      return `自评「${SELF_LABELS[scope.level]}」`;
    case 'unseen':
      return '未练过';
    case 'favorite':
      return '已收藏';
    case 'type':
      return TYPE_LABELS[scope.value];
    case 'collection':
      return scope.ids.length
        ? scope.ids.map((id) => allCollections.find((item) => item.id === id)?.name ?? `#${id}`).slice(0, 2).join('、')
        : '未选题集';
    default:
      return scope.ids.length
        ? scope.ids.map((id) => allPapers.find((item) => item.id === id)?.full_name ?? `#${id}`).slice(0, 2).join('、')
        : '未选套卷';
  }
}

/** 一套条件的一句话摘要，预设列表和按钮旁都用它 */
function summaryOf(config: RoamConfig, allCollections: CollectionSummary[], allPapers: PaperSummary[]): string {
  const parts = (config.conds ?? []).map((cond) => {
    if (cond.kind === 'wrong') return `错题 ≥${cond.minWrong} 次`;
    if (cond.kind === 'unseen') return '无作答记录';
    if (cond.kind === 'balance') return '平衡作答';
    if (cond.kind === 'weight') return cond.rules.length ? `加权 ${cond.rules.length} 条` : '';
    if (cond.kind === 'search') return cond.value.trim() ? `搜索「${cond.value.trim()}」` : '';
    if (cond.kind === 'cards') {
      const range = [
        cond.types.length ? cond.types.map((type) => CARD_TYPE_NAMES[type] ?? type).join('/') : '',
        cond.collectionIds.length
          ? cond.collectionIds.map((id) => allCollections.find((item) => item.id === id)?.name ?? `#${id}`).slice(0, 2).join('、')
          : '',
      ].filter(Boolean);
      return `卡每 ${config.cardEvery} 题${range.length ? `（${range.join(' · ')}）` : ''}`;
    }
    if (cond.kind === 'self') return SELF_LABELS[cond.level];
    if (cond.kind === 'favorite') return '已收藏';
    if (cond.kind === 'type') return TYPE_LABELS[cond.value];
    if (cond.kind === 'collection')
      return cond.ids.length === 0
        ? ''
        : cond.ids.map((id) => allCollections.find((item) => item.id === id)?.name ?? `#${id}`).slice(0, 2).join('、') +
          (cond.ids.length > 2 ? ` 等 ${cond.ids.length} 个` : '');
    return cond.ids.length === 0
      ? ''
      : cond.ids.map((id) => allPapers.find((item) => item.id === id)?.full_name ?? `#${id}`).slice(0, 2).join('、') +
        (cond.ids.length > 2 ? ` 等 ${cond.ids.length} 套` : '');
  });
  const kept = parts.filter(Boolean);
  return kept.length ? kept.join(' · ') : '不限条件';
}

function newId() {
  return Math.random().toString(36).slice(2, 8);
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'h-8 min-w-[38px] shrink-0 rounded-lg border px-2 text-label tabular-nums transition-colors duration-150 active:scale-[0.98]',
        active
          ? 'border-foreground bg-foreground font-semibold text-background'
          : 'border-border text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

function Row({
  label,
  hint,
  disabled,
  children,
}: {
  label: string;
  hint?: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex min-h-12 items-center justify-between gap-3 px-3.5 py-2.5 transition-opacity',
        disabled && 'opacity-45',
      )}
      aria-disabled={disabled || undefined}
    >
      <div className="min-w-0">
        <p className={cn('text-label font-medium', disabled ? 'text-muted-foreground' : 'text-foreground')}>{label}</p>
        {hint ? <p className="mt-0.5 text-meta leading-4 text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** 漫游：一条条加条件（错题 / 套卷 / 题集 / 题型 / 自评…），条件会记住，下次打开还在 */
export default function RoamPage() {
  const navigate = useNavigate();
  const { show } = useToast();
  const [rawConfig, setRawConfig] = usePersisted<RoamConfig>(CONFIG_KEY, DEFAULTS);
  const config = useMemo(() => normalizeConfig(rawConfig), [rawConfig]);
  const setConfig = useCallback(
    (updater: RoamConfig | ((prev: RoamConfig) => RoamConfig)) => {
      setRawConfig((prev) => normalizeConfig(typeof updater === 'function' ? updater(normalizeConfig(prev)) : updater));
    },
    [setRawConfig],
  );
  const [presets, setPresets] = usePersisted<RoamPreset[]>(PRESET_KEY, []);
  const [presetOpen, setPresetOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [picker, setPicker] = useState<{ condId?: string; ruleId?: string; kind: 'collection' | 'paper' } | null>(null);
  const [cardPicker, setCardPicker] = useState<string | null>(null);
  const [weightPicker, setWeightPicker] = useState<string | null>(null);
  const [ruleAdding, setRuleAdding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const collections = useAsync<CollectionSummary[]>(() => api.get('/collections'), [], { key: '/collections' });
  const papers = useAsync<PaperSummary[]>(() => api.get('/papers'), [], { key: '/papers' });
  const recent = useAsync<{ items: SessionSummary[] }>(() => api.get('/records?kind=custom&pageSize=8'), [], { key: '/records-custom' });

  const conds = config.conds ?? [];
  const patch = (next: Partial<RoamConfig>) => setConfig((prev) => ({ ...prev, ...next }));
  const updateCond = (id: string, next: Cond) => patch({ conds: conds.map((cond) => (cond.id === id ? next : cond)) });

  const filter = useMemo(() => {
    const minWrong = Math.max(0, ...conds.filter((cond) => cond.kind === 'wrong').map((cond) => cond.minWrong));
    const selfLevels = conds.flatMap((cond) => (cond.kind === 'self' ? [cond.level] : []));
    const types = conds.flatMap((cond) => (cond.kind === 'type' ? [cond.value] : []));
    const collectionIds = conds.flatMap((cond) => (cond.kind === 'collection' ? cond.ids : []));
    const paperIds = conds.flatMap((cond) => (cond.kind === 'paper' ? cond.ids : []));
    const balanced = conds.some((cond) => cond.kind === 'balance') || undefined;
    const cardCond = conds.find((cond): cond is Extract<Cond, { kind: 'cards' }> => cond.kind === 'cards');
    const withCards = cardCond ? true : undefined;
    const weightCond = conds.find((cond): cond is Extract<Cond, { kind: 'weight' }> => cond.kind === 'weight');
    const searchCond = conds.find((cond): cond is Extract<Cond, { kind: 'search' }> => cond.kind === 'search');
    const weights = weightCond?.rules.length
      ? weightCond.rules.map((rule) => {
          const scope = rule.scope;
          if (scope.kind === 'wrong') return { kind: 'wrong' as const, factor: rule.factor, minWrong: scope.minWrong };
          if (scope.kind === 'self') return { kind: 'self' as const, factor: rule.factor, level: scope.level };
          if (scope.kind === 'type') return { kind: 'type' as const, factor: rule.factor, type: scope.value };
          if (scope.kind === 'collection') return { kind: 'collection' as const, factor: rule.factor, ids: scope.ids };
          if (scope.kind === 'paper') return { kind: 'paper' as const, factor: rule.factor, ids: scope.ids };
          return { kind: scope.kind, factor: rule.factor };
        })
      : undefined;
    return {
      balanced,
      cards: withCards,
      cardEvery: withCards ? config.cardEvery : undefined,
      feedback: config.feedback,
      cardTypes: cardCond?.types?.length ? cardCond.types : undefined,
      cardCollectionIds: cardCond?.collectionIds?.length ? cardCond.collectionIds : undefined,
      minWrong: (config.statusOn ? minWrong : 0) || undefined,
      unseenOnly: (config.statusOn && conds.some((cond) => cond.kind === 'unseen')) || undefined,
      selfLevels: config.statusOn && selfLevels.length ? selfLevels : undefined,
      collectionIds: collectionIds.length ? collectionIds : undefined,
      paperIds: paperIds.length ? paperIds : undefined,
      questionTypes: config.typeOn && types.length ? Array.from(new Set(types)) : undefined,
      favorite: (config.statusOn && conds.some((cond) => cond.kind === 'favorite')) || undefined,
      search: searchCond?.value.trim() || undefined,
      weights,
    };
  }, [conds, config.cardEvery, config.feedback, config.statusOn, config.typeOn]);

  const query = qs({
    balanced: filter.balanced,
    cards: filter.cards,
    cardEvery: filter.cardEvery,
    cardTypes: filter.cardTypes?.join(','),
    cardCollectionIds: filter.cardCollectionIds?.join(','),
    minWrong: filter.minWrong,
    unseenOnly: filter.unseenOnly,
    selfLevels: filter.selfLevels?.join(','),
    collectionIds: filter.collectionIds?.join(','),
    paperIds: filter.paperIds?.join(','),
    questionTypes: filter.questionTypes?.join(','),
    favorite: filter.favorite,
    search: filter.search,
    // 加权规则是嵌套对象，只能整串传；不传就拿不到「加权到底改了多少」的预算
    weights: filter.weights ? JSON.stringify(filter.weights) : undefined,
  });
  const preview = useAsync<{ total: number; cards: number; weights?: RoamWeightPreview }>(
    () => api.get(`/roam/preview${query}`),
    [query],
    { key: `/roam/preview${query}` },
  );
  const total = preview.data?.total ?? 0;
  const cardTotal = preview.data?.cards ?? 0;
  const weightPreview = preview.data?.weights;

  const allCollections = collections.data ?? [];
  const allPapers = papers.data ?? [];
  const roams = (recent.data?.items ?? []).filter(
    (session) => (session as SessionSummary & { scope?: string }).scope === 'roam',
  );

  // ── 固定条件区：范围 / 作答状态 / 题型 / 组卷 / 加权（固定最后） ──
  const weightCond = conds.find((cond): cond is Extract<Cond, { kind: 'weight' }> => cond.kind === 'weight');
  const wrongCond = conds.find((cond): cond is Extract<Cond, { kind: 'wrong' }> => cond.kind === 'wrong');
  const selfConds = conds.filter((cond): cond is Extract<Cond, { kind: 'self' }> => cond.kind === 'self');
  const typeConds = conds.filter((cond): cond is Extract<Cond, { kind: 'type' }> => cond.kind === 'type');
  const cardsCond = conds.find((cond): cond is Extract<Cond, { kind: 'cards' }> => cond.kind === 'cards');
  const searchCond = conds.find((cond): cond is Extract<Cond, { kind: 'search' }> => cond.kind === 'search');
  const balancedOn = conds.some((cond) => cond.kind === 'balance');
  const statusMode: 'all' | 'unseen' | 'wrong' | 'self' | 'favorite' = conds.some((cond) => cond.kind === 'unseen')
    ? 'unseen'
    : wrongCond
      ? 'wrong'
      : selfConds.length
        ? 'self'
        : conds.some((cond) => cond.kind === 'favorite')
          ? 'favorite'
          : 'all';
  const selfLevelSet = new Set(selfConds.map((cond) => cond.level));
  const typeSet = new Set(typeConds.map((cond) => cond.value));
  const rangeCollectionIds = conds.flatMap((cond) => (cond.kind === 'collection' ? cond.ids : []));
  const rangePaperIds = conds.flatMap((cond) => (cond.kind === 'paper' ? cond.ids : []));
  const cardsPerGroup = cardsCond
    ? Math.min(cardTotal, Math.floor(33 / Math.max(1, cardsCond.every ?? config.cardEvery)))
    : 0;
  const rangeCollectionLabel = rangeCollectionIds.length
    ? rangeCollectionIds.map((id) => allCollections.find((item) => item.id === id)?.name ?? `#${id}`).join('、')
    : '全部';
  const rangePaperLabel = rangePaperIds.length
    ? rangePaperIds.map((id) => allPapers.find((item) => item.id === id)?.full_name ?? `#${id}`).join('、')
    : '全部';

  /** 写回条件：加权永远保持一条、排在最后 */
  function commitConds(next: Cond[]) {
    const weight = conds.find((cond): cond is Extract<Cond, { kind: 'weight' }> => cond.kind === 'weight');
    patch({ conds: [...next.filter((cond) => cond.kind !== 'weight'), weight ?? { id: 'weight', kind: 'weight', rules: [] }] });
  }

  function replaceKinds(kinds: CondKind[], next: Cond[]) {
    commitConds([...conds.filter((cond) => !kinds.includes(cond.kind)), ...next]);
  }

  function toggleStatusOn(value: boolean) {
    patch({ statusOn: value });
    if (value && statusMode === 'all') setStatus('wrong');
  }

  function toggleTypeOn(value: boolean) {
    patch({ typeOn: value });
  }

  function setStatus(mode: 'all' | 'unseen' | 'wrong' | 'self' | 'favorite') {
    const statusKinds: CondKind[] = ['unseen', 'wrong', 'self', 'favorite'];
    if (mode === 'all') return replaceKinds(statusKinds, []);
    if (mode === 'unseen') return replaceKinds(statusKinds, [{ id: 'unseen', kind: 'unseen' }]);
    if (mode === 'favorite') return replaceKinds(statusKinds, [{ id: 'favorite', kind: 'favorite' }]);
    if (mode === 'wrong')
      return replaceKinds(statusKinds, [{ id: 'wrong', kind: 'wrong', minWrong: wrongCond?.minWrong ?? 1 }]);
    return replaceKinds(
      statusKinds,
      selfConds.length ? selfConds : [{ id: 'self-dont_know', kind: 'self', level: 'dont_know' }],
    );
  }

  function setWrongMin(minWrong: number) {
    replaceKinds(['wrong', 'unseen', 'self', 'favorite'], [{ id: 'wrong', kind: 'wrong', minWrong }]);
  }

  function toggleSelfLevel(level: SelfLevel) {
    const exists = selfLevelSet.has(level);
    if (exists && selfConds.length === 1) return; // 至少留一个档位
    const next = exists
      ? selfConds.filter((cond) => cond.level !== level)
      : [...selfConds, { id: `self-${level}`, kind: 'self' as const, level }];
    replaceKinds(['unseen', 'wrong', 'self', 'favorite'], next);
  }

  function toggleType(value: QuestionType) {
    const next = typeSet.has(value)
      ? typeConds.filter((cond) => cond.value !== value)
      : [...typeConds, { id: `type-${value}`, kind: 'type' as const, value }];
    replaceKinds(['type'], next);
  }

  function toggleBalanced() {
    replaceKinds(['balance'], balancedOn ? [] : [{ id: 'balance', kind: 'balance' }]);
  }

  function toggleCards() {
    replaceKinds(
      ['cards'],
      cardsCond ? [] : [{ id: 'cards', kind: 'cards', every: config.cardEvery, types: [], collectionIds: [] }],
    );
  }

  function openRangePicker(kind: 'collection' | 'paper') {
    const existing = conds.find((cond) => cond.kind === kind);
    if (existing) {
      setPicker({ condId: existing.id, kind });
      return;
    }
    const cond: Cond =
      kind === 'collection' ? { id: newId(), kind: 'collection', ids: [] } : { id: newId(), kind: 'paper', ids: [] };
    commitConds([...conds, cond]);
    setPicker({ condId: cond.id, kind });
  }

  function setSearch(value: string) {
    replaceKinds(['search'], value.trim() ? [{ id: 'search', kind: 'search', value }] : []);
  }

  const [searchDraft, setSearchDraft] = useState(searchCond?.value ?? '');
  useEffect(() => {
    setSearchDraft(searchCond?.value ?? '');
  }, [searchCond?.value]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchDraft !== (searchCond?.value ?? '')) setSearch(searchDraft);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  function savePreset() {
    const name = presetName.trim() || `预设 ${presets.length + 1}`;
    const next: RoamPreset = { id: newId(), name, config };
    const exists = presets.find((preset) => preset.name === name);
    setPresets(exists ? presets.map((preset) => (preset.name === name ? { ...next, id: preset.id } : preset)) : [...presets, next]);
    setPresetName('');
    show(exists ? `已更新预设「${name}」` : `已保存预设「${name}」`, 'success');
  }

  function loadPreset(preset: RoamPreset) {
    setConfig(normalizeConfig(preset.config));
    setPresetOpen(false);
    show(`已载入「${preset.name}」`, 'success');
  }

  function removePreset(id: string) {
    setPresets(presets.filter((preset) => preset.id !== id));
  }

  async function start() {
    setBusy(true);
    try {
      const created = await api.post<{ id: number }>('/roam-sessions', {
        filter,
        durationMinutes: config.timed ? config.duration : null,
        questionOrder: config.random ? 'random' : 'original',
        optionOrder: config.optionRandom ? 'random' : 'original',
      });
      navigate(`/practice/${created.id}`);
    } catch (error) {
      show((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function cardCondLabel(cond: Extract<Cond, { kind: 'cards' }>): string {
    const parts: string[] = [];
    const types = cond.types ?? [];
    const collectionIds = cond.collectionIds ?? [];
    if (types.length) parts.push(types.map((type) => CARD_TYPE_NAMES[type] ?? type).join('/'));
    if (collectionIds.length)
      parts.push(
        collectionIds
          .map((id) => allCollections.find((item) => item.id === id)?.name ?? `#${id}`)
          .slice(0, 2)
          .join('、'),
      );
    return parts.length ? parts.join(' · ') : '不限';
  }

  /** 条件行的一行摘要，超长由样式截断 */
  function condSummary(cond: Cond): string {
    switch (cond.kind) {
      case 'wrong':
        return `错 ${cond.minWrong} 次及以上`;
      case 'unseen':
        return '只出没作答过的题';
      case 'balance':
        return '各题集轮流出题';
      case 'cards':
        return `每 ${cond.every ?? config.cardEvery} 题 · ${cardCondLabel(cond)}`;
      case 'weight':
        return cond.rules.length
          ? cond.rules
              .map((rule) => `${weightScopeLabel(rule.scope, allCollections, allPapers)} ×${rule.factor}`)
              .join(' · ')
          : '未设置 · 等概率';
      case 'self':
        return `自评「${SELF_LABELS[cond.level]}」`;
      case 'type':
        return `只出${TYPE_LABELS[cond.value]}题`;
      case 'collection':
        return cond.ids.length
          ? cond.ids.map((id) => allCollections.find((item) => item.id === id)?.name ?? `#${id}`).join('、')
          : '未选题集 · 全部';
      case 'paper':
        return cond.ids.length
          ? cond.ids.map((id) => allPapers.find((item) => item.id === id)?.full_name ?? `#${id}`).join('、')
          : '未选套卷 · 全部';
      case 'favorite':
        return '只出收藏过的题';
      case 'search':
        return cond.value.trim() ? `搜索「${cond.value.trim()}」` : '关键词';
    }
  }

  function weightCondOf(condId: string | null | undefined) {
    if (!condId) return undefined;
    return conds.find((cond): cond is Extract<Cond, { kind: 'weight' }> => cond.id === condId && cond.kind === 'weight');
  }

  function patchRule(condId: string, ruleId: string, apply: (rule: WeightRule) => WeightRule) {
    const cond = weightCondOf(condId);
    if (!cond) return;
    updateCond(cond.id, { ...cond, rules: cond.rules.map((rule) => (rule.id === ruleId ? apply(rule) : rule)) });
  }

  function removeRule(condId: string, ruleId: string) {
    const cond = weightCondOf(condId);
    if (!cond) return;
    updateCond(cond.id, { ...cond, rules: cond.rules.filter((rule) => rule.id !== ruleId) });
  }

  /** 加一条加权规则；题集/套卷需要选具体范围，加完直接进选择器 */
  function addWeightRule(scope: WeightScope) {
    const cond = weightCondOf(ruleAdding);
    if (!cond) return;
    const rule: WeightRule = { id: newId(), scope, factor: 2 };
    updateCond(cond.id, { ...cond, rules: [...cond.rules, rule] });
    setRuleAdding(null);
    if (scope.kind === 'collection' || scope.kind === 'paper') {
      setWeightPicker(null);
      setPicker({ condId: cond.id, ruleId: rule.id, kind: scope.kind });
    } else {
      setWeightPicker(cond.id);
    }
  }

  /** 选完题集/套卷回到加权面板 */
  function closePicker() {
    const cond = weightCondOf(picker?.condId);
    setPicker(null);
    if (cond) setWeightPicker(cond.id);
  }

  const pickerCond = picker?.condId ? conds.find((cond) => cond.id === picker.condId) : undefined;
  const pickerRuleCond = weightCondOf(picker?.condId);
  const pickerRule = picker?.ruleId ? pickerRuleCond?.rules.find((rule) => rule.id === picker.ruleId) : undefined;
  const pickerRuleScope = pickerRule && (pickerRule.scope.kind === 'collection' || pickerRule.scope.kind === 'paper') ? pickerRule.scope : undefined;
  const pickedCollections = conds.flatMap((cond) => (cond.kind === 'collection' ? cond.ids : []));
  const pickerTargets =
    picker?.kind === 'collection'
      ? allCollections.map((item) => ({ id: item.id, label: item.name }))
      : allPapers
          // 条件里的套卷只在已选题集里挑；加权规则里的套卷不限制，方便直接挑卷加权重
          .filter(
            (paper) =>
              pickerRuleScope !== undefined || pickedCollections.length === 0 || pickedCollections.includes(paper.collection_id),
          )
          .map((paper) => ({ id: paper.id, label: paper.full_name }));
  const pickerIds = pickerRuleScope
    ? pickerRuleScope.ids
    : pickerCond && (pickerCond.kind === 'collection' || pickerCond.kind === 'paper')
      ? pickerCond.ids
      : [];

  return (
    <PageShell>
      <section className="app-card mb-2.5 px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-title font-semibold tracking-tight text-foreground">漫游</h2>
          <div className="flex shrink-0 gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => setPresetOpen(true)} className="gap-1 px-2.5">
              <Bookmark className="size-3.5" strokeWidth={2} />
              预设
            </Button>
          </div>
        </div>

        <div className="mt-3 space-y-2">
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            <Row label="题集" hint={rangeCollectionIds.length ? undefined : '不选就是全部题集'}>
              <button
                type="button"
                onClick={() => openRangePicker('collection')}
                className="inline-flex max-w-[58%] items-center gap-0.5 text-label text-muted-foreground transition-colors hover:text-foreground"
              >
                <span className="truncate">{rangeCollectionLabel}</span>
                <ChevronRight className="size-3.5 shrink-0" strokeWidth={2} />
              </button>
            </Row>
            <Row label="套卷" hint={rangePaperIds.length ? undefined : '不选就是全部套卷'}>
              <button
                type="button"
                onClick={() => openRangePicker('paper')}
                className="inline-flex max-w-[58%] items-center gap-0.5 text-label text-muted-foreground transition-colors hover:text-foreground"
              >
                <span className="truncate">{rangePaperLabel}</span>
                <ChevronRight className="size-3.5 shrink-0" strokeWidth={2} />
              </button>
            </Row>
            <div className="flex items-center gap-2 px-3.5 py-2.5">
              <Search className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
              <input
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="关键词（题干包含）"
                aria-label="题干关键词"
                className="h-7 min-w-0 flex-1 bg-transparent text-label text-foreground outline-none placeholder:text-muted-foreground"
              />
              {searchDraft ? (
                <button
                  type="button"
                  onClick={() => setSearchDraft('')}
                  aria-label="清空关键词"
                  className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3.5" strokeWidth={2.2} />
                </button>
              ) : null}
            </div>
          </div>

          <div className="rounded-lg border border-border px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-label font-semibold text-foreground">作答状态</p>
              <Switch checked={config.statusOn} onCheckedChange={toggleStatusOn} aria-label="启用作答状态筛选" />
            </div>
            <div className={cn('mt-2 flex flex-wrap gap-1.5', !config.statusOn && 'pointer-events-none opacity-45')}>
              {(
                [
                  ['all', '全部'],
                  ['unseen', '未练过'],
                  ['wrong', '错题'],
                  ['self', '自评'],
                  ['favorite', '已收藏'],
                ] as const
              ).map(([mode, label]) => (
                <Chip key={mode} active={statusMode === mode} onClick={() => setStatus(mode)}>
                  {label}
                </Chip>
              ))}
            </div>
            {statusMode === 'wrong' ? (
              <div className={cn('mt-2 flex flex-wrap items-center gap-1.5', !config.statusOn && 'pointer-events-none opacity-45')}>
                <span className="text-meta text-muted-foreground">错</span>
                {[1, 2, 3, 5].map((value) => (
                  <Chip
                    key={value}
                    active={wrongCond?.minWrong === value}
                    onClick={() => setWrongMin(value)}
                  >
                    ≥{value} 次
                  </Chip>
                ))}
              </div>
            ) : null}
            {statusMode === 'self' ? (
              <div className={cn('mt-2 flex flex-wrap items-center gap-1.5', !config.statusOn && 'pointer-events-none opacity-45')}>
                <span className="text-meta text-muted-foreground">自评</span>
                {(['dont_know', 'lucky', 'understand'] as SelfLevel[]).map((level) => (
                  <Chip key={level} active={selfLevelSet.has(level)} onClick={() => toggleSelfLevel(level)}>
                    {SELF_LABELS[level]}
                  </Chip>
                ))}
              </div>
            ) : null}
          </div>

          <div className="rounded-lg border border-border px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-label font-semibold text-foreground">题型</p>
              <Switch checked={config.typeOn} onCheckedChange={toggleTypeOn} aria-label="启用题型筛选" />
            </div>
            <div className={cn('mt-2 flex flex-wrap gap-1.5', !config.typeOn && 'pointer-events-none opacity-45')}>
              <Chip active={typeSet.size === 0} onClick={() => replaceKinds(['type'], [])}>
                全部
              </Chip>
              {(['single', 'multi', 'blank'] as QuestionType[]).map((value) => (
                <Chip key={value} active={typeSet.has(value)} onClick={() => toggleType(value)}>
                  {TYPE_LABELS[value]}
                </Chip>
              ))}
            </div>
          </div>

          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            <Row label="平衡作答" hint="均衡抽取，作答次数少者优先">
              <Switch checked={balancedOn} onCheckedChange={toggleBalanced} />
            </Row>
            <Row
              label="卡片范围"
              hint={`每 ${cardsCond?.every ?? config.cardEvery} 题插 1 张 · ${cardsCond ? cardCondLabel(cardsCond) : '不限'}`}
              disabled={!cardsCond}
            >
              <Button
                variant="secondary"
                size="sm"
                disabled={!cardsCond}
                onClick={() => cardsCond && setCardPicker(cardsCond.id)}
                className="px-2.5"
              >
                配置
              </Button>
            </Row>
            <Row label="知识点卡混排">
              <Switch checked={!!cardsCond} onCheckedChange={toggleCards} />
            </Row>
          </div>

          <div className="overflow-hidden rounded-lg border border-border">
            <button
              type="button"
              onClick={() => weightCond && setWeightPicker(weightCond.id)}
              className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/30"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                <Weight className="size-4" strokeWidth={1.8} />
              </span>
              <span className="shrink-0 text-label font-medium text-foreground">加权</span>
              <span className="min-w-0 flex-1 truncate text-right text-meta text-muted-foreground">
                {weightCond ? condSummary(weightCond) : '等概率'}
              </span>
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-meta text-muted-foreground">固定</span>
            </button>
          </div>
        </div>

        <p
          className={cn(
            'mt-2.5 text-center text-meta tabular-nums',
            !preview.loading && !preview.error && total === 0 ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {preview.loading
            ? '统计中'
            : preview.error
              ? '统计失败'
              : total === 0
                ? '这组条件没有交集 · 去掉一部分再试'
                : `范围 ${total} 题${cardTotal > 0 ? ` · 卡 ${cardTotal} 张` : ''} · 每组 ≈ 33 题${cardsPerGroup > 0 ? ` + ${cardsPerGroup} 张卡` : ''}`}
        </p>

        <div className="mt-3">
          <p className="px-0.5 pb-1.5 text-meta font-medium text-muted-foreground">作答配置</p>
          <div className="space-y-2">
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
              <Row label="计时">
                <Switch checked={config.timed} onCheckedChange={(value) => patch({ timed: value })} />
              </Row>
              <Row label="作答时长" hint={config.timed ? undefined : '开启计时后可改'} disabled={!config.timed}>
                <div className="flex shrink-0 gap-1.5">
                  {DURATIONS.map((item) => {
                    const active = config.duration === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        aria-pressed={active}
                        disabled={!config.timed}
                        onClick={() => patch({ duration: item.value })}
                        className={cn(
                          'h-8 min-w-[42px] rounded-lg border px-2 text-label tabular-nums transition-colors',
                          active
                            ? 'border-foreground bg-foreground font-semibold text-background'
                            : 'border-border text-muted-foreground hover:text-foreground',
                          !config.timed && 'cursor-not-allowed',
                        )}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </Row>
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
              <Row label="题目乱序" hint="按随机顺序作答，模拟真题体验">
                <Switch checked={config.random} onCheckedChange={(value) => patch({ random: value })} />
              </Row>
              <Row label="选项乱序" hint="仅打乱非真题选项，保持答案不变形">
                <Switch checked={config.optionRandom} onCheckedChange={(value) => patch({ optionRandom: value })} />
              </Row>
              <Row label="逐题查看解析" hint="关闭后交卷时统一显示全部解析">
                <Switch
                  checked={config.feedback === 'per_question'}
                  onCheckedChange={(value) => patch({ feedback: value ? 'per_question' : 'whole_paper' })}
                />
              </Row>
            </div>
          </div>
        </div>

        <Button
          onClick={() => void start()}
          loading={busy}
          disabled={busy || total === 0}
          className="mt-4 h-11 w-full gap-1.5 font-semibold"
        >
          <Play className="size-4" strokeWidth={2.2} />
          {total === 0 ? '无可选题目' : '开始漫游'}
        </Button>
      </section>

      <div className="flex items-baseline justify-between px-1 pb-2">
        <h2 className="text-label font-semibold text-foreground">近期记录</h2>
        {roams.length > 0 ? <span className="text-meta tabular-nums text-muted-foreground">{roams.length} 条</span> : null}
      </div>

      {recent.loading && roams.length === 0 ? (
        <div className="app-card">
          <LoadingState lines={4} />
        </div>
      ) : null}
      {recent.error ? (
        <div className="app-card">
          <ErrorState error={recent.error} onRetry={recent.reload} />
        </div>
      ) : null}
      {!recent.loading && roams.length === 0 ? (
        <div className="app-card px-4 py-6 text-center text-meta text-muted-foreground">暂无记录</div>
      ) : null}

      {roams.length > 0 ? (
        <div className="app-card mb-2.5 divide-y divide-border px-3.5">
          {roams.map((session) => (
            <SessionRow key={session.id} session={session} showTitle />
          ))}
        </div>
      ) : null}

      <Modal open={presetOpen} onClose={() => setPresetOpen(false)} title="预设">
        <div className="pb-2">
          <div className="flex gap-2">
            <Input
              value={presetName}
              onChange={(event) => setPresetName(event.target.value)}
              placeholder="预设名称（留空自动编号）"
              className="h-9 flex-1 rounded-lg border-border text-label"
              aria-label="预设名称"
            />
            <Button onClick={savePreset} className="shrink-0 font-semibold">
              保存当前
            </Button>
          </div>
          <p className="mt-2 text-meta text-muted-foreground">当前：{summaryOf(config, allCollections, allPapers)}</p>

          <div className="mt-3 space-y-1.5">
            {presets.length === 0 ? (
              <p className="py-4 text-center text-meta text-muted-foreground">暂无预设</p>
            ) : null}
            {presets.map((preset) => (
              <div key={preset.id} className="rounded-xl border border-border px-2.5 py-2">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-label font-medium text-foreground">{preset.name}</p>
                    <p className="mt-0.5 line-clamp-2 text-meta text-muted-foreground">
                      {summaryOf(normalizeConfig(preset.config), allCollections, allPapers)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadPreset(preset)}
                    className="shrink-0 rounded-lg border border-border px-2.5 py-1 text-meta text-foreground transition-colors hover:bg-muted/60"
                  >
                    载入
                  </button>
                  <button
                    type="button"
                    onClick={() => removePreset(preset.id)}
                    aria-label={`删除预设 ${preset.name}`}
                    className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <X className="size-3.5" strokeWidth={2.2} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={cardPicker !== null}
        onClose={() => setCardPicker(null)}
        title="知识点卡范围"
        footer={
          <Button onClick={() => setCardPicker(null)} className="w-full font-semibold">
            完成
          </Button>
        }
      >
        {(() => {
          const cond = conds.find((item): item is Extract<Cond, { kind: 'cards' }> => item.id === cardPicker && item.kind === 'cards');
          if (!cond) return null;
          const types = cond.types ?? [];
          const collectionIds = cond.collectionIds ?? [];
          return (
            <div className="space-y-4 pb-2">
              <section>
                <p className="mb-2 text-label font-semibold text-foreground">插入频率</p>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 3, 5, 10].map((value) => {
                    const active = (cond.every ?? config.cardEvery) === value;
                    return (
                      <Chip
                        key={value}
                        active={active}
                        onClick={() => {
                          patch({ cardEvery: value });
                          updateCond(cond.id, { ...cond, every: value });
                        }}
                      >
                        每 {value} 题
                      </Chip>
                    );
                  })}
                </div>
              </section>
              <section>
                <p className="mb-2 text-label font-semibold text-foreground">卡型</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {Object.entries(CARD_TYPE_NAMES).map(([value, label]) => {
                    const active = types.includes(value);
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          updateCond(cond.id, {
                            ...cond,
                            types: active ? types.filter((item) => item !== value) : [...types, value],
                          })
                        }
                        className={cn(
                          'flex h-10 items-center justify-between gap-2 rounded-lg border px-3 text-label transition-colors duration-150',
                          active ? 'border-foreground bg-muted/60 font-semibold text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <span>{label}</span>
                        {active ? <Check className="size-3.5 shrink-0" strokeWidth={2.2} /> : null}
                      </button>
                    );
                  })}
                </div>
              </section>
              <section>
                <p className="mb-2 text-label font-semibold text-foreground">来源题集</p>
                <div className="space-y-1.5">
                  {allCollections.map((collection) => {
                    const active = collectionIds.includes(collection.id);
                    return (
                      <button
                        key={collection.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          updateCond(cond.id, {
                            ...cond,
                            collectionIds: active
                              ? collectionIds.filter((id) => id !== collection.id)
                              : [...collectionIds, collection.id],
                          })
                        }
                        className={cn(
                          'flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left text-label transition-colors duration-150',
                          active ? 'border-foreground bg-muted/60 font-semibold text-foreground' : 'border-border text-foreground',
                        )}
                      >
                        <span className="min-w-0 truncate">{collection.name}</span>
                        <span className="flex shrink-0 items-center gap-1.5 text-meta tabular-nums text-muted-foreground">
                          {(collection.card_count ?? 0) > 0 ? `${collection.card_count} 张卡` : '无卡'}
                          {active ? <Check className="size-3.5 text-muted-foreground" strokeWidth={2.2} /> : null}
                        </span>
                      </button>
                    );
                  })}
                  {allCollections.length === 0 ? (
                    <p className="py-4 text-center text-meta text-muted-foreground">暂无题集</p>
                  ) : null}
                </div>
              </section>
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={weightPicker !== null}
        onClose={() => setWeightPicker(null)}
        title="加权规则"
        footer={
          <Button onClick={() => setWeightPicker(null)} className="w-full font-semibold">
            完成
          </Button>
        }
      >
        {(() => {
          const cond = weightCondOf(weightPicker);
          if (!cond) return null;
          return (
            <div className="space-y-2 pb-2">
              <p className="text-meta tabular-nums text-muted-foreground">
                本组 ≈ {weightPreview?.draw ?? 33} 题
                {cardsPerGroup > 0 ? ` + ${cardsPerGroup} 张知识点卡` : ''}
              </p>
              {cond.rules.length === 0 ? (
                <p className="py-3 text-center text-meta text-muted-foreground">还没有规则 · 等概率抽取</p>
              ) : null}
              {cond.rules.map((rule, index) => {
                const stat = weightPreview?.rules[index];
                const dead = stat && weightPreview && weightPreview.pool > 0 ? stat.hit === 0 : false;
                const saturated =
                  stat && weightPreview && weightPreview.pool > 0
                    ? stat.hit >= weightPreview.pool && stat.hit > 0
                    : false;
                return (
                <div key={rule.id} className="rounded-xl border border-border px-3 py-2.5">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-label font-medium text-foreground">
                        {weightRuleTitle(rule.scope, allCollections, allPapers)}
                      </p>
                      {stat ? (
                        <p className={cn('mt-1 text-meta tabular-nums', dead || saturated ? 'text-foreground' : 'text-muted-foreground')}>
                          命中 {stat.hit} 题 · 每组 ≈ {stat.expected.toFixed(1)} 题
                        </p>
                      ) : null}
                      {dead ? <p className="mt-1 text-meta text-foreground">题库里没有这类题，这条规则不会生效</p> : null}
                      {saturated ? (
                        <p className="mt-1 text-meta text-foreground">这类题已经覆盖全部题库，加权不会改变结果</p>
                      ) : null}
                    </div>
                    {rule.scope.kind === 'collection' || rule.scope.kind === 'paper' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setWeightPicker(null);
                          setPicker({ condId: cond.id, ruleId: rule.id, kind: rule.scope.kind as 'collection' | 'paper' });
                        }}
                        className="shrink-0 rounded-lg border border-border px-2 py-1 text-meta text-foreground transition-colors hover:bg-muted/60"
                      >
                        {rule.scope.ids.length ? '改范围' : '选范围'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => removeRule(cond.id, rule.id)}
                      aria-label="删除这条加权规则"
                      className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <X className="size-3.5" strokeWidth={2.2} />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {WEIGHT_FACTORS.map((factor) => (
                      <Chip
                        key={factor}
                        active={rule.factor === factor}
                        onClick={() => patchRule(cond.id, rule.id, (item) => ({ ...item, factor }))}
                      >
                        ×{factor}
                      </Chip>
                    ))}
                  </div>
                </div>
                );
              })}
              <Button variant="secondary" onClick={() => setRuleAdding(cond.id)} className="w-full gap-1 font-semibold">
                <Plus className="size-4" strokeWidth={2.2} />
                加一条规则
              </Button>
            </div>
          );
        })()}
      </Modal>

      <Modal open={ruleAdding !== null} onClose={() => setRuleAdding(null)} title="加一条加权规则">
        <div className="divide-y divide-border">
          {WEIGHT_RULE_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => addWeightRule(option.scope)}
              className="flex w-full items-center justify-between gap-3 py-3 text-left transition-colors active:opacity-70"
            >
              <span className="min-w-0 truncate text-label font-medium text-foreground">{option.label}</span>
              <Plus className="size-4 shrink-0 text-muted-foreground" strokeWidth={2} />
            </button>
          ))}
        </div>
      </Modal>

      <Modal
        open={picker !== null}
        onClose={closePicker}
        title={picker?.kind === 'paper' ? '选套卷' : '选题集'}
        footer={
          <Button onClick={closePicker} className="w-full font-semibold">
            完成
          </Button>
        }
      >
        <div className="space-y-1.5 pb-1">
          {pickerTargets.map((target) => {
            const active = pickerIds.includes(target.id);
            return (
              <button
                key={target.id}
                type="button"
                onClick={() => {
                  const ids = active ? pickerIds.filter((id) => id !== target.id) : [...pickerIds, target.id];
                  if (pickerRule && picker?.condId) {
                    patchRule(picker.condId, pickerRule.id, (rule) =>
                      rule.scope.kind === 'collection' || rule.scope.kind === 'paper'
                        ? { ...rule, scope: { ...rule.scope, ids } }
                        : rule,
                    );
                    return;
                  }
                  if (!pickerCond) return;
                  updateCond(pickerCond.id, { ...pickerCond, ids } as Cond);
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left text-label transition-colors duration-150',
                  active ? 'border-foreground bg-muted/60 font-semibold text-foreground' : 'border-border text-foreground',
                )}
              >
                <span className="min-w-0 truncate">{target.label}</span>
                {active ? <span className="shrink-0 text-meta text-muted-foreground">已选</span> : null}
              </button>
            );
          })}
          {pickerTargets.length === 0 ? (
            <p className="py-6 text-center text-meta text-muted-foreground">暂无可选项</p>
          ) : null}
        </div>
      </Modal>
    </PageShell>
  );
}
