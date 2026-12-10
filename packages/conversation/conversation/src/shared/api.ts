import type { Static } from '@mini-harness/transport/endpoint';
import type { SessionSummarySchema } from './endpoints.ts';

export type SessionSummary = Static<typeof SessionSummarySchema>;
