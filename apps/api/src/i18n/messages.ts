export type Locale = 'en' | 'zh';

export type MessageKey =
  | 'auth.emailRegistered'
  | 'auth.invalidCredentials'
  | 'auth.userNotFound'
  | 'auth.missingToken'
  | 'auth.invalidToken'
  | 'auth.adminOnly'
  | 'users.selfAdminChange'
  | 'agent.notFound'
  | 'agent.notFoundOrDisabled'
  | 'conversation.notFound'
  | 'conversation.forkedTitle'
  | 'workspace.invalidName'
  | 'workspace.duplicateName'
  | 'workspace.notFound'
  | 'workspace.createFailed'
  | 'workspace.renameFailed'
  | 'workspace.deleteFailed'
  | 'workspace.fileRequired'
  | 'workspace.fileTooLarge'
  | 'workspace.uploadFailed'
  | 'workspace.reorderInvalidIds'
  | 'common.newChat'
  | 'adapter.unknown'
  | 'gateway.failed'
  | 'cli.requiresCommand'
  | 'cli.exitCode'
  | 'pi.failedStart'
  | 'pi.failedModel'
  | 'agent.desc.codex'
  | 'agent.desc.opencode'
  | 'agent.desc.pi'
  | 'validation.isEmail'
  | 'validation.isString'
  | 'validation.minLength'
  | 'validation.maxLength'
  | 'validation.isBoolean'
  | 'validation.isObject'
  | 'validation.isArray'
  | 'validation.isIn'
  | 'validation.unknown'
  | 'field.email'
  | 'field.name'
  | 'field.password'
  | 'field.slug'
  | 'field.adapter'
  | 'field.description'
  | 'field.config'
  | 'field.enabled'
  | 'field.agentId'
  | 'field.conversationId'
  | 'field.message'
  | 'field.history'
  | 'field.title'
  | 'field.role'
  | 'field.content'
  | 'field.model'
  | 'field.permission';

export type TranslateFn = (
  key: MessageKey,
  vars?: Record<string, string | number>,
) => string;

export const messages: Record<Locale, Record<MessageKey, string>> = {
  en: {
    'auth.emailRegistered': 'email already registered',
    'auth.invalidCredentials': 'invalid credentials',
    'auth.userNotFound': 'user not found',
    'auth.missingToken': 'missing token',
    'auth.invalidToken': 'invalid or expired token',
    'auth.adminOnly': 'only administrators can perform this action',
    'users.selfAdminChange': 'you cannot change your own administrator role',
    'agent.notFound': 'agent not found',
    'agent.notFoundOrDisabled': 'agent not found or disabled',
    'conversation.notFound': 'conversation not found',
    'conversation.forkedTitle': 'Fork of {title}',
    'workspace.invalidName': 'workspace name is invalid',
    'workspace.duplicateName': 'a workspace with this name already exists',
    'workspace.notFound': 'workspace not found',
    'workspace.createFailed': 'failed to create workspace: {message}',
    'workspace.renameFailed': 'failed to rename workspace: {message}',
    'workspace.deleteFailed': 'failed to delete workspace: {message}',
    'workspace.fileRequired': 'an uploaded file is required',
    'workspace.fileTooLarge': 'the uploaded file is too large',
    'workspace.uploadFailed': 'failed to upload file: {message}',
    'workspace.reorderInvalidIds': 'one or more conversation ids are invalid',
    'common.newChat': 'New chat',
    'adapter.unknown': 'unknown agent adapter: {kind}',
    'gateway.failed': 'agent adapter failed: {message}',
    'cli.requiresCommand': 'cli adapter requires "command" in config',
    'cli.exitCode': 'agent cli exited with code {code}',
    'pi.failedStart': 'failed to start Pi session: {message}',
    'pi.failedModel': 'failed to resolve selected model: {message}',
    'agent.desc.codex': 'OpenAI Codex CLI coding agent.',
    'agent.desc.opencode': 'OpenCode CLI coding agent.',
    'agent.desc.pi': 'Pi coding agent via the @earendil-works/pi-coding-agent SDK.',
    'validation.isEmail': '{property} must be a valid email',
    'validation.isString': '{property} must be a string',
    'validation.minLength': '{property} must be at least {min} characters',
    'validation.maxLength': '{property} must be at most {max} characters',
    'validation.isBoolean': '{property} must be a boolean',
    'validation.isObject': '{property} must be an object',
    'validation.isArray': '{property} must be an array',
    'validation.isIn': '{property} has an unsupported value',
    'validation.unknown': '{property} is invalid',
    'field.email': 'email',
    'field.name': 'name',
    'field.password': 'password',
    'field.slug': 'slug',
    'field.adapter': 'adapter',
    'field.description': 'description',
    'field.config': 'config',
    'field.enabled': 'enabled',
    'field.agentId': 'agentId',
    'field.conversationId': 'conversationId',
    'field.message': 'message',
    'field.history': 'history',
    'field.title': 'title',
    'field.role': 'role',
    'field.content': 'content',
    'field.model': 'model',
    'field.permission': 'permission mode',
  },
  zh: {
    'auth.emailRegistered': '该邮箱已被注册',
    'auth.invalidCredentials': '邮箱或密码错误',
    'auth.userNotFound': '用户不存在',
    'auth.missingToken': '缺少登录令牌',
    'auth.invalidToken': '登录令牌无效或已过期',
    'auth.adminOnly': '只有管理员才能执行此操作',
    'users.selfAdminChange': '不能更改自己的管理员身份',
    'agent.notFound': '智能体不存在',
    'agent.notFoundOrDisabled': '智能体不存在或已禁用',
    'conversation.notFound': '会话不存在',
    'conversation.forkedTitle': '{title} 的分叉',
    'workspace.invalidName': '工作区名称无效',
    'workspace.duplicateName': '同名工作区已存在',
    'workspace.notFound': '工作区不存在',
    'workspace.createFailed': '创建工作区失败：{message}',
    'workspace.renameFailed': '重命名工作区失败：{message}',
    'workspace.deleteFailed': '删除工作区失败：{message}',
    'workspace.fileRequired': '请选择要上传的文件',
    'workspace.fileTooLarge': '文件过大',
    'workspace.uploadFailed': '上传文件失败：{message}',
    'workspace.reorderInvalidIds': '存在无效的会话 ID',
    'common.newChat': '新会话',
    'adapter.unknown': '未知的智能体适配器：{kind}',
    'gateway.failed': '智能体适配器执行失败：{message}',
    'cli.requiresCommand': 'cli 适配器需要在 config 中配置 "command"',
    'cli.exitCode': '智能体 CLI 退出，代码 {code}',
    'pi.failedStart': '启动 Pi 会话失败：{message}',
    'pi.failedModel': '解析所选模型失败：{message}',
    'agent.desc.codex': 'OpenAI Codex CLI 编码智能体。',
    'agent.desc.opencode': 'OpenCode CLI 编码智能体。',
    'agent.desc.pi': '通过 @earendil-works/pi-coding-agent SDK 接入的 Pi 编码智能体。',
    'validation.isEmail': '{property}格式不正确',
    'validation.isString': '{property}必须是字符串',
    'validation.minLength': '{property}长度不能少于 {min} 个字符',
    'validation.maxLength': '{property}长度不能超过 {max} 个字符',
    'validation.isBoolean': '{property}必须是布尔值',
    'validation.isObject': '{property}必须是对象',
    'validation.isArray': '{property}必须是数组',
    'validation.isIn': '{property}的取值不受支持',
    'validation.unknown': '{property}无效',
    'field.email': '邮箱',
    'field.name': '昵称',
    'field.password': '密码',
    'field.slug': 'slug',
    'field.adapter': 'adapter',
    'field.description': '描述',
    'field.config': 'config',
    'field.enabled': '启用状态',
    'field.agentId': '智能体 ID',
    'field.conversationId': '会话 ID',
    'field.message': '消息',
    'field.model': '模型',
    'field.permission': '权限模式',
    'field.history': '历史记录',
    'field.title': '标题',
    'field.role': '角色',
    'field.content': '内容',
  },
};
