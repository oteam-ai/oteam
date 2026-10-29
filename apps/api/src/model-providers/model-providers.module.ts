import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ModelProvidersController } from './model-providers.controller';
import { ModelProvidersService } from './model-providers.service';

@Module({
  imports: [AuthModule],
  controllers: [ModelProvidersController],
  providers: [ModelProvidersService],
})
export class ModelProvidersModule {}
