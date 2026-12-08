import { Service, type Context } from 'mini-harness/cordis';
import type { BrowserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import type {
  PluginSettingsContribution,
  PluginSettingsView,
  SettingsContext,
  SettingsContribution,
  SettingsSection,
} from './api.ts';

interface Entry {
  sectionId: string;
  order: number;
  id: number;
  View: SettingsContribution['View'];
  context: SettingsContext;
}

export class SettingsRegistry {
  constructor(private readonly ctx: Context) {}

  private details = new Map<string, PluginSettingsContribution>();

  registerPlugin(owner: string, View: PluginSettingsView) {
    return Service.caller(this).effect(() => {
      if (this.details.has(owner)) throw new Error('Duplicate plugin settings renderer: ' + owner);
      const lifetime = new AbortController();
      this.details = new Map(this.details).set(owner, { View, id: this.nextId++, signal: lifetime.signal });
      void this.ctx
        .parallel('settings/plugin-renderers-changed')
        .catch((error) => this.ctx.logger.error(error));
      return () => {
        lifetime.abort();
        const next = new Map(this.details);
        next.delete(owner);
        this.details = next;
        void this.ctx
          .parallel('settings/plugin-renderers-changed')
          .catch((error) => this.ctx.logger.error(error));
      };
    });
  }

  pluginViews(): ReadonlyMap<string, PluginSettingsContribution> {
    return this.details;
  }

  pluginView(owner: string) {
    return this.details.get(owner);
  }

  private readonly definitions = new Map<string, SettingsSection>();
  private nextId = 0;
  private readonly entries = new Map<string, Entry>();

  registerSection({ id, ...metadata }: SettingsSection) {
    const owner = Service.caller(this);
    const signal = owner.fiber.signal;
    if (!validId.test(id) || this.definitions.has(id))
      throw new Error('Invalid or duplicate settings section: ' + id);
    signal.throwIfAborted();
    const update = (next: Omit<SettingsSection, 'id'>) => {
      signal.throwIfAborted();
      if (!next.title.trim() || !Number.isFinite(next.order ?? 100))
        throw new Error('Invalid settings section metadata: ' + id);
      this.definitions.set(id, { ...next, id });
      this.sectionsChanged();
    };
    owner.effect(() => {
      update(metadata);
      return () => {
        this.definitions.delete(id);
        this.sectionsChanged();
      };
    });
    return update;
  }

  register(owner: string, contribution: SettingsContribution, configuration: BrowserPluginSettings) {
    return Service.caller(this).effect(() => {
      const { id, sectionId, order = 0, View } = contribution;
      const key = owner + '/' + id;
      if (!validId.test(id) || !validId.test(sectionId) || !Number.isFinite(order))
        throw new Error('Invalid settings contribution: ' + key);
      if (this.entries.has(key)) throw new Error('Duplicate settings contribution: ' + key);
      const lifetime = new AbortController();
      const context = { signal: lifetime.signal, configuration };
      this.entries.set(key, { sectionId, order, View, context, id: this.nextId++ });
      this.sectionsChanged();
      return () => {
        this.entries.delete(key);
        lifetime.abort();
        this.sectionsChanged();
      };
    });
  }

  private snapshot: readonly {
    section: SettingsSection;
    entries: readonly Entry[];
  }[] = [];
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => this.ctx.on('settings/sections-changed', listener);

  private sectionsChanged() {
    const groups = new Map<string, Entry[]>();
    const entries = [...this.entries].sort(
      ([a, first], [b, second]) => first.order - second.order || a.localeCompare(b),
    );
    for (const [, entry] of entries) {
      const { sectionId } = entry;
      if (!this.definitions.has(sectionId)) continue;
      const nodes = groups.get(sectionId) ?? [];
      nodes.push(entry);
      groups.set(sectionId, nodes);
    }
    this.snapshot = [...this.definitions.values()]
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id))
      .flatMap((section) => {
        const nodes = groups.get(section.id);
        return nodes ? [{ section, entries: nodes }] : [];
      });
    void this.ctx.parallel('settings/sections-changed').catch((error) => this.ctx.logger.error(error));
  }
}

const validId = /^[a-z][a-z0-9.-]{0,95}$/;
