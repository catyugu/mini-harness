import { Service, type Context } from '@catyugu/mini-harness/cordis';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type {
  LocaleDictOf,
  LocaleNamespace,
  Translate,
  TranslateNS,
} from '@mini-harness/ui-slots/browser/api';
import type { LocaleId, LocaleService, LocaleSnapshot } from './index.ts';
import { errorKeys } from '@mini-harness/ui-slots/browser/common';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

export class LocaleRuntime implements LocaleService {
  private readonly dictionaries = new Map<string, Record<LocaleId, Readonly<Record<string, string>>>>();
  private readonly bindings = new Map<string, Translate>();
  private readonly notifications: ReturnType<typeof createNotifier>;
  private snapshot: LocaleSnapshot;
  private readonly preferred: LocaleId;

  constructor(
    private readonly ctx: Context,
    private readonly save: (locale: LocaleId) => Promise<void>,
  ) {
    this.notifications = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
    const languages = typeof navigator === 'undefined' ? [] : navigator.languages;
    const first = languages
      .map((value) => value.toLowerCase().split('-')[0])
      .find((value) => value === 'en' || value === 'zh');
    this.preferred = first ?? 'en';
    this.snapshot = { active: this.preferred, revision: 0 };
  }

  getSnapshot = () => this.snapshot;
  subscribe = (notify: () => void) => this.notifications.subscribe(notify);

  adopt(locale: LocaleId | undefined) {
    const active = locale ?? this.preferred;
    if (this.snapshot.active !== active) this.publish(active);
  }

  async setLocale(locale: LocaleId) {
    await this.save(locale);
  }

  resolveText(text: LocalizedText) {
    if (typeof text === 'string') return text;
    return text[this.snapshot.active] ?? text.en;
  }

  formatError(error: unknown) {
    if (error && typeof error === 'object' && 'en' in error && typeof error.en === 'string')
      return this.resolveText({
        en: error.en,
        ...('zh' in error && typeof error.zh === 'string' ? { zh: error.zh } : {}),
      });
    let code: string | undefined;
    let detail = '';
    if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string')
      code = error.code;
    if (error && typeof error === 'object' && 'detail' in error && typeof error.detail === 'string')
      detail = error.detail;
    else if (error instanceof Error) detail = error.message;
    else if (typeof error === 'string') detail = error;
    const key = code ? errorKeys[code] : undefined;
    const translate = this.bind('common');
    if (!key) return detail ? translate('actionFailed', { message: detail }) : translate('errorUnexpected');
    const message = translate(key);
    return detail ? message + '\n' + detail : message;
  }

  register<N extends LocaleNamespace>(namespace: N, dictionaries: Record<LocaleId, LocaleDictOf<N>>) {
    return Service.caller(this).effect(() => {
      if (this.dictionaries.has(namespace)) throw new Error('Duplicate locale namespace: ' + namespace);
      this.dictionaries.set(namespace, dictionaries);
      this.publish(this.snapshot.active);
      return () => {
        this.dictionaries.delete(namespace);
        this.publish(this.snapshot.active);
      };
    });
  }

  bind<N extends LocaleNamespace>(namespace: N): TranslateNS<N>;
  bind(namespace: string): Translate {
    const previous = this.bindings.get(namespace);
    if (previous) return previous;
    const translate: Translate = (key, params) => {
      const local = this.dictionaries.get(namespace);
      const common = this.dictionaries.get('common');
      const language = this.snapshot.active;
      const template =
        local?.[language][key] ?? local?.en[key] ?? common?.[language][key] ?? common?.en[key] ?? key;
      return template.replace(/\{([^{}]+)\}/g, (match: string, name: string) =>
        String(params?.[name] ?? match),
      );
    };
    this.bindings.set(namespace, translate);
    return translate;
  }

  private publish(active: LocaleId) {
    const changed = active !== this.snapshot.active;
    this.snapshot = { active, revision: this.snapshot.revision + 1 };
    if (typeof document !== 'undefined') document.documentElement.lang = active === 'zh' ? 'zh-CN' : 'en';
    this.notifications.notify();
    if (changed) this.ctx.emit('locale/change', this.snapshot);
  }
}
