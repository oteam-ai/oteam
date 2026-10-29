import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AgentsModule } from './agents/agents.module';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { ConversationsModule } from './conversations/conversations.module';
import { I18nModule } from './i18n/i18n.module';
import { ModelProvidersModule } from './model-providers/model-providers.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    I18nModule,
    PrismaModule,
    AuthModule,
    AgentsModule,
    ConversationsModule,
    ChatModule,
    ModelProvidersModule,
  ],
})
export class AppModule {}
