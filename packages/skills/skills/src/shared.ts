import { defineRemoteService, type Remote } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import { skillInfo } from './data.ts';

export const skillsRemote = defineRemoteService('remote.skills', {
  list: {
    method: 'GET',
    path: '/api/workspaces/:id/skills',
    input: Type.Object({ id: Type.String(), sessionId: Type.Optional(Type.String()) }),
    output: Type.Array(skillInfo),
  },
});

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.skills': Remote.Client<typeof skillsRemote>;
  }
}
