import { Service, type Context } from 'mini-harness/cordis';
import { onView } from '@mini-harness/ui-runtime/view-events';
import type { BrowserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import type { PluginSettingsRenderer, SettingsContribution, SettingsSection } from './api.ts';

interface Entry {
  sectionId: string;
  order: number;
  node: HTMLElement;
}

export class SettingsRegistry {
  constructor(private readonly ctx: Context) {}

  private readonly details = new Map<string, PluginSettingsRenderer>();

  registerPlugin(owner: string, render: PluginSettingsRenderer) {
    return Service.caller(this).effect(() => {
      if (this.details.has(owner)) throw new Error('Duplicate plugin settings renderer: ' + owner);
      this.details.set(owner, render);
      void this.ctx
        .parallel('settings/plugin-renderers-changed')
        .catch((error) => this.ctx.logger.error(error));
      return () => {
        this.details.delete(owner);
        void this.ctx
          .parallel('settings/plugin-renderers-changed')
          .catch((error) => this.ctx.logger.error(error));
      };
    });
  }

  hasPlugin(owner: string) {
    return this.details.has(owner);
  }

  mountPlugin(owner: string, container: HTMLElement, signal: AbortSignal) {
    let current: PluginSettingsRenderer | undefined;
    let lifetime: AbortController | undefined;
    const refresh = () => {
      const render = this.details.get(owner);
      if (render === current) return;
      current = render;
      lifetime?.abort();
      container.replaceChildren();
      if (!render) return;
      lifetime = new AbortController();
      try {
        container.append(render(lifetime.signal));
      } catch (error) {
        lifetime.abort();
        console.error('Plugin settings renderer failed', error);
      }
    };
    onView(this.ctx, signal, 'settings/plugin-renderers-changed', refresh);
    signal.addEventListener(
      'abort',
      () => {
        lifetime?.abort();
        container.replaceChildren();
      },
      { once: true },
    );
    refresh();
  }

  private readonly definitions = new Map<string, SettingsSection>();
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
      const { id, sectionId, order = 0, render } = contribution;
      const key = owner + '/' + id;
      if (!validId.test(id) || !validId.test(sectionId) || !Number.isFinite(order))
        throw new Error('Invalid settings contribution: ' + key);
      if (this.entries.has(key)) throw new Error('Duplicate settings contribution: ' + key);
      const lifetime = new AbortController();
      const { signal } = lifetime;
      try {
        const node = render({
          signal,
          configuration,
          bind: (control, field, binding) => bindControl(configuration, signal, control, field, binding),
        });
        this.entries.set(key, { sectionId, order, node });
        this.sectionsChanged();
      } catch (error) {
        lifetime.abort();
        throw error;
      }
      return () => {
        this.entries.delete(key);
        lifetime.abort();
        this.sectionsChanged();
      };
    });
  }

  private snapshot: readonly {
    section: SettingsSection;
    entries: readonly { key: string; node: HTMLElement }[];
  }[] = [];
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => this.ctx.on('settings/sections-changed', listener);

  private sectionsChanged() {
    const groups = new Map<string, { key: string; node: HTMLElement }[]>();
    const entries = [...this.entries].sort(
      ([a, first], [b, second]) => first.order - second.order || a.localeCompare(b),
    );
    for (const [key, { sectionId, node }] of entries) {
      if (!this.definitions.has(sectionId)) continue;
      const nodes = groups.get(sectionId) ?? [];
      nodes.push({ key, node });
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

function bindControl<T>(
  configuration: BrowserPluginSettings,
  signal: AbortSignal,
  control: HTMLInputElement | HTMLSelectElement,
  key: string,
  binding: {
    read(value: T): void;
    write(): T;
  },
) {
  const status = document.createElement('p');
  status.className = 'hint form-error';
  status.setAttribute('role', 'alert');
  const sync = () => binding.read(configuration.get<T>(key));
  sync();
  configuration.onUpdate(() => {
    if (!control.disabled) sync();
  }, signal);
  control.addEventListener(
    'change',
    async () => {
      if (control.disabled) return;
      control.disabled = true;
      control.setAttribute('aria-busy', 'true');
      status.textContent = '';
      try {
        await configuration.patch({ [key]: binding.write() });
      } catch (error) {
        if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error);
      } finally {
        if (!signal.aborted) {
          sync();
          control.disabled = false;
          control.removeAttribute('aria-busy');
        }
      }
    },
    { signal },
  );
  return status;
}
