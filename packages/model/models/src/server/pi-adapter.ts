import {
  createModels,
  createProvider,
  defaultProviderAuthContext,
  isContextOverflow,
  lazyApi,
  type Api,
  type AssistantMessage,
  type Message,
  type Model,
} from '@earendil-works/pi-ai';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import type {
  LlmEvent,
  LlmAdapter,
  LlmRequest,
  ModelErrorKind,
  NativeAssistantMessage,
  NativeMessage,
} from '@mini-harness/llm/api';
import type { CatalogProvider } from './provider-api.ts';
import { invalid, resolveModel, type ProviderConfig } from './provider-settings.ts';
import type { PiCredentials } from './credentials.ts';

import { protocols } from './protocols.ts';

// Providers with multiple native protocols need a default for newly registered IDs.
const preferredProtocols: Readonly<Record<string, string>> = {
  azure: 'azure-openai-responses',
  'cloudflare-ai-gateway': 'openai-completions',
  fireworks: 'openai-completions',
  'github-copilot': 'openai-completions',
  opencode: 'openai-completions',
  'opencode-go': 'openai-completions',
  openrouter: 'openai-completions',
};

/** Read-only native templates and protocol execution; active providers belong to Loader Entries. */
export class PiModels {
  readonly builtin;
  readonly templates: ReadonlyMap<string, CatalogProvider>;
  constructor(readonly credentials: PiCredentials) {
    this.builtin = builtinModels({ credentials: credentials.store, authContext: this.authContext() });
    const runtime = this.builtin;
    const authContext = this.authContext();
    this.templates = new Map(
      runtime.getProviders().map((provider) => {
        const models = runtime.getModels(provider.id);
        const protocols = new Set(models.map(({ api }) => api));
        const api =
          (Object.hasOwn(preferredProtocols, provider.id) ? preferredProtocols[provider.id] : undefined) ??
          (protocols.size === 1 ? protocols.values().next().value : undefined) ??
          '';
        return [
          provider.id,
          {
            id: provider.id,
            name: provider.name,
            api,
            baseUrl: provider.baseUrl ?? '',
            canSetKey: Boolean(provider.auth.apiKey?.login),
            models,
            async authStatus(signal: AbortSignal) {
              return Boolean(await runtime.checkAuth(provider.id, { signal }));
            },
            async discoveryKey(credential, signal) {
              if (credential?.type === 'oauth') return;
              const result = await provider.auth.apiKey?.resolve({
                ctx: authContext,
                ...(credential ? { credential } : {}),
                signal,
              });
              return result?.auth.apiKey;
            },
          },
        ];
      }),
    );
  }
  authContext() {
    return {
      ...defaultProviderAuthContext(),
      env: async (name: string) => this.credentials.document.resolve(name),
    };
  }
  create(config: ProviderConfig): CatalogProvider {
    const { id } = config;
    const native = this.templates.get(id);
    if ('api' in config) {
      if (native) throw invalid('A native provider cannot replace its protocol: ' + id);
      return {
        ...config,
        canSetKey: true,
        models: config.models.map((model) => resolveModel(model, config)),
      };
    }
    if (!native) throw invalid('Unknown native provider: ' + id);
    const { baseUrl, models: definitions } = config;
    const models =
      definitions?.map(({ templateId, ...model }) => {
        const template = templateId ? native.models.find(({ id }) => id === templateId) : undefined;
        if (templateId && !template) throw invalid('Unknown native model template: ' + templateId);
        if (!template && !native.api) throw invalid('This built-in provider has no protocol for new models');
        return resolveModel(model, native, template);
      }) ?? native.models;
    return {
      ...native,
      baseUrl: baseUrl ?? native.baseUrl,
      models: baseUrl ? models.map((model) => ({ ...model, baseUrl })) : models,
      ...(baseUrl === undefined ? {} : { endpointOverride: baseUrl }),
    };
  }
  adapter(provider: CatalogProvider) {
    return new PiLlm(this, provider);
  }
}

/** This adapter captures one immutable provider generation selected by ModelBinding. */
export class PiLlm implements LlmAdapter {
  constructor(
    private readonly pi: PiModels,
    private readonly provider: CatalogProvider,
  ) {}

  classifyError(error: unknown): ModelErrorKind | undefined {
    const value = error as { status?: number; code?: string; message?: string };
    const message = String(value?.message ?? error);
    if (
      /too many images|(?:image|media|vision).{0,60}(?:limit exceeded|maximum|too large)|(?:maximum|limit).{0,40}(?:images|image size)/i.test(
        message,
      )
    )
      return 'image-limit';
    if (
      value?.code === 'context_length_exceeded' ||
      isContextOverflow({
        role: 'assistant',
        stopReason: 'error',
        errorMessage: message,
        usage: emptyUsage(),
      } as AssistantMessage)
    )
      return 'context-overflow';
    if (
      value?.status === 408 ||
      value?.status === 429 ||
      (value?.status ?? 0) >= 500 ||
      /\b(?:408|429|50[0234]|529|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b|fetch failed|rate limit|overloaded|connection (?:reset|terminated|error)|socket (?:hang up|disconnected)|before secure TLS connection/i.test(
        message,
      )
    )
      return 'transient';
    if (error instanceof Error && error.cause && error.cause !== error) {
      const kind = this.classifyError(error.cause);
      if (kind !== 'permanent') return kind;
    }
    return 'permanent';
  }

  async *stream(request: LlmRequest): AsyncIterable<LlmEvent> {
    request.signal.throwIfAborted();
    const { provider, pi } = this;
    const model =
      request.model.provider === provider.id
        ? provider.models.find(({ id }) => id === request.model.id)
        : undefined;
    if (!model) throw new Error('Model is unavailable through the Pi adapter');
    const native = pi.builtin.getProvider(provider.id);
    let runtime = pi.builtin;
    if (native && provider.endpointOverride) {
      const baseUrl = provider.endpointOverride;
      runtime = createModels({ credentials: pi.credentials.store, authContext: pi.authContext() });
      runtime.setProvider({
        ...native,
        baseUrl,
        streamSimple: (model, context, options) =>
          native.streamSimple({ ...model, baseUrl }, context, options),
      });
    } else if (!native) {
      const load = protocols.get(model.api)?.load;
      if (!load) throw new Error('Model is unavailable through the Pi adapter');
      runtime = createModels();
      runtime.setProvider(
        createProvider({
          id: provider.id,
          name: provider.name,
          baseUrl: model.baseUrl,
          ...(provider.headers ? { headers: provider.headers } : {}),
          models: [model],
          api: lazyApi(load),
          auth: {
            apiKey: {
              name: provider.id + ' API key',
              async resolve() {
                const key = await pi.credentials.key(provider, request.signal);
                return key ? { auth: { apiKey: key } } : undefined;
              },
            },
          },
        }),
      );
    }
    if (
      request.messages.some((message) => message.content.some((part) => part.type === 'image')) &&
      !model.input.includes('image')
    )
      throw new Error(
        'The selected model does not support image input. Choose an image-capable model and retry.',
      );
    const stream = runtime.streamSimple(
      model,
      {
        systemPrompt: request.systemPrompt,
        messages: request.messages.map((message) => toProviderMessage(message, model)),
        ...(request.tools
          ? {
              tools: request.tools.map(({ name, description, parameters }) => ({
                name,
                description,
                parameters,
              })),
            }
          : {}),
      },
      {
        signal: request.signal,
        ...(request.thinkingLevel && request.thinkingLevel !== 'off'
          ? { reasoning: request.thinkingLevel }
          : {}),
        ...(request.maxTokens === undefined ? {} : { maxTokens: request.maxTokens }),
        maxRetries: 0,
        identity: { userAgent: { custom: 'mini-harness' } },
      },
    );
    let finished = false;
    for await (const event of stream) {
      if (event.type === 'text_delta') yield { type: 'text-delta', text: event.delta };
      else if (event.type === 'thinking_delta') yield { type: 'thinking-delta', text: event.delta };
      else if (event.type === 'toolcall_end')
        yield { type: 'tool-call', call: structuredClone(event.toolCall) };
      else if (event.type === 'done' || event.type === 'error') {
        finished = true;
        const result = event.type === 'done' ? event.message : event.error;
        const message = fromProviderMessage(result);
        let errorKind;
        if (message.stopReason === 'error')
          errorKind = isContextOverflow(result, model.contextWindow)
            ? 'context-overflow'
            : this.classifyError(result.errorMessage);
        yield { type: 'done', message: errorKind ? { ...message, errorKind } : message };
      }
    }
    if (!finished) throw new Error('Model stream ended without a final response');
  }
}

const emptyUsage = () => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

function toProviderMessage(message: NativeMessage, selected: Model<Api>): Message {
  if (message.role === 'toolResult') {
    const { role, toolCallId, toolName, content, timestamp, state } = message;
    return {
      role,
      toolCallId,
      toolName,
      content: structuredClone([...content]),
      timestamp,
      isError: state !== 'finished',
    };
  }
  if (message.role === 'user') return { ...message, content: structuredClone([...message.content]) };
  const { providerData, ...native } = structuredClone(message);
  return {
    ...providerData,
    ...native,
    api: String(providerData?.api ?? selected.api),
    provider: native.provider ?? selected.provider,
    model: native.model ?? selected.id,
    usage: { ...emptyUsage(), ...native.usage, cost: native.usage?.cost ?? emptyUsage().cost },
  } as AssistantMessage;
}

function fromProviderMessage(message: AssistantMessage): NativeAssistantMessage {
  const { role, content, timestamp, provider, model, usage, stopReason, errorMessage, ...providerData } =
    structuredClone(message);
  const nonterminal = stopReason === 'deferred' || stopReason === 'pending';
  const reason = nonterminal ? 'error' : stopReason;
  let failure: string | undefined;
  if (nonterminal) failure = 'Nonterminal provider response: ' + stopReason;
  else if (reason === 'error' || reason === 'aborted') failure = errorMessage;
  return {
    role,
    content,
    timestamp,
    provider,
    model,
    usage: {
      ...usage,
      ...(usage.cacheWrite > 0 ||
      message.api === 'anthropic-messages' ||
      message.api === 'bedrock-converse-stream'
        ? { cacheWriteSupported: true }
        : {}),
    },
    stopReason: reason,
    ...(failure === undefined ? {} : { errorMessage: failure }),
    providerData,
  };
}
