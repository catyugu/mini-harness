import { expectPresent, writePlugin, fixture } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';

test('external services and their declared consumers compose through Cordis service ownership', async (t) => {
  const { paths, request } = await fixture(t);
  const greetingServiceEntry = writePlugin(
    paths.plugins,
    'greeting-service',
    `
export const provide = ['exampleGreeting'];
export function apply(ctx) {
  ctx.provide('exampleGreeting', { greet: (name) => 'Hello, ' + name });
}
`,
  );
  const greetingRouteEntry = writePlugin(
    paths.plugins,
    'greeting-route',
    `
import { endpoint } from '@catyugu/mini-harness/transport/shared';
import { Type } from ${JSON.stringify(import.meta.resolve('typebox'))};
export const inject = ['exampleGreeting', 'harnessRoutes'];
const hello = endpoint({
  method: 'GET',
  path: '/api/greeting/hello/:name',
  input: Type.Object({ name: Type.String() }),
  output: Type.Object({ greeting: Type.String() }),
});
export function apply(ctx) {
  ctx.harnessRoutes.register(hello, ({ name }) => ({
    greeting: ctx.exampleGreeting.greet(name) + (ctx.get('exampleSuffix') ?? ''),
  }));
}
`,
  );
  const patch = (data: unknown) => request('/settings', 'PATCH', { patches: data });
  const endpoint = '/greeting/hello/Harness';
  await request.configure([
    {
      insert: [{ ...greetingRouteEntry, disabled: false }],
    },
  ]);
  await request.expect(404, endpoint);
  await request.configure([
    { id: 'greeting-route', disabled: false },
    {
      insert: [{ ...greetingServiceEntry, disabled: false }],
    },
  ]);
  assert.equal((await request(endpoint)).body.greeting, 'Hello, Harness');
  const suffixEntry = writePlugin(
    paths.plugins,
    'suffix',
    "export const provide = [\"exampleSuffix\"];\nexport const apply = (ctx) => { ctx.provide('exampleSuffix', '!'); };",
  );
  await request.configure([{ insert: [{ ...suffixEntry, disabled: false }] }]);
  assert.equal((await request(endpoint)).body.greeting, 'Hello, Harness!');

  const greetingAltEntry = writePlugin(
    paths.plugins,
    'greeting-alt',
    "export const provide = [\"exampleGreeting\"];\nexport const apply = (ctx) => { ctx.provide('exampleGreeting', { greet: (name) => 'Welcome, ' + name }); };",
  );
  assert.match(
    (await patch([{ insert: [{ ...greetingAltEntry, disabled: false }] }])).body.error,
    /has been registered/,
  );
  await request.configure([
    { id: 'greeting-service', disabled: true },
    { insert: [{ ...greetingAltEntry, disabled: false }] },
  ]);
  assert.equal((await request(endpoint)).body.greeting, 'Welcome, Harness!');
  const graph = (await request('/plugins/diagnostics')).body;
  assert.equal(
    expectPresent(
      graph.find(({ id }: { id: string }) => id === 'greeting-route'),
      'greeting route',
    ).services.exampleGreeting,
    'greeting-alt',
  );
  await request.configure([
    { id: 'greeting-alt', disabled: true },
    { id: 'greeting-service', disabled: false },
  ]);
  assert.equal((await request(endpoint)).body.greeting, 'Hello, Harness!');
});
