export const en = {
  waiting: 'Waiting for user',
  idle: 'Idle',
  interrupted: 'Interrupted',
  receipt: 'Session {sessionId} · Run {runId}',
  openChild: 'Open child conversation',
  parents: 'Parent conversations',
  subagents: 'Subagents',
  summary: '{running} running · {waiting} waiting · {finished} idle or finished',
  count: '{count} subagents',
  openConversation: 'Open conversation: {title}',
  runLimits: 'Run limits',
  maxDepth: 'Maximum child depth',
  maxParallel: 'Parallel children',
  modelSelection: 'Model selection',
  allowModelSelection: 'Allow the agent to choose models for subagents',
  selectionHint:
    'The agent can choose from the models below. Subagents inherit the parent model if no model is chosen.',
  inheritHint: 'Subagents inherit the parent model. Your selections are saved.',
  allowedModels: 'Allowed models',
  emptyModels: 'No models configured.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  waiting: '等待用户操作',
  idle: '空闲',
  interrupted: '已中断',
  receipt: '会话 {sessionId} · 运行 {runId}',
  openChild: '打开子对话',
  parents: '父对话',
  subagents: '子智能体',
  summary: '{running} 个运行中 · {waiting} 个等待中 · {finished} 个空闲或已结束',
  count: '{count} 个子智能体',
  openConversation: '打开对话：{title}',
  runLimits: '运行限制',
  maxDepth: '子智能体最大深度',
  maxParallel: '并行子智能体数',
  modelSelection: '模型选择',
  allowModelSelection: '允许 Agent 为子智能体选择模型',
  selectionHint: 'Agent 可从下方勾选的模型中选择。未指定模型时，子智能体沿用父 Agent 的模型。',
  inheritHint: '子智能体沿用父 Agent 的模型。已勾选的模型会保留。',
  allowedModels: '允许选择的模型',
  emptyModels: '尚未配置模型。',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    subagents: keyof typeof en;
  }
}
