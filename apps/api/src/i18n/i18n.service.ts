import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { messages, type Locale, type MessageKey, type TranslateFn } from './messages';

@Injectable()
export class I18nService {
  private readonly storage = new AsyncLocalStorage<Locale>();

  run<T>(locale: Locale, callback: () => T): T {
    return this.storage.run(locale, callback);
  }

  locale(): Locale {
    return this.storage.getStore() ?? 'en';
  }

  readonly t: TranslateFn = (key, vars) => {
    const locale = this.locale();
    let template = messages[locale][key] ?? messages.en[key] ?? key;
    if (vars) {
      for (const [name, value] of Object.entries(vars)) {
        template = template.replaceAll(`{${name}}`, String(value));
      }
    }
    return template;
  };
}

export type { MessageKey, TranslateFn };
