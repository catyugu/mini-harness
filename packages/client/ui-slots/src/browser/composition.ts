import { createContext } from 'react';
import type { SlotChildren } from './api.ts';

export const ChildSlots = createContext<{ children: SlotChildren; signal: AbortSignal } | undefined>(
  undefined,
);
