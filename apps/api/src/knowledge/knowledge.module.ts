import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeService } from './knowledge.service';
import { PageIndexRuntimeService } from './pageindex-runtime.service';

@Module({
  imports: [AuthModule],
  controllers: [KnowledgeController],
  providers: [KnowledgeService, PageIndexRuntimeService],
  exports: [KnowledgeService, PageIndexRuntimeService],
})
export class KnowledgeModule {}
