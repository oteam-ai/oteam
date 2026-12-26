import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AgentsModule } from './agents/agents.module';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { ConversationsModule } from './conversations/conversations.module';
import { I18nModule } from './i18n/i18n.module';
import { KnowledgeModule } from './knowledge/knowledge.module';
import { McpModule } from './mcp/mcp.module';
import { ModelProvidersModule } from './model-providers/model-providers.module';
import { PrismaModule } from './prisma/prisma.module';
import { SandboxSettingsModule } from './sandbox-settings/sandbox-settings.module';
import { SkillsModule } from './skills/skills.module';
import { TerminalModule } from './terminals/terminal.module';
import { UsageModule } from './usage/usage.module';
import { UsersModule } from './users/users.module';
import { WorkspacesModule } from './workspaces/workspaces.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    I18nModule,
    PrismaModule,
    KnowledgeModule,
    AuthModule,
    AgentsModule,
    SkillsModule,
    ConversationsModule,
    ChatModule,
    ModelProvidersModule,
    McpModule,
    WorkspacesModule,
    TerminalModule,
    UsersModule,
    SandboxSettingsModule,
    UsageModule,
  ],
})
export class AppModule {}
