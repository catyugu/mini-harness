import {
  defineRemoteService,
  endpoint,
  Type,
  type OutputOf,
  type Remote,
} from '@mini-harness/transport/endpoint';
export const skillsRemote = defineRemoteService('remote.skills', {
  list: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/skills',
    input: Type.Object({ id: Type.String(), sessionId: Type.Optional(Type.String()) }),
    output: Type.Array(Type.Object({ name: Type.String(), description: Type.String() })),
  }),
});

export interface Skills {
  list(cwd: string): Promise<OutputOf<typeof skillsRemote.endpoints.list>>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.skills': Remote.Client<typeof skillsRemote>;
    harnessSkills: Skills;
  }
}
