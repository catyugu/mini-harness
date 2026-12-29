import {
  createModels,
  createProvider,
  defaultProviderAuthContext,
  envApiKeyAuth,
  isContextOverflow,
  lazyApi,
  type Api,
  type Credential,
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
} from '@mini-harness/llm';
import { invalid, resolveModel, type ProviderConfig, type ProviderConnection } from './provider-settings.ts';
import type { PiCredentials } from './credentials.ts';

import { protocols } from './protocols.ts';

export type CatalogModel = Model<Api>;
export interface CatalogProvider extends ProviderConnection {
  id: string;
  name: string;
  canSetKey: boolean;
  models: readonly CatalogModel[];
  apiKeyEnv?: string;
  headers?: Record<string, string | null>;
  /** Must settle on abort, including the provider's authentication deadline. */
  authStatus(signal: AbortSignal): Promise<boolean>;
  endpointOverride?: string;
  discoveryKey(credential: Credential | undefined, signal: AbortSignal): Promise<string | undefined>;
}

/** Native catalog and protocol execution; active providers belong to the Pi plugin. */
export class PiModels {
  readonly builtin;
  constructor(readonly credentials: PiCredentials) {
    this.builtin = builtinModels({ credentials: credentials.store, authContext: this.authContext() });
  }

  native(id: string): CatalogProvider | undefined {
    const runtime = this.builtin;
    const provider = runtime.getProvider(id);
    if (!provider) return;
    const models = runtime.getModels(id);
    const apis = new Set(models.map(({ api }) => api));
    // Mixed-protocol native catalogs prefer their standard compatible connection for independent models.
    let api = '';
    if (apis.size === 1) api = apis.values().next().value ?? '';
    else if (apis.has('azure-openai-responses')) api = 'azure-openai-responses';
    else if (apis.has('openai-completions')) api = 'openai-completions';
    const authContext = this.authContext();
    return {
      id,
      name: provider.name,
      api,
      baseUrl: provider.baseUrl ?? '',
      canSetKey: Boolean(provider.auth.apiKey?.login),
      models,
      async authStatus(signal) {
        return Boolean(await runtime.checkAuth(id, { signal }));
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
    };
  }

  authContext() {
    return {
      ...defaultProviderAuthContext(),
      env: async (name: string) => this.credentials.document.resolve(name),
    };
  }
  create(config: ProviderConfig): CatalogProvider {
    const { id } = config;
    const native = this.native(id);
    if ('api' in config) {
      if (native) throw invalid('providers.' + id + '.api: cannot replace a native provider protocol');
      const auth = envApiKeyAuth(id + ' API key', config.apiKeyEnv ? [config.apiKeyEnv] : []);
      const ctx = this.authContext();
      const discoveryKey: CatalogProvider['discoveryKey'] = async (credential, signal) => {
        if (credential?.type === 'oauth') return;
        const result = await auth.resolve({ ctx, ...(credential ? { credential } : {}), signal });
        return result?.auth.apiKey;
      };
      return {
        ...config,
        canSetKey: true,
        models: config.models.map((model, i) => resolveModel(model, config, i)),
        discoveryKey,
        authStatus: async (signal) => Boolean(await discoveryKey(this.credentials.stored(id), signal)),
      };
    }
    if (!native) throw invalid('providers.' + id + ': unknown native provider');
    const { baseUrl, models: definitions } = config;
    const models =
      definitions?.map(({ templateId, ...model }, i) => {
        const template = templateId ? native.models.find(({ id }) => id === templateId) : undefined;
        if (templateId && !template)
          throw invalid('providers.' + id + '.models[' + i + '].templateId: unknown native template');
        if (!template && !native.api)
          throw invalid(
            'providers.' + id + '.models[' + i + '].templateId: required for this native provider',
          );
        return resolveModel(model, native, i, template);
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
  private readonly runtime;

  constructor(
    pi: PiModels,
    private readonly provider: CatalogProvider,
  ) {
    const native = pi.builtin.getProvider(provider.id);
    if (native && !provider.endpointOverride) {
      this.runtime = pi.builtin;
      return;
    }
    this.runtime = createModels({ credentials: pi.credentials.store, authContext: pi.authContext() });
    if (native) {
      const baseUrl = provider.endpointOverride!;
      this.runtime.setProvider({
        ...native,
        baseUrl,
        streamSimple: (model, context, options) =>
          native.streamSimple({ ...model, baseUrl }, context, options),
      });
    } else {
      const load = protocols.get(provider.api)?.load;
      if (!load) throw new Error('Model is unavailable through the Pi adapter');
      this.runtime.setProvider(
        createProvider({
          id: provider.id,
          name: provider.name,
          baseUrl: provider.baseUrl,
          ...(provider.headers ? { headers: provider.headers } : {}),
          models: provider.models,
          api: lazyApi(load),
          auth: {
            apiKey: envApiKeyAuth(provider.id + ' API key', provider.apiKeyEnv ? [provider.apiKeyEnv] : []),
          },
        }),
      );
    }
  }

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
    const { provider } = this;
    const model =
      request.model.provider === provider.id
        ? provider.models.find(({ id }) => id === request.model.id)
        : undefined;
    if (!model) throw new Error('Model is unavailable through the Pi adapter');
    if (
      request.messages.some((message) => message.content.some((part) => part.type === 'image')) &&
      !model.input.includes('image')
    )
      throw new Error(
        'The selected model does not support image input. Choose an image-capable model and retry.',
      );
    const stream = this.runtime.streamSimple(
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
  if (message.role !== 'assistant') {
    const content = structuredClone(message.content) as (typeof message.content)[number][];
    if (message.role === 'user') return { ...message, content };
    const { role, timestamp, toolCallId, toolName, state } = message;
    return { role, timestamp, toolCallId, toolName, isError: state !== 'finished', content };
  }
  const { providerData, ...native } = structuredClone(message);
  const defaults = emptyUsage();
  return {
    ...providerData,
    ...native,
    api: String(providerData?.api ?? selected.api),
    provider: native.provider ?? selected.provider,
    model: native.model ?? selected.id,
    usage: { ...defaults, ...native.usage, cost: native.usage?.cost ?? defaults.cost },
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
