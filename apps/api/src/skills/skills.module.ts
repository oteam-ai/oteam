import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MarketService } from './market/market.service';
import { SkillhubProvider } from './market/skillhub.provider';
import { SkillsShProvider } from './market/skills-sh.provider';
import { SkillsController } from './skills.controller';
import { SkillsService } from './skills.service';

@Module({
  imports: [AuthModule],
  controllers: [SkillsController],
  providers: [SkillsService, MarketService, SkillhubProvider, SkillsShProvider],
  exports: [SkillsService],
})
export class SkillsModule {}
