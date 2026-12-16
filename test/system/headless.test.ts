import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { rmSync } from 'node:fs';
import { promisify } from 'node:util';
import test from 'node:test';
import { createFixturePaths, createMockProvider } from '../support/mock-provider.ts';

const execute = promisify(execFile);

test('headless CLI runs prompts through the model and exits with separate output and errors', async (t) => {
  const prompts: string[] = [];
  const model = await createMockProvider(({ messages }) => {
    const prompt = messages.filter(({ role }) => role === 'user').at(-1)?.content ?? '';
    prompts.push(prompt);
    return 'Mock reply to ' + prompt;
  });
  const { paths, root } = createFixturePaths(model.url);
  t.after(async () => {
    await model.close();
    rmSync(root, { recursive: true, force: true });
  });
  const run = (args: string[], input = '') => {
    const completion = execute(process.execPath, ['dist/bin/mini-harness.js', 'headless', ...args], {
      env: { ...process.env, MINI_HARNESS_HOME: paths.home },
      timeout: 10000,
    });
    completion.child.stdin?.end(input, 'utf8');
    return completion;
  };

  const flagPrompt = 'Prompt from --prompt';
  assert.deepEqual(
    await run(['--cwd', paths.cwd, '--prompt', flagPrompt, '--model', 'local-mock/mock-model']),
    {
      stdout: `Mock reply to ${flagPrompt}\n`,
      stderr: '',
    },
  );
  const stdinPrompt = 'Prompt from stdin with café';
  assert.deepEqual(await run(['--cwd', paths.cwd], stdinPrompt), {
    stdout: `Mock reply to ${stdinPrompt}\n`,
    stderr: '',
  });
  assert.deepEqual(prompts, [flagPrompt, stdinPrompt]);
  for (const request of model.requests) {
    const tools = request.tools as { function: { name: string } }[];
    assert.equal(tools.filter(({ function: fn }) => fn.name === 'documentation').length, 1);
  }

  await assert.rejects(run(['--cwd', paths.cwd, '--prompt', 'Fail', '--model', 'local-mock/unknown']), {
    code: 1,
    stdout: '',
    stderr: 'mini-harness: Unknown model: local-mock/unknown\n',
  });
  assert.deepEqual(prompts, [flagPrompt, stdinPrompt]);
});
