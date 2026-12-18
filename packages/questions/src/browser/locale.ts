import type { LocaleDictOf } from '@mini-harness/client-locale/client';

export const en = {
  waitSeconds: 'Time to wait for an answer (seconds)',
  waiting: 'Awaiting an answer',
  pending: 'Pending',
  answered: 'Answered',
  closed: 'Closed',
  secondsLeft: '{seconds} s left',
  selectOne: 'Select one answer',
  selectMany: 'Select one or more',
  skipped: 'Skipped',
  recommended: 'Recommended',
  addCustom: 'Add a custom answer',
  customAnswer: 'Custom answer',
  waitingTitle: '{count} questions awaiting answers',
  pendingTitle: '{count} questions to answer',
  blocked: 'Finish the approval or stop the response to submit an answer.',
  previousQuestion: 'Previous question',
  nextQuestion: 'Next question',
  page: '{page} of {count}',
  undoSkip: 'Undo skip',
  skipQuestion: 'Skip question',
  skipAll: 'Skip all',
  useRecommended: 'Use recommended',
  submit: 'Submit',
  openQuestions: 'Open questions',
} as const;
export const zh = {
  waitSeconds: '等待回答的时间（秒）',
  waiting: '等待回答',
  pending: '待处理',
  answered: '已回答',
  closed: '已关闭',
  secondsLeft: '剩余 {seconds} 秒',
  selectOne: '选择一个答案',
  selectMany: '选择一个或多个答案',
  skipped: '已跳过',
  recommended: '推荐',
  addCustom: '添加自定义回答',
  customAnswer: '自定义回答',
  waitingTitle: '{count} 个问题等待回答',
  pendingTitle: '需要回答 {count} 个问题',
  blocked: '请完成审批或停止回复后再提交答案。',
  previousQuestion: '上一个问题',
  nextQuestion: '下一个问题',
  page: '第 {page} 个，共 {count} 个',
  undoSkip: '撤销跳过',
  skipQuestion: '跳过问题',
  skipAll: '全部跳过',
  useRecommended: '使用推荐答案',
  submit: '提交',
  openQuestions: '打开问题',
} satisfies LocaleDictOf<'questions'>;
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    questions: keyof typeof en;
  }
}
