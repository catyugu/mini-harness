import { defineRemoteService, endpoint, Type, type OutputOf } from '@mini-harness/transport/endpoint';
export const skillEndpoints = {
  list: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/skills',
    input: Type.Object({ id: Type.String(), sessionId: Type.Optional(Type.String()) }),
    output: Type.Array(Type.Object({ name: Type.String(), description: Type.String() })),
  }),
};
export const skillsRemote = defineRemoteService('@catyugu/mini-harness/skills:1', skillEndpoints);


export interface Skills {
  list(cwd: string): Promise<OutputOf<typeof skillEndpoints.list>>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessSkills: Skills;
  }
}
