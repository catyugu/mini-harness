import {
  createTestHome,
  fixtureProfileFile,
  MiniHarnessRuntime,
  sendRun,
  sessionTool,
  sessionTools,
  fixture,
  writeClientFixture,
  installClientFixture,
  writePlugin,
} from '@mini-harness/test-support';

import { readProfile } from '@mini-harness/cordis-include';
import { parse } from 'yaml';

import { runTool } from '@mini-harness/tool-invocation';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJson } from '@mini-harness/file-io';

async function runtimeFixture(t: TestContext) {
  const { paths, close: closeHome } = await createTestHome();
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await closeHome();
  });
  return { paths, runtime };
}

test('native Cordis Config applies defaults and rejects invalid changes before setup', async (t) => {
  const { paths, runtime } = await runtimeFixture(t);
  const folder = join(paths.plugins, 'schema');
  writeJson(join(folder, 'schema.json'), {
    type: 'object',
    additionalProperties: false,
    required: ['count'],
    $defs: { row: { type: 'object', required: ['enabled'], properties: { enabled: { type: 'boolean' } } } },
    properties: {
      rows: { type: 'array', items: { $ref: '#/$defs/row' } },
      tuple: { type: 'array', prefixItems: [{ $ref: '#/$defs/row' }] },
      headers: { type: 'object', additionalProperties: { type: 'array', items: { $ref: '#/$defs/row' } } },
      records: { type: 'object', patternProperties: { '^secret/': { allOf: [{ $ref: '#/$defs/row' }] } } },
      count: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
      options: {
        type: 'object',
        default: {},
        properties: { enabled: { type: 'boolean', default: true } },
      },
    },
  });
  writeFileSync(
    join(folder, 'plugin.js'),
    `
export const inject = ["harnessProfile","harnessTools","harnessRoutes"];

import { defineConfig } from '@catyugu/mini-harness/config-schema';
import { readFileSync } from 'node:fs';
const schema = JSON.parse(readFileSync(new URL('./schema.json', import.meta.url), 'utf8'));
export const Config = defineConfig(schema, (config) => config.count === 5 ? 'Five is reserved' : undefined);

export const apply = (ctx) => {
    ctx.harnessRoutes.register({ method: 'POST', path: '/api/extensions/diagnostics', input: schema, output: { type: 'object' } }, () => ({}));
    const changes = [];
    let previous = ctx.fiber.effectiveConfig.count;
    ctx.on('internal/update', (candidate) => {
      if (candidate.count === 6) throw new Error('Rejected by plugin');
    });
    ctx.on('profile/committed', () => {
      const { count } = ctx.fiber.effectiveConfig;
      if (previous !== count) changes.push(count);
      previous = count;
    });
    ctx.harnessTools.register({ name: 'schema_value', access: 'normal', description: 'Fixture', parameters: { type: 'object', properties: {} },
      async execute(changesToSave) {
        if (Object.keys(changesToSave).length) await ctx.harnessProfile.editConfig('schema', current => ({ ...current, ...changesToSave }));
        const { count, options } = ctx.fiber.effectiveConfig;
        return { state: 'finished', content: [{ type: 'text', text: count + ':' +
          options.enabled + ':' + changes.join(',') }] };
      }
    });
  };
`,
  );
  await runtime.start();
  await runtime.configuration.update([
    { insert: [{ id: 'schema', name: '../../plugins/schema/plugin.js', disabled: false }] },
  ]);
  const item = await runtime.ctx.harnessSessions.create();
  const tool = sessionTool(runtime.ctx, item.id, 'schema_value');
  assert.match(JSON.stringify(await runTool(tool, 'test', {})), /3:true/);
  await Promise.all([
    runTool(tool, 'set-count', { count: 7 }),
    runTool(tool, 'set-options', { options: { enabled: false } }),
  ]);
  assert.deepEqual(
    readProfile(fixtureProfileFile(paths.home)).plugins.find(({ id }) => id === 'schema')?.config,
    {
      count: 7,
      options: { enabled: false },
    },
  );
  await assert.rejects(runTool(tool, 'rejected-semantics', { count: 5 }), /Five is reserved/);
  await assert.rejects(runTool(tool, 'rejected-update', { count: 6 }), /Rejected by plugin/);
  assert.deepEqual(
    readProfile(fixtureProfileFile(paths.home)).plugins.find(({ id }) => id === 'schema')?.config,
    {
      count: 7,
      options: { enabled: false },
    },
  );
  const bad = {
    count: 3,
    rows: [{}],
    tuple: [{ enabled: 'secret/value' }],
    headers: { 'secret/header': [{}] },
    records: { 'secret/key': { enabled: 9 } },
  };
  const pathsAreSafe = (message: string) => {
    for (const field of [
      'rows[0].enabled',
      'tuple[0].enabled',
      'headers[*][0].enabled',
      'records[*].enabled',
    ])
      assert.ok(message.includes(field), message);
    assert.doesNotMatch(message, /secret\//);
    return true;
  };
  await assert.rejects(runTool(tool, 'invalid-paths', bad), (error) => pathsAreSafe(String(error)));
  const web = runtime.ctx.harnessWeb;
  const port = await web.listen(0);
  const response = await fetch('http://127.0.0.1:' + port + '/api/extensions/diagnostics', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + web.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(bad),
  });
  assert.equal(response.status, 400);
  pathsAreSafe((await response.json()).error);
  await assert.rejects(runTool(tool, 'invalid-count', { count: 0 }), /Invalid configuration|invalid config/);
  assert.match(JSON.stringify(await runTool(tool, 'committed', {})), /7:false:7/);
  await assert.rejects(
    runtime.configuration.update([{ id: 'schema', config: { count: 0 } }]),
    /Invalid configuration|invalid config/,
  );
  assert.deepEqual(
    await runTool(tool, 'test', {}),
    await runTool(sessionTool(runtime.ctx, item.id, 'schema_value'), 'test', {}),
  );
});

test('dependent plugins restart in order and partial setup or persistence failures restore their resources', async (t) => {
  const { paths, runtime } = await runtimeFixture(t);
  const log = join(paths.plugins, 'lifecycle.log');
  for (const id of ['base', 'dependent']) {
    const folder = join(paths.plugins, id);
    mkdirSync(folder);
    writeFileSync(
      join(folder, 'plugin.js'),
      `
export const inject = ${JSON.stringify(id === 'dependent' ? ['harnessTools', 'fixtureBase'] : ['harnessTools'])};
export const provide = ${JSON.stringify(id === 'base' ? ['fixtureBase'] : [])};

import { appendFileSync } from 'node:fs';
export const apply = (ctx, config) => {
        appendFileSync(${JSON.stringify(log)}, 'start ${id}\\n');
        ctx.effect(() => () => appendFileSync(${JSON.stringify(log)}, 'stop ${id}\\n'));
        ctx.harnessTools.register({ name: '${id}_tool', access: 'always', description: 'Fixture', parameters: {type: 'object', properties: {}},
          execute: async () => ({state: 'finished', content: [{type: 'text', text: String(config.value ?? 'original')}]}) });
        if (config.fail) throw new Error('Partial setup failed');
        if ('${id}' === 'base') ctx.provide('fixtureBase', config.value ?? 'original');
      };
`,
    );
  }
  await runtime.start();
  await runtime.configuration.update([
    { insert: [{ id: 'base', name: '../../plugins/base/plugin.js' }] },
    { insert: [{ id: 'dependent', name: '../../plugins/dependent/plugin.js' }] },
  ]);
  await assert.rejects(
    runtime.configuration.update([{ id: 'base', config: { fail: true } }]),
    /Partial setup failed/,
  );
  assert.match(
    readFileSync(log, 'utf8'),
    /stop dependent\nstop base\nstart base\nstop base\nstart base\nstart dependent/,
  );
  const item = await runtime.ctx.harnessSessions.create();
  assert.equal(sessionTools(runtime.ctx, item.id).filter(({ name }) => name === 'base_tool').length, 1);
  const configurationFile = join(paths.home, 'profiles', 'web', 'cordis.patch.yml');
  const saved = readFileSync(configurationFile, 'utf8');
  rmSync(configurationFile);
  mkdirSync(configurationFile);
  try {
    await assert.rejects(
      runtime.configuration.update([{ id: 'base', config: { value: 'replacement' } }]),
      /EISDIR|illegal operation|EPERM|rename/,
    );
  } finally {
    rmSync(configurationFile, { recursive: true });
    writeFileSync(configurationFile, saved);
  }
  const restored = sessionTool(runtime.ctx, item.id, 'base_tool');
  assert.match(JSON.stringify(await runTool(restored, 'test', {})), /original/);
  assert.ok(sessionTools(runtime.ctx, item.id).some(({ name }) => name === 'dependent_tool'));
});

test('cyclic services stay waiting without activating either plugin', async (t) => {
  const { paths, runtime } = await runtimeFixture(t);
  for (const [id, dependency] of [
    ['first', 'second'],
    ['second', 'first'],
  ] as const) {
    const folder = join(paths.plugins, id);
    mkdirSync(folder);
    writeFileSync(
      join(folder, 'plugin.js'),
      `export const inject = [${JSON.stringify(dependency)}]; export const provide = [${JSON.stringify(id)}]; export function apply() { throw new Error('Should not mount'); }`,
    );
  }
  await runtime.start();
  await runtime.configuration.update([
    { insert: [{ id: 'first', name: '../../plugins/first/plugin.js' }] },
    { insert: [{ id: 'second', name: '../../plugins/second/plugin.js' }] },
  ]);
  for (const id of ['first', 'second']) {
    assert.equal(runtime.loader.get(id)?.active, false);
    assert.equal(runtime.loader.get(id)?.error, undefined);
  }
});

test('disabled malformed plugins remain valid while actual activation failures reject startup and edits', async (t) => {
  const { paths, runtime: restored } = await runtimeFixture(t);
  const folder = join(paths.plugins, 'fails-to-start');
  mkdirSync(folder);
  writeFileSync(join(folder, 'plugin.js'), "export default () => { throw new Error('Startup failed'); };");
  writeClientFixture(folder, 'export default () => {};');
  installClientFixture(paths, 'fails-to-start');
  writeJson(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), [
    ...parse(readFileSync(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')),
    { id: 'subagents', disabled: true, config: { maxDepth: 100 } },
    {
      insert: [
        {
          id: 'fails-to-start',
          name: 'fails-to-start',
        },
      ],
    },
  ]);
  await assert.rejects(restored.start(), /fails-to-start.*Startup failed/);
  const file = join(paths.home, 'profiles', 'web', 'cordis.patch.yml');
  writeJson(file, [...parse(readFileSync(file, 'utf8')), { id: 'fails-to-start', disabled: true }]);
  await restored.start();
  const invalidModuleEntry = writePlugin(paths.plugins, 'invalid-module', 'export const setup = () => {};');
  await assert.rejects(
    restored.configuration.update([{ insert: [invalidModuleEntry] }]),
    /Expected a Cordis plugin/,
  );
  assert.equal(
    readProfile(fixtureProfileFile(paths.home)).plugins.find(({ id }) => id === 'invalid-module'),
    undefined,
  );
  assert.equal(restored.loader.get('subagents')?.fiber, undefined);
  await restored.configuration.update([{ id: 'subagents', config: { maxDepth: 101 } }]);
  await assert.rejects(
    restored.configuration.update([{ id: 'subagents', disabled: false }]),
    /Invalid configuration|invalid config/,
  );
  await restored.configuration.update([{ id: 'theme', config: { appearance: 'dark' } }]);
  const conversation = await restored.ctx.harnessSessions.create();
  assert.equal(await sendRun(restored.ctx, conversation.id, 'Main agent still works'), 'Mock response');
  await restored.configuration.update([{ id: 'subagents', disabled: false, config: { maxDepth: 2 } }]);
  assert.ok(sessionTools(restored.ctx, conversation.id).some(({ name }) => name === 'spawn'));
  const accepted = readFileSync(file, 'utf8');
  await assert.rejects(
    restored.configuration.update([{ id: 'fails-to-start', disabled: false }]),
    /Startup failed/,
  );
  assert.equal(readFileSync(file, 'utf8'), accepted);
  const port = await restored.ctx.harnessWeb.listen(0);
  const response = await fetch('http://127.0.0.1:' + port + '/api/bootstrap', {
    headers: { Authorization: 'Bearer ' + restored.ctx.harnessWeb.token },
  });
  assert.equal(response.status, 200);
  const bootstrap: import('@mini-harness/browser-profile/shared').BrowserBootstrap = await response.json();
  assert.ok(!bootstrap.ui.some(({ id }) => id === 'fails-to-start'));
  assert.equal(restored.settings.plugins.find(({ id }) => id === 'theme')?.config?.appearance, 'dark');
  await restored.configuration.update([{ id: 'fails-to-start', disabled: true }]);
  assert.equal(restored.loader.get('fails-to-start')?.fiber, undefined);
});

test('an update cannot await another Profile transaction from a live callback', async (t) => {
  const { app, paths } = await fixture(t);
  const reentrantEntry = writePlugin(
    paths.plugins,
    'reentrant',
    `
    export const inject = ['harnessProfile'];
    export function apply(ctx) {
      ctx.on('internal/update', async (next) => {
        if (next.recursive) await ctx.harnessProfile.update([{ id: 'reentrant', config: { value: 99 } }]);
      });
    }
  `,
  );
  const { configuration, loader } = app.runtime;
  await configuration.update([{ insert: [{ ...reentrantEntry, config: { value: 1 } }] }]);
  await assert.rejects(
    configuration.update([{ id: 'reentrant', config: { recursive: true } }]),
    /cannot wait for its own Profile update/,
  );
  assert.deepEqual(loader.get('reentrant')?.fiber?.effectiveConfig, { value: 1 });
  assert.deepEqual(
    readProfile(fixtureProfileFile(paths.home)).plugins.find(({ id }) => id === 'reentrant')?.config,
    { value: 1 },
  );
});
