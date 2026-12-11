import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { approvalChoices } from './approval.ts';
const mode = Type.Enum(['standard', 'automatic']);
export const approvalEndpoints = {
  list: endpoint({
    method: 'GET',
    path: '/api/approvals',
    input: Type.Object({}),
    output: Type.Object({
      approvals: Type.Array(
        Type.Object({
          id: Type.String(),
          sessionId: Type.String(),
          title: Type.Union([
            Type.String(),
            Type.Object({ en: Type.String(), zh: Type.Optional(Type.String()) }),
          ]),
          source: Type.String(),
          message: Type.String(),
          expiresAt: Type.Integer({ minimum: 0 }),
        }),
      ),
      time: Type.Integer({ minimum: 0 }),
    }),
  }),
  decide: endpoint({
    method: 'POST',
    path: '/api/approvals',
    input: Type.Object({ id: Type.String(), choice: Type.Enum(approvalChoices) }),
    output: Type.Object({ ok: Type.Literal(true) }),
  }),
  readMode: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/approval-mode',
    input: Type.Object({ id: Type.String() }),
    output: mode,
  }),
  writeMode: endpoint({
    method: 'PATCH',
    path: '/api/sessions/:id/approval-mode',
    input: Type.Object({ id: Type.String(), mode }),
    output: mode,
  }),
};
