import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AgentAdapterRegistry } from './adapters/registry';
import { AgentGateway } from './gateway/agent-gateway';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';

@Module({
  imports: [AuthModule],
  controllers: [AgentsController],
  providers: [AgentsService, AgentAdapterRegistry, AgentGateway],
  exports: [AgentsService, AgentAdapterRegistry, AgentGateway],
})
export class AgentsModule {}
