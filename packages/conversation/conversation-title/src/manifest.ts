import type { AcceptedInput } from '@mini-harness/conversation-execution/api';
import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { assistantFailed, type NativeAssistantMessage } from '@mini-harness/llm/api';
import { thinkingLevels } from '@mini-harness/llm/vocabulary';
import { selectModel } from '@mini-harness/models/selection';
import { firstInputText } from './input.ts';

export const metadata: PluginInfo = {
  title: 'AI Conversation Titles',
  description: 'Generate a short title from the first user message using the conversation model.',
};

const plugin: Plugin.Object = {
  inject: ['harnessSessions', 'harnessProfileScopes'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    const scopes = ctx.harnessProfileScopes;
    ctx.on('runs/input-accepted', (event: AcceptedInput) =>
      ctx.fiber.run(async (signal) => {
        if (event.source !== 'user' || !event.model) return;
        const { sessionId, inputEntryId, model } = event;
        const text = firstInputText(sessions, sessionId, inputEntryId);
        if (!text) return;

        const scope = scopes.context(`session:${sessionId}`);
        const models = scope.get('harnessModels');
        if (!models) throw new Error('AI titles require the model runtime');
        const binding = selectModel(models, [model]);
        const { capabilities } = binding;
        const thinkingLevel =
          thinkingLevels.find((level) => capabilities.thinkingLevels?.includes(level)) ?? 'off';
        let answer: NativeAssistantMessage | undefined;
        await binding.stream(
          {
            model,
            systemPrompt: 'Write a short title in the language of the input. Return only the title.',
            messages: [
              { role: 'user', content: [{ type: 'text', text: text.slice(0, 2000) }], timestamp: Date.now() },
            ],
            thinkingLevel,
            maxTokens: Math.min(64, capabilities.maxTokens),
            signal,
          },
          (event) => {
            if (event.type === 'done') answer = event.message;
          },
        );
        signal.throwIfAborted();
        if (!answer || assistantFailed(answer))
          throw new Error(answer?.errorMessage || 'Could not generate a conversation title');
        const title = answer.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
        if (!title) throw new Error('The model returned an empty conversation title');
        sessions.rename(sessionId, title, 'auto');
      }),
    );
  },
};

export default plugin;
