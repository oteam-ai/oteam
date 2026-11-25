import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SandboxSettingsController } from './sandbox-settings.controller';
import { SandboxSettingsService } from './sandbox-settings.service';

@Module({
  imports: [AuthModule],
  controllers: [SandboxSettingsController],
  providers: [SandboxSettingsService],
})
export class SandboxSettingsModule {}