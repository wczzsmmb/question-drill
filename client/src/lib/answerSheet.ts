import type { AnswerValue, PracticeIndexItem, PracticeQuestion } from '../types';

/**
 * 答题卡用的题号列表。
 * 渐进加载时页面里只有一窗题（默认 33 道），但答题卡要显示整卷，
 * 所以没加载到的题用占位对象顶上，只带题号、题型和作答状态；点进去时再按题号加载。
 */
export function buildSheetQuestions(
  loaded: PracticeQuestion[],
  index: PracticeIndexItem[] | undefined,
  answers: Record<number, AnswerValue> = {},
): PracticeQuestion[] {
  const withLocal = (question: PracticeQuestion) =>
    question.submitted ? question : { ...question, draft: answers[question.id] ?? question.draft };

  const questionItems = (index ?? []).filter((item) => item.kind !== 'card');
  if (questionItems.length === 0) return loaded.map(withLocal);

  const byId = new Map(loaded.map((question) => [question.id, question]));
  const items: PracticeQuestion[] = [];
  for (const item of questionItems) {
    const question = item.id === null ? undefined : byId.get(item.id);
    if (question) {
      items.push(withLocal(question));
      continue;
    }
    if (item.id === null || item.questionId === null) continue;
    const draft = answers[item.id] ?? [];
    items.push({
      id: item.id,
      questionId: item.questionId,
      position: item.position,
      originalNumber: item.position,
      sourcePaperId: 0,
      sourcePaperName: '',
      type: item.type ?? 'single',
      score: 0,
      stem: '',
      imageUrl: null,
      allowOptionShuffle: false,
      options: [],
      optionOrder: 'original',
      blankCount: item.blankCount ?? 0,
      submitted: item.submitted,
      submittedAt: null,
      draft,
      draftVersion: 0,
      draftUpdatedAt: null,
      answerMs: 0,
      analysisMs: 0,
      enterCount: 0,
      selfLevel: null,
      selfHistory: [],
      canAssess: false,
      favorite: false,
      reveal: item.result !== null,
      result: item.result,
      answer: draft,
    });
  }
  return items;
}

/** 答题卡里的知识点卡：只显示题号，不参与对错统计 */
export function sheetCards(index: { kind: 'question' | 'card'; position: number }[] | undefined) {
  return (index ?? []).filter((item) => item.kind === 'card').map((item) => item.position);
}
