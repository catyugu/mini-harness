import { cpSync } from 'node:fs';

// Use the staged package's public exports without the standalone project manifests.
for (const project of ['greeting-service', 'workbench']) {
  cpSync('docs/examples/' + project + '/src', 'dist/test/example-sources/' + project, { recursive: true });
}
