import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { I18nModule } from '../i18n/i18n.module';
import { QuotaService } from './quota.service';
import { UsageController } from './usage.controller';
import { UsageQueryService } from './usage-query.service';
import { UsageService } from './usage.service';

@Module({
  imports: [AuthModule, I18nModule],
  controllers: [UsageController],
  providers: [UsageService, QuotaService, UsageQueryService],
  exports: [UsageService, QuotaService],
})
export class UsageModule {}
