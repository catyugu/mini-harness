import { Type, type Static } from 'typebox';

export const skillInfo = Type.Object({ name: Type.String(), description: Type.String() });
export type SkillInfo = Static<typeof skillInfo>;
