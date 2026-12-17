import { defineRemoteService, endpoint, type Remote } from '@catyugu/mini-harness/transport/shared';
import { Type } from 'typebox';

export const greetingRemote = defineRemoteService('remote.example/greeting', {
  hello: endpoint({
    method: 'GET',
    path: '/api/greeting/hello/:name',
    input: Type.Object({ name: Type.String() }),
    output: Type.Object({ greeting: Type.String() }),
  }),
});

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.example/greeting': Remote.Client<typeof greetingRemote>;
  }
}
