import type { Static } from '@mini-harness/transport/endpoint';
import type { PluginMetadataSchema } from './endpoints.ts';

export type PluginMetadata = Static<typeof PluginMetadataSchema>;
