import type { PracticeIndexItem, PracticeQuestion } from '../types';

/**
 * 答题卡用的题号列表。
 * 渐进加载时页面里只有一窗题（默认 33 道），但答题卡要显示整卷，
 * 所以没加载到的题用占位对象顶上，只带题号、题型和作答状态；点进去时再按题号加载。
 */
export function buildSheetQuestions(
  loaded: PracticeQuestion[],
  index: PracticeIndexItem[] | undefined,
  answers: Record<number, number[]> = {},
): PracticeQuestion[] {
  const withLocal = (question: PracticeQuestion) =>
    question.submitted ? question : { ...question, draft: answers[question.id] ?? question.draft };

  if (!index || index.length === 0) return loaded.map(withLocal);

  const byId = new Map(loaded.map((question) => [question.id, question]));
  return index.map((item) => {
    const question = byId.get(item.id);
    if (question) return withLocal(question);
    const draft = answers[item.id] ?? [];
    return {
      id: item.id,
      questionId: item.questionId,
      position: item.position,
      originalNumber: item.position,
      sourcePaperId: 0,
      sourcePaperName: '',
      type: item.type,
      score: 0,
      stem: '',
      imageUrl: null,
      allowOptionShuffle: false,
      options: [],
      optionOrder: 'original',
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
    } satisfies PracticeQuestion;
  });
}
