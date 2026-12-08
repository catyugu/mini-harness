import { sendRun } from '../support/runs.ts';
import { runTool } from '@mini-harness/tools/execution';
import type { NativeMessage } from '@mini-harness/llm/api';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parse } from 'yaml';
import { writeText, writeJson } from '@mini-harness/platform/json';
import { getPaths, ensurePaths } from '@mini-harness/platform/paths';
import { allowsDetachment, initializeProfile } from '@mini-harness/host/profile';
import { bootProfile } from '@mini-harness/host/application';
import { createFixturePaths, createMockProvider } from '../support/mock-provider.ts';

const launch = { interactive: false, shutdown() {} };

test('Web runs with management disabled and persists edits to the sole user layer', async (t) => {
  const mock = await createMockProvider();
  const { paths, root } = createFixturePaths(mock.url);
  t.after(async () => {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const file = join(paths.home, 'profiles', 'web', 'cordis.yml');
  const supplied = parse(readFileSync(file, 'utf8'));
  supplied.plugins.push({ id: 'plugins', disabled: true });
  writeJson(file, supplied);
  const app = await bootProfile('web', paths, launch);
  try {
    const { harnessLoader: loader, harnessProfile: profile } = app.ctx;
    assert.equal(loader.get('plugins')?.fiber, undefined);
    assert.ok(app.ctx.get('harnessWeb'));
    await assert.rejects(
      profile.update({ plugins: [{ id: 'core:transport', disabled: true }] }),
      /Required plugin core:web-server is inactive/,
    );
    assert.ok(app.ctx.get('harnessWeb'));
    assert.ok(app.ctx.harnessGateway.bootstrap().ui.some(({ id }) => id === 'files'));
    assert.equal(loader.get('layout'), undefined);
    assert.ok(app.ctx.harnessGateway.bootstrap().ui.some(({ id }) => id === 'layout'));
    await profile.update({
      plugins: [
        { id: 'layout', disabled: true },
        { id: 'file-preview', disabled: true },
      ],
    });
    assert.ok(!app.ctx.harnessGateway.bootstrap().ui.some(({ id }) => id === 'layout'));
    const saved = parse(readFileSync(file, 'utf8'));
    assert.deepEqual(saved.include, supplied.include);
    assert.deepEqual(
      saved.plugins.map(({ id }: { id: string }) => id),
      ['conversation-title', 'plugins', 'layout', 'file-preview'],
    );
  } finally {
    await app.close();
  }
  const reopened = await bootProfile('web', paths, launch);
  try {
    assert.equal(reopened.ctx.harnessLoader.get('file-preview')?.fiber, undefined);
    const session = await reopened.ctx.harnessSessions.create();
    assert.equal(await sendRun(reopened.ctx, session.id, 'Profile after restart'), 'Mock response');
  } finally {
    await reopened.close();
  }
});

test('YAML includes use npm exports and declaring-file paths while CLI overrides stay temporary', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = getPaths(root, { MINI_HARNESS_HOME: join(root, 'home') });
  ensurePaths(paths);
  const directory = initializeProfile('custom', paths);
  const file = join(directory, 'cordis.yml');
  const bundle = join(directory, 'node_modules', 'profile-bundle');
  const fragment = join(bundle, 'provider.yml');
  writeJson(join(bundle, 'package.json'), {
    name: 'profile-bundle',
    type: 'module',
    exports: { './default.yml': './provider.yml', './consumer': './consumer.js' },
  });
  writeText(
    join(bundle, 'provider.mjs'),
    `
    import { Context } from 'mini-harness/cordis';
    export default function(ctx, config) {
      if (!(ctx instanceof Context)) throw new Error('Duplicated Cordis runtime');
      ctx.provide('profileValue', config.value ?? 'default');
    }
  `,
  );
  const disabledTrace = join(root, 'disabled.log');
  writeText(
    join(bundle, 'disabled.mjs'),
    `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(disabledTrace)}, 'imported'); export default () => {};`,
  );
  writeText(
    join(bundle, 'consumer.js'),
    `
    export const inject = ['profileValue'];
    export function apply(ctx, config) { ctx.provide('profileResult', ctx.profileValue + config.suffix); }
  `,
  );
  writeJson(fragment, {
    plugins: [
      {
        id: 'removable',
        module: 'cordis:group',
        isolate: ['profileValue'],
        entries: [{ id: 'provider', module: './provider.mjs', config: { value: 'scoped' } }],
      },
      { id: 'consumer', module: 'profile-bundle/consumer', config: { suffix: '!' } },
      { id: 'provider', module: './provider.mjs', config: { value: 'base', inheritedOnly: true } },
      { id: 'disabled', module: './disabled.mjs', disabled: true },
      {
        id: 'group',
        module: 'cordis:group',
        isolate: ['profileValue', 'profileResult'],
        entries: [
          { id: 'provider', module: './provider.mjs', config: { value: 'group', inheritedOnly: true } },
          {
            id: 'nested',
            module: 'cordis:group',
            entries: [{ id: 'consumer', module: 'profile-bundle/consumer', config: { suffix: '.' } }],
          },
        ],
      },
    ],
  });
  writeJson(file, {
    include: ['profile-bundle/default.yml'],
    plugins: [{ id: 'provider', config: { value: 'user' } }],
  });
  const extra = join(root, 'extra.yml');
  writeJson(extra, { plugins: [{ id: 'provider', config: { value: 'temporary' } }] });
  const app = await bootProfile('custom', paths, { ...launch, patches: [extra] });
  try {
    assert.equal(app.ctx.get('profileResult'), 'temporary!');
    assert.deepEqual(app.ctx.harnessProfile.settings.plugins.find(({ id }) => id === 'provider')?.config, {
      value: 'temporary',
    });
    const loader = app.ctx.harnessLoader;
    const nested = () => loader.get('group/nested')?.fiber?.ctx.get('profileResult');
    assert.equal(nested(), 'group.');
    assert.equal(existsSync(disabledTrace), false);
    assert.equal(allowsDetachment('custom', paths), false);
    const profile = app.ctx.harnessProfile;
    await assert.rejects(
      profile.update({ plugins: [{ id: 'provider', disabled: true }] }),
      /CLI patch overrides plugin/,
    );
    await profile.update({ plugins: [{ id: 'consumer', config: { suffix: '?' } }] });
    assert.equal(app.ctx.get('profileResult'), 'temporary?');
    const scopeEdit = { entries: [{ id: 'provider', config: { value: 'local' } }] };
    await profile.update({ plugins: [{ id: 'removable', ...scopeEdit }] });
    assert.equal(
      profile.settings.plugins.find(({ id }) => id === 'removable')?.entries?.[0].module,
      './provider.mjs',
    );
    assert.deepEqual(
      parse(readFileSync(file, 'utf8')).plugins.find(({ id }: { id: string }) => id === 'removable'),
      { id: 'removable', ...scopeEdit },
    );
    await profile.update({ plugins: [{ id: 'removable', remove: true }] });
    assert.equal(
      profile.settings.plugins.some(({ id }) => id === 'removable'),
      false,
    );
    assert.equal(loader.get('removable/provider'), undefined);
    assert.deepEqual(
      parse(readFileSync(file, 'utf8')).plugins.find(({ id }: { id: string }) => id === 'removable'),
      { id: 'removable', remove: true },
    );
    await profile.update({ plugins: [{ id: 'local-only', module: 'cordis:group' }] });
    await profile.update({ plugins: [{ id: 'local-only', remove: true }] });
    assert.equal(
      parse(readFileSync(file, 'utf8')).plugins.find(({ id }: { id: string }) => id === 'local-only'),
      undefined,
    );

    const groupConfig = () =>
      profile.settings.plugins.find(({ id }) => id === 'group')?.entries?.find(({ id }) => id === 'provider')
        ?.config;
    await profile.update({
      plugins: [{ id: 'group', entries: [{ id: 'provider', config: { value: 'changed' } }] }],
    });
    assert.deepEqual(groupConfig(), { value: 'changed' });
    assert.equal(nested(), 'changed.');
    await profile.update({ plugins: [{ id: 'group', entries: [{ id: 'provider', config: {} }] }] });
    assert.equal(nested(), 'default.');
    await profile.patchConfig(['group', 'provider'], { note: 'edited' });
    assert.deepEqual(groupConfig(), { note: 'edited' });
    assert.equal(nested(), 'default.');
    assert.equal(app.ctx.get('profileResult'), 'temporary?');
    await profile.update({ plugins: [{ id: 'group', disabled: true }] });
    assert.equal(loader.get('group/nested/consumer'), undefined);
    assert.equal(nested(), undefined);
    assert.doesNotMatch(readFileSync(file, 'utf8'), /temporary/);
  } finally {
    await app.close();
  }
  const reopened = await bootProfile('custom', paths, launch);
  try {
    assert.equal(reopened.ctx.get('profileResult'), 'user?');
    assert.equal(
      reopened.ctx.harnessProfile.settings.plugins.some(({ id }) => id === 'removable'),
      false,
    );
    assert.deepEqual(
      reopened.ctx.harnessProfile.settings.plugins
        .find(({ id }) => id === 'group')
        ?.entries?.find(({ id }) => id === 'provider')?.config,
      { note: 'edited' },
    );
  } finally {
    await reopened.close();
  }
  writeJson(fragment, { include: ['./provider.yml'] });
  await assert.rejects(bootProfile('custom', paths, launch), /Cyclic Profile include/);
});

test('a third-party plugin uses tools, models and subprocesses from a Profile without Pi or Sessions', async (t) => {
  const mock = await createMockProvider();
  const { paths, root } = createFixturePaths(mock.url);
  t.after(async () => {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const directory = initializeProfile('capabilities', paths);
  writeText(
    join(directory, 'cordis.yml'),
    `plugins:
  - id: tasks
    module: mini-harness/plugins/tasks
  - id: tools
    module: mini-harness/plugins/tools
  - id: llm
    module: mini-harness/plugins/llm
  - id: process
    module: mini-harness/plugins/process
  - id: agent
    module: mini-harness/plugins/agent
  - id: consumer
    module: ./consumer.mjs
`,
  );
  writeText(
    join(directory, 'consumer.mjs'),
    `
    import { defineTool } from 'mini-harness/tools';
    import { executeTools } from 'mini-harness/tools/execution';
    export const provide = ['harnessToolExecutor'];
    export const inject = ['harnessTools', 'harnessModels', 'harnessProcess', 'harnessState'];
    export function apply(ctx) {
      ctx.provide('harnessToolExecutor', executeTools);
      for (const id of ['adapter-one', 'adapter-two']) {
        const resolve = (choice) => choice.provider === id
          ? { provider: id, id: choice.id }
          : undefined;
        const capabilities = (choice) => ({
          id: choice.id, name: choice.id, input: ['text'],
          contextWindow: 32000, maxTokens: 1024, reasoning: false,
        });
        ctx.harnessModels.register({
          list: () => [{ provider: id, id: 'fixture', name: 'fixture', configured: true, thinkingLevels: [], input: ['text'] }],
          resolve: (choice) => {
            const model = resolve(choice);
            return model && { model, capabilities: capabilities(model) };
          },
        }, {
          async *stream(request) {
            const last = request.messages.at(-1);
            const content = last?.role === 'toolResult'
              ? [{ type: 'text', text: id + ': ' + last.content[0].text }]
              : [{ type: 'toolCall', id: 'standalone-call', name: 'read_model', arguments: {} }];
            yield { type: 'done', message: { role: 'assistant', content, timestamp: Date.now(), stopReason: last?.role === 'toolResult' ? 'stop' : 'toolUse' } };
          },
        });
      }
      ctx.harnessTools.register(defineTool({
        name: 'read_model',
        access: 'always',
        description: 'Read subprocess output',
        parameters: { type: 'object', properties: {} },
        async execute(_args, { signal }) {
          const child = ctx.harnessProcess.start({
            file: process.execPath,
            args: ['-e', 'process.stdout.write(process.env.QUERY)'],
            cwd: ctx.harnessState.paths.cwd,
            env: { QUERY: 'standalone' },
          }, AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]));
          child.stdin.end();
          const [stdout, stderr, status] = await Promise.all([
            Array.fromAsync(child.stdout),
            Array.fromAsync(child.stderr),
            child.finished,
          ]);
          if (status.code !== 0) throw new Error(Buffer.concat(stderr).toString());
          return { state: 'finished', content: [{ type: 'text', text: Buffer.concat(stdout).toString() }] };
        },
      }));
    }
  `,
  );
  const app = await bootProfile('capabilities', paths, { interactive: false, shutdown() {} });
  try {
    assert.equal(app.ctx.get('harnessSessions'), undefined);
    assert.equal(app.ctx.get('harnessProfileScopes'), undefined);
    const [tool] = app.ctx.harnessTools.list();
    assert.equal(tool.name, 'read_model');
    assert.deepEqual((await runTool(tool, 'call', {})).content, [{ type: 'text', text: 'standalone' }]);
    assert.equal(
      app.ctx.harnessModels.list().some(({ provider }) => provider === 'anthropic'),
      false,
    );
    assert.equal(app.ctx.get('harnessModelStore'), undefined);
    assert.deepEqual(app.ctx.harnessModels.resolve({ provider: 'adapter-one', id: 'dynamic' })?.model, {
      provider: 'adapter-one',
      id: 'dynamic',
    });
    for (const provider of ['adapter-one', 'adapter-two']) {
      const model = { provider, id: 'fixture' };
      assert.deepEqual(app.ctx.harnessModels.resolve(model)?.model, model);
      const signal = AbortSignal.timeout(10000);
      const messages: NativeMessage[] = [
        { role: 'user', content: [{ type: 'text', text: 'Use the tool' }], timestamp: Date.now() },
      ];
      const tools = new Map(app.ctx.harnessTools.list().map((tool) => [tool.name, tool]));
      const executor = app.ctx.harnessToolExecutor;
      const schemas = [...tools.values()].map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      }));
      const result = await app.ctx.harnessAgent.run({
        signal,
        prepare() {
          const binding = app.ctx.harnessModels.resolve(model);
          assert.ok(binding);
          return {
            binding,
            request: {
              model,
              messages,
              systemPrompt: '',
              tools: schemas,
              thinkingLevel: null,
              maxTokens: undefined,
              inputMeasurement: undefined,
            },
            executeTools: executor,
            tools,
            execution: {
              async deliver(result) {
                messages.push(result);
              },
            },
          };
        },
        onEvent(event) {
          if (event.type === 'assistant') messages.push(event.message);
        },
      });
      assert.deepEqual(result.content, [{ type: 'text', text: provider + ': standalone' }]);
    }
  } finally {
    await app.close();
  }
});

test('launcher exports effective and default YAML without importing plugins', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-cli-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, MINI_HARNESS_HOME: join(root, 'home') };
  const cli = (...args: string[]) =>
    execFileSync(process.execPath, ['dist/bin/mini-harness.js', ...args], { env, encoding: 'utf8' });
  const extra = join(root, 'extra.yml');
  writeJson(extra, {
    plugins: [
      { id: 'git-diff', disabled: true },
      { id: 'missing-server', module: 'not-installed-server' },
    ],
  });
  const config = cli('rescue', '--from-default-profile', 'web', '--patch', extra, '--dump-config');
  const gitDiff = (yaml: string) => parse(yaml).plugins.find(({ id }: { id: string }) => id === 'git-diff');
  assert.equal(gitDiff(config).disabled, true);
  assert.notEqual(gitDiff(cli('rescue', '--dump-default-config')).disabled, true);
  assert.equal(JSON.parse(cli('--dump-config-schema')).properties.plugins.type, 'array');
  const file = join(env.MINI_HARNESS_HOME, 'profiles', 'rescue', 'cordis.yml');
  assert.doesNotMatch(readFileSync(file, 'utf8'), /git-diff/);
  writeText(file, 'not: a valid layer');
  assert.throws(() => cli('rescue', '--dump-config'), /Invalid Profile configuration/);
  assert.throws(() => cli('--profile', extra, '--dump-config'), /Invalid Profile name/);
});
