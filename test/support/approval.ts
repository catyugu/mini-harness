import { waitUntil, type fixture } from './api-fixture.ts';
import assert from 'node:assert/strict';

type Request = Awaited<ReturnType<typeof fixture>>['request'];

export async function pendingApproval(request: Request) {
  const { body } = await waitUntil(
    () => request('/approvals'),
    ({ body }) => body.approvals.length === 1,
  );
  return body.approvals[0];
}

export async function decideApproval(request: Request, id: string, choice: 'once' | 'deny' | 'session') {
  assert.equal((await request('/approvals', 'POST', { id, choice })).status, 200);
}
