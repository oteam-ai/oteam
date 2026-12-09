import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { McpTestService } from './mcp-test.service';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';
import { McpMarketSeedService } from './market/mcp-market-seed.service';

@Module({
  imports: [AuthModule],
  controllers: [McpController],
  providers: [McpService, McpTestService, McpMarketSeedService],
  exports: [McpService],
})
export class McpModule {}