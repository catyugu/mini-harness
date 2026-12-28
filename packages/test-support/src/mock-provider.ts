import { createServer, type Server } from 'node:http';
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
  const server: Server = createServer(async (req, res) => {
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
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push(request);
      const id = 'chatcmpl-mini-harness-' + requests.length;
      const item = (delta: Record<string, unknown>, finish_reason: string | null) =>
        JSON.stringify({
          id,
          object: 'chat.completion.chunk',
          created: 1,
          model: 'mock-model',
          choices: [{ index: 0, delta, finish_reason }],
        });
      const answer = reply
        ? await reply({
            messages: request.messages.map(
              (message: { role: string; content: string | { text?: string }[] }) => ({
                ...message,
                content: Array.isArray(message.content)
                  ? message.content.map((part: { text?: string }) => part.text ?? '').join('')
                  : message.content,
              }),
            ),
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
        res.write('data: ' + item({ role: 'assistant', content: text.slice(0, 5) }, null) + '\n\n');
        res.write('data: ' + item({ content: text.slice(5) }, null) + '\n\n');
        res.write('data: ' + item({}, 'stop') + '\n\n');
        if (typeof answer !== 'string')
          res.write(
            'data: ' +
              JSON.stringify({ ...JSON.parse(item({}, null)), choices: [], usage: answer.usage }) +
              '\n\n',
          );
      } else if (Symbol.asyncIterator in answer) {
        res.write('data: ' + item({ role: 'assistant' }, null) + '\n\n');
        for await (const content of answer) res.write('data: ' + item({ content }, null) + '\n\n');
        res.write('data: ' + item({}, 'stop') + '\n\n');
      } else {
        const calls = 'tools' in answer ? answer.tools : [answer];
        if (answer.thinking) {
          const chunks = typeof answer.thinking === 'string' ? [answer.thinking] : answer.thinking;
          for await (const reasoning_content of chunks)
            res.write('data: ' + item({ role: 'assistant', reasoning_content }, null) + '\n\n');
        }
        if (answer.text)
          res.write('data: ' + item({ role: 'assistant', content: answer.text }, null) + '\n\n');
        res.write(
          'data: ' +
            item(
              {
                role: 'assistant',
                tool_calls: calls.map(({ tool, args, callId }, index) => ({
                  index,
                  id: callId ?? 'call_' + id + '_' + index,
                  type: 'function',
                  function: { name: tool, arguments: JSON.stringify(args) },
                })),
              },
              null,
            ) +
            '\n\n',
        );
        res.write('data: ' + item({}, 'tool_calls') + '\n\n');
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
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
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
  const config: FixtureProvider = { id, ...row.config.providers[id] };
  return { ...config, models: config.models.map((model) => ({ ...model, input: [...model.input] })) };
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
export async function createTestHome(
  reply?: Parameters<typeof createMockProvider>[0],
  distribution?: string,
) {
  const mock = await createMockProvider(reply);
  try {
    const { root, paths } = createFixturePaths(mock.url, distribution);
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
