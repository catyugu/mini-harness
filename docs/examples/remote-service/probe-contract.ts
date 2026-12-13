import { defineRemoteService, endpoint, Type, type Remote } from '@catyugu/mini-harness/transport/endpoint';

export const probe = defineRemoteService('remote.example/probe', {
  ping: endpoint({
    method: 'GET',
    path: '/api/example/probe',
    input: Type.Object({ value: Type.String() }),
    output: Type.String(),
  }),
});

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.example/probe': Remote.Client<typeof probe>;
  }
}
