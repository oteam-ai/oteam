import { Global, MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { I18nService } from './i18n.service';
import { LocaleMiddleware } from './locale.middleware';

@Global()
@Module({
  providers: [I18nService, LocaleMiddleware],
  exports: [I18nService],
})
export class I18nModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(LocaleMiddleware).forRoutes('*');
  }
}
