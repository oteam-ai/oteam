import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { McpTestService } from './mcp-test.service';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';

@Module({
  imports: [AuthModule],
  controllers: [McpController],
  providers: [McpService, McpTestService],
  exports: [McpService],
})
export class McpModule {}