import type { ProfileScopes } from '@mini-harness/scopes';
import type { Sessions } from '@mini-harness/sessions';
import type { DeliveredInput } from '@mini-harness/input/shared';
import type { Context, Plugin } from '@mini-harness/cordis';
import { assistantFailed, type NativeAssistantMessage } from '@mini-harness/llm';
import { firstUserInput } from '@mini-harness/session-transcript';

export default {
  inject: ['harnessSessions', 'harnessProfileScopes'],
  apply(
    ctx: Pick<Context, 'on' | 'fiber'> & {
      harnessSessions: Pick<Sessions, 'get' | 'inspectLog' | 'rename'>;
      harnessProfileScopes: Pick<ProfileScopes, 'context'>;
    },
  ) {
    const { harnessSessions: sessions, harnessProfileScopes: scopes } = ctx;
    ctx.on('conversation/input-delivered', (event: DeliveredInput) =>
      ctx.fiber.run(async (signal) => {
        if (event.source !== 'user' || !event.model) return;
        const { sessionId, inputEntryId, model } = event;
        if (sessions.get(sessionId)?.titleSource !== 'auto') return;
        const first = sessions.inspectLog(sessionId, firstUserInput);
        if (!first || first.id !== inputEntryId) return;
        const text = first.presentation.userText || first.presentation.label;
        if (!text) return;

        const scope = scopes.context(`session:${sessionId}`);
        const models = scope.get('harnessModels');
        if (!models) throw new Error('AI titles require the model runtime');
        const binding = models.resolve(model);
        if (!binding) throw new Error('Selected model is no longer available');
        const { capabilities } = binding;
        let answer: NativeAssistantMessage | undefined;
        await binding.stream(
          {
            model,
            systemPrompt: 'Write a short title in the language of the input. Return only the title.',
            messages: [
              { role: 'user', content: [{ type: 'text', text: text.slice(0, 2000) }], timestamp: Date.now() },
            ],
            ...(capabilities.thinkingLevels.includes('off') ? { thinkingLevel: 'off' as const } : {}),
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
} satisfies Plugin.Object;
