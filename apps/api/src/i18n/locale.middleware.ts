import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { I18nService } from './i18n.service';
import type { Locale } from './messages';

@Injectable()
export class LocaleMiddleware implements NestMiddleware {
  constructor(private readonly i18n: I18nService) {}

  use(req: Request, _res: Response, next: NextFunction): void {
    const header = req.headers['accept-language'];
    const locale: Locale =
      typeof header === 'string' && header.toLowerCase().startsWith('zh')
        ? 'zh'
        : 'en';
    this.i18n.run(locale, () => next());
  }
}
