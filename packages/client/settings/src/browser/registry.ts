import type { Context } from 'mini-harness/cordis';
import type { SettingsGroup, SettingsSection } from './api.ts';

/** Sections own metadata and render locations; the Slot registry owns every view. */
export class SettingsSections {
  private readonly groups = new Map<string, SettingsGroup>();
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly SettingsGroup[] = [];

  constructor(private readonly ctx: Context) {}
  getSnapshot = () => this.snapshot;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };

  registerSection(caller: Context, section: SettingsSection) {
    caller.effect(() => {
      if (this.groups.has(section.id)) throw new Error('Duplicate settings section: ' + section.id);
      const outlet = caller.miniSlots.declare(`settings.section.${section.id}`, 'list');
      this.groups.set(section.id, { section, outlet });
      const dispose = outlet.subscribe(() => this.publish());
      this.publish();
      return () => {
        dispose();
        this.groups.delete(section.id);
        this.publish();
      };
    });
  }

  private publish() {
    this.snapshot = [...this.groups.values()]
      .filter(({ outlet }) => outlet.getSnapshot().length > 0)
      .sort((a, b) => (a.section.order ?? 100) - (b.section.order ?? 100));
    for (const notify of this.listeners) {
      try {
        notify();
      } catch (error) {
        this.ctx.logger.error(error);
      }
    }
  }
}
