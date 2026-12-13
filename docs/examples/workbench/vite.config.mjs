import { browserLibrary } from '@catyugu/mini-harness/build';

const config = browserLibrary({ web: './web.tsx' }, [/^@catyugu\/mini-harness\//, /^react(?:-dom)?(?:\/|$)/]);
export default { ...config, build: { ...config.build, outDir: 'web-output' } };
