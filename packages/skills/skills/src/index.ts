import type { SkillInfo } from './data.ts';
export type { SkillInfo } from './data.ts';

export interface Skills {
  list(cwd: string): Promise<SkillInfo[]>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessSkills: Skills;
  }
}
