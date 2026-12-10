import type { Static } from 'typebox';
import type { ToolUpdate } from '@mini-harness/tools/api';
import type { WorkSchema, WorkOutputSchema } from './endpoints.ts';

export type Work = Omit<Static<typeof WorkSchema>, 'progress'> & { progress?: ToolUpdate };
export type WorkOutput = Static<typeof WorkOutputSchema>;
export type OutputChunk = WorkOutput['chunks'][number];
