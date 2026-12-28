import { Context, type Plugin } from '@mini-harness/cordis';

/** Compose just the requested plugins. The callback borrows the root until it settles. */
export async function withTestContext<T>(
  plugins: readonly Plugin[],
  run: (ctx: Context) => Promise<T> | T,
): Promise<T> {
  const ctx = new Context();
  try {
    for (const plugin of plugins) await ctx.plugin(plugin);
    return await run(ctx);
  } finally {
    await ctx.fiber.dispose();
  }
}

/** Assert existence when an earlier test action promises an element or record. */
export function expectPresent<T>(value: T | null | undefined, description: string): NonNullable<T> {
  if (value === undefined || value === null) throw new Error('Expected ' + description + ' to exist');
  return value;
}

export { expectStatus, waitUntil, fixture, editConfiguration } from './api-fixture.ts';
export {
  type MockProvider,
  createTestHome,
  createMockProvider,
  fixtureProfileFile,
  readProviderConfiguration,
  writeProviderConfiguration,
  createFixturePaths,
} from './mock-provider.ts';
export { writePlugin, writeClientFixture, installClientFixture } from './plugin-fixture.ts';
export {
  startTestProfile,
  setWebRequirements,
  storedProfile,
  MiniHarnessRuntime,
  createMiniHarnessServer,
  scopeComposition,
  scopeDeclarations,
} from './profile.ts';
export {
  gate,
  sendRun,
  conversationHistory,
  sessionTools,
  sessionTool,
  toolRecords,
  toolJson,
  activeRunCount,
  readEventsUntil,
} from './runs.ts';
export { MemorySessionPersistence, memorySessionPersistence } from './session-persistence.ts';
export { selectTool } from './tools.ts';
export {
  type UploadFixtureFile,
  type UploadReceipt,
  type UploadTarget,
  uploadClient,
  saveFile,
  savedInput,
} from './uploads.ts';
