import {
  BadRequestException,
  ValidationPipe,
  type ValidationError,
} from '@nestjs/common';
import type { I18nService } from './i18n.service';
import type { MessageKey } from './messages';

const CONSTRAINT_KEYS: Record<string, MessageKey> = {
  isEmail: 'validation.isEmail',
  isString: 'validation.isString',
  minLength: 'validation.minLength',
  maxLength: 'validation.maxLength',
  isBoolean: 'validation.isBoolean',
  isObject: 'validation.isObject',
  isArray: 'validation.isArray',
  isIn: 'validation.isIn',
  matches: 'validation.matches',
  arrayMaxSize: 'validation.arrayMaxSize',
};

const FIELD_KEYS: Record<string, MessageKey> = {
  email: 'field.email',
  name: 'field.name',
  password: 'field.password',
  slug: 'field.slug',
  adapter: 'field.adapter',
  description: 'field.description',
  config: 'field.config',
  enabled: 'field.enabled',
  agentId: 'field.agentId',
  conversationId: 'field.conversationId',
  message: 'field.message',
  model: 'field.model',
  permission: 'field.permission',
  history: 'field.history',
  title: 'field.title',
  role: 'field.role',
  content: 'field.content',
  visibility: 'field.visibility',
  tags: 'field.tags',
  instructions: 'field.instructions',
  skillIds: 'field.skillIds',
  excludedSkillIds: 'field.skillIds',
  userIds: 'field.userIds',
  agentIds: 'field.agentIds',
  source: 'field.source',
  ref: 'field.ref',
  key: 'field.key',
  q: 'field.q',
  limit: 'field.limit',
};

function fieldName(i18n: I18nService, property: string): string {
  const key = FIELD_KEYS[property];
  return key ? i18n.t(key) : property;
}

function collect(
  i18n: I18nService,
  errors: ValidationError[],
  prefix: string,
  output: string[],
): void {
  for (const error of errors) {
    const property = prefix ? `${prefix}.${error.property}` : error.property;
    for (const [constraint] of Object.entries(error.constraints ?? {})) {
      const key = CONSTRAINT_KEYS[constraint] ?? 'validation.unknown';
      const limits = (error.contexts?.[constraint]?.limits ??
        {}) as Record<string, number>;
      output.push(
        i18n.t(key, {
          property: fieldName(i18n, property),
          min: limits.min ?? 0,
          max: limits.max ?? 0,
        }),
      );
    }
    if (error.children?.length) {
      collect(i18n, error.children, property, output);
    }
  }
}

export function createValidationPipe(i18n: I18nService): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    transform: true,
    exceptionFactory: (errors) => {
      const messages: string[] = [];
      collect(i18n, errors, '', messages);
      return new BadRequestException(messages);
    },
  });
}
