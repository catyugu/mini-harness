import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, symlinkSync } from 'node:fs';
import { parse, stringify } from 'yaml';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPaths, ensurePaths } from '@mini-harness/environment';
import { writeAtomic, writeJson } from '@mini-harness/file-io';
import type { ProviderModelDefinition } from '@mini-harness/pi-administration/shared';

export interface MockProvider {
  url: string;
  requests: Record<string, unknown>[];
  discoveryAuthorizations: (string | undefined)[];
  close(): Promise<void>;
}

interface MockUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_tokens_details?: { cached_tokens: number };
}

type MockToolCall = { tool: string; args: Record<string, unknown>; callId?: string };

type MockAnswer =
  | { text: string; usage: MockUsage }
  | string
  | AsyncIterable<string>
  | { overflow: 'context' | 'image' }
  | ((MockToolCall | { tools: MockToolCall[] }) & {
      text?: string;
      thinking?: string | AsyncIterable<string>;
    });

export async function createMockProvider(
  reply?: (request: { messages: { role: string; content: string }[] }) => MockAnswer | Promise<MockAnswer>,
): Promise<MockProvider> {
  const requests: Record<string, unknown>[] = [];
  const discoveryAuthorizations: (string | undefined)[] = [];
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      discoveryAuthorizations.push(req.headers.authorization);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'mock-model', name: 'Published name' },
            {
              id: 'discovered-model',
              display_name: 'Discovered Model',
              context_length: 65536,
              max_output_tokens: 2048,
            },
            { id: 'discovered-model' },
          ],
        }),
      );
      return;
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(404);
      res.end();
      return;
    }
    try {
      const request = (await json(req)) as {
        messages: { role: string; content: string | { text?: string }[] }[];
      };
      requests.push(request);
      const id = 'chatcmpl-mini-harness-' + requests.length;
      const frame = (payload: Record<string, unknown>) =>
        res.write(
          'data: ' +
            JSON.stringify({
              id,
              object: 'chat.completion.chunk',
              created: 1,
              model: 'mock-model',
              ...payload,
            }) +
            '\n\n',
        );
      const chunk = (delta: Record<string, unknown>, finish_reason: string | null = null) =>
        frame({ choices: [{ index: 0, delta, finish_reason }] });
      const answer = reply
        ? await reply({
            messages: request.messages.map((message) => ({
              ...message,
              content: Array.isArray(message.content)
                ? message.content.map((part) => part.text ?? '').join('')
                : message.content,
            })),
          })
        : 'Mock response';
      if (typeof answer === 'object' && 'overflow' in answer) {
        const message = answer.overflow === 'context' ? 'maximum context length exceeded' : 'Too many images';
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              message,
              code: answer.overflow === 'context' ? 'context_length_exceeded' : 'invalid_image',
            },
          }),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      if (typeof answer === 'string' || 'usage' in answer) {
        const text = typeof answer === 'string' ? answer : answer.text;
        chunk({ role: 'assistant', content: text.slice(0, 5) });
        chunk({ content: text.slice(5) });
        chunk({}, 'stop');
        if (typeof answer !== 'string') frame({ choices: [], usage: answer.usage });
      } else if (Symbol.asyncIterator in answer) {
        chunk({ role: 'assistant' });
        for await (const content of answer) chunk({ content });
        chunk({}, 'stop');
      } else {
        const calls = 'tools' in answer ? answer.tools : [answer];
        if (answer.thinking) {
          const chunks = typeof answer.thinking === 'string' ? [answer.thinking] : answer.thinking;
          for await (const reasoning_content of chunks) chunk({ role: 'assistant', reasoning_content });
        }
        if (answer.text) chunk({ role: 'assistant', content: answer.text });
        chunk({
          role: 'assistant',
          tool_calls: calls.map(({ tool, args, callId }, index) => ({
            index,
            id: callId ?? 'call_' + id + '_' + index,
            type: 'function',
            function: { name: tool, arguments: JSON.stringify(args) },
          })),
        });
        chunk({}, 'tool_calls');
      }
      res.end('data: [DONE]\n\n');
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(500);
      res.end(String(error));
    }
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No mock provider port');
  return {
    url: 'http://127.0.0.1:' + address.port + '/v1',
    requests,
    discoveryAuthorizations,
    close: () =>
      new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

export function fixtureProfileFile(home: string) {
  return join(home, 'profiles', 'web', 'cordis.patch.yml');
}

interface FixtureProvider {
  id: string;
  name: string;
  api: string;
  baseUrl: string;
  apiKeyEnv?: string;
  models: ProviderModelDefinition[];
}

export function readProviderConfiguration(home: string, id = 'local-mock') {
  const profile = parse(readFileSync(fixtureProfileFile(home), 'utf8'));
  const row = profile.find((entry: { id?: string }) => entry.id === 'pi');
  return { id, ...row.config.providers[id] } as FixtureProvider;
}

export function writeProviderConfiguration(home: string, configuration: FixtureProvider) {
  const file = fixtureProfileFile(home);
  const profile = parse(readFileSync(file, 'utf8'));
  const row = profile.find((entry: { id?: string }) => entry.id === 'pi');
  const { id, ...provider } = configuration;
  row.config.providers[id] = provider;
  writeAtomic(file, stringify(profile));
}

export function createFixturePaths(
  mockUrl: string,
  distribution = dirname(fileURLToPath(import.meta.resolve('@catyugu/mini-harness/package.json'))),
) {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-e2e-'));
  try {
    return prepareHome(root, mockUrl, distribution);
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function prepareHome(root: string, mockUrl: string, distribution: string) {
  const cwd = join(root, 'workspace');
  mkdirSync(cwd);
  const home = getPaths(cwd, { MINI_HARNESS_HOME: join(root, 'home') });
  const paths = { ...home, plugins: join(home.home, 'plugins') };
  ensurePaths(paths);
  mkdirSync(paths.plugins, { mode: 0o700 });
  const configuration = {
    name: 'local-mock',
    baseUrl: mockUrl,
    api: 'openai-completions',
    apiKeyEnv: 'LOCAL_MOCK_API_KEY',
    models: [
      {
        id: 'mock-model',
        name: 'Mock Model',
        thinkingLevels: { off: null },
        input: ['text'],
        contextWindow: 32768,
        maxTokens: 1024,
      },
    ],
  };
  writeAtomic(
    join(paths.home, '.credentials.yaml'),
    'version: 1\nrefs:\n  LOCAL_MOCK_API_KEY: local-test-only\n',
  );
  const shared = [
    { id: 'conversation-title', disabled: true },
    { id: 'pi', config: { providers: { 'local-mock': configuration } } },
    { id: 'recent-model', config: { model: { provider: 'local-mock', id: 'mock-model' } } },
  ];
  for (const name of ['web', 'headless']) {
    const profile = join(paths.home, 'profiles', name);
    writeJson(join(profile, 'package.json'), {
      name: 'mini-harness-profile-' + name,
      private: true,
      type: 'module',
      miniHarness: {
        profile: parse(readFileSync(join(distribution, 'profiles', 'defaults', name + '.yml'), 'utf8')),
      },
    });
    writeJson(join(profile, 'cordis.patch.yml'), shared);
  }
  // The fixture represents an already prepared local plugin environment.
  for (const directory of [
    paths.home,
    ...['web', 'headless'].map((name) => join(paths.home, 'profiles', name)),
  ]) {
    const scope = join(directory, 'node_modules', '@catyugu');
    mkdirSync(scope, { recursive: true });
    symlinkSync(distribution, join(scope, 'mini-harness'), 'junction');
  }
  return { root, paths };
}

/** Own a temporary Home and local model endpoint. Stop any hosts before closing it. */
export async function createTestHome(reply?: Parameters<typeof createMockProvider>[0]) {
  const mock = await createMockProvider(reply);
  try {
    const { root, paths } = createFixturePaths(mock.url);
    return {
      root,
      paths,
      mock,
      async close() {
        try {
          await mock.close();
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await mock.close();
    throw error;
  }
}
