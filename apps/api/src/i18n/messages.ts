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
  | 'home.pathInvalid'
  | 'terminal.invalidShell'
  | 'terminal.startFailed'
  | 'common.newChat'
  | 'adapter.unknown'
  | 'gateway.failed'
  | 'cli.requiresCommand'
  | 'cli.exitCode'
  | 'cli.commandNotAllowed'
  | 'acp.commandNotAllowed'
  | 'acp.notInstalled'
  | 'agent.cliDisabled'
  | 'chat.homeUnavailable'
  | 'chat.workspaceDenied'
  | 'sandbox.unavailable'
  | 'sandbox.startFailed'
  | 'sandbox.denied'
  | 'sandbox.timeout'
  | 'sandbox.crashed'
  | 'sandboxSettings.invalidBackend'
  | 'sandboxSettings.unavailable'
  | 'sandboxSettings.hostRequired'
  | 'usage.quotaExceeded'
  | 'usage.turnInProgress'
  | 'usage.reservationFailed'
  | 'usage.invalidRange'
  | 'usage.userNotFound'
  | 'usage.unknownProvider'
  | 'usage.unknownModel'
  | 'pi.failedStart'
  | 'pi.failedModel'
  | 'agent.desc.codex'
  | 'agent.desc.opencode'
  | 'agent.desc.pi'
  | 'agent.desc.agy'
  | 'agent.desc.claudeAcp'
  | 'agent.desc.codexAcp'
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
  | 'field.category'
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
  | 'field.permission'
  | 'skill.notFound'
  | 'skill.forbidden'
  | 'skill.catalogNotFound'
  | 'skill.alreadyInstalled'
  | 'skill.slugTaken'
  | 'skill.invalidSlug'
  | 'skill.invalidDescription'
  | 'skill.instructionsEmpty'
  | 'skill.instructionsTooLong'
  | 'skill.tagsTooLong'
  | 'skill.invalidTags'
  | 'skill.packageMissing'
  | 'skill.packageInvalidZip'
  | 'skill.packageNoSkillMd'
  | 'skill.packageUnsafePath'
  | 'skill.packageTooManyFiles'
  | 'skill.packageTooLarge'
  | 'skill.packageUncompressedTooLarge'
  | 'skill.packageName'
  | 'skill.packageDescription'
  | 'skill.createFailed'
  | 'skill.updateFailed'
  | 'skill.deleteFailed'
  | 'skill.shareSelf'
  | 'skill.userNotFound'
  | 'skill.agentNotFound'
  | 'skill.publishNeedsTeam'
  | 'skill.invalidVisibility'
  | 'field.visibility'
  | 'field.tags'
  | 'field.instructions'
  | 'field.skillIds'
  | 'field.userIds'
  | 'field.agentIds'
  | 'validation.matches'
  | 'validation.arrayMaxSize'
  | 'skill.marketUnavailable'
  | 'skill.marketNotFound'
  | 'skill.marketInstallFailed'
  | 'skill.skillsShInstallFailed'
  | 'skill.teamNotFound'
  | 'skill.teamInstallFailed'
  | 'field.source'
  | 'field.ref'
  | 'field.key'
  | 'field.q'
  | 'field.limit'
  | 'mcp.notFound'
  | 'mcp.forbidden'
  | 'mcp.notGlobal'
  | 'mcp.duplicateName'
  | 'mcp.invalidName'
  | 'mcp.invalidConfig'
  | 'mcp.scopeDowngrade'
  | 'mcp.unsupported'
  | 'mcp.connectFailed'
  | 'mcp.testTimeout';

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
    'home.pathInvalid': 'path is invalid',
    'terminal.invalidShell': 'the selected terminal is not available',
    'terminal.startFailed': 'failed to start terminal: {message}',
    'common.newChat': 'New chat',
    'adapter.unknown': 'unknown agent adapter: {kind}',
    'gateway.failed': 'agent adapter failed: {message}',
    'cli.requiresCommand': 'cli adapter requires "command" in config',
    'cli.exitCode': 'agent cli exited with code {code}',
    'cli.commandNotAllowed': 'CLI command not allowed: {command}',
    'acp.commandNotAllowed': 'ACP command not allowed: {command}',
    'acp.notInstalled': 'ACP agent "{agent}" is not installed on this host.',
    'agent.cliDisabled':
      'CLI agents are disabled on this deployment (set OTEAM_ALLOW_CLI_AGENTS=1 to enable)',
    'chat.homeUnavailable': 'failed to prepare your user directory: {message}',
    'chat.workspaceDenied':
      'the conversation workspace is outside your user directory and cannot be used',
    'sandbox.unavailable':
      'the agent sandbox is unavailable, so this turn was not executed: {message}',
    'sandbox.startFailed': 'failed to start the agent sandbox: {message}',
    'sandbox.denied': 'the sandbox denied access to a path outside your directory',
    'sandbox.timeout': 'the sandboxed command timed out',
    'sandbox.crashed': 'the agent sandbox stopped unexpectedly; this turn was aborted',
    'sandboxSettings.invalidBackend': 'unknown sandbox backend',
    'sandboxSettings.unavailable':
      'sandbox requirements not met, selection unchanged: {message}',
    'sandboxSettings.hostRequired':
      'the host backend is not allowed while OTEAM_SANDBOX=required (the default); choose bwrap or docker',
    'mcp.notFound': 'MCP server not found',
    'mcp.forbidden': 'you cannot manage this MCP server',
    'mcp.notGlobal': 'only a team (global) MCP server can be added to your library',
    'mcp.duplicateName': 'an MCP server named "{name}" already exists',
    'mcp.invalidName':
      'name must start with a letter and contain only letters, digits, "-" or "_"',
    'mcp.invalidConfig': 'invalid MCP configuration: {message}',
    'mcp.scopeDowngrade': 'a team MCP server cannot be changed back to private',
    'mcp.unsupported': 'the installed Pi SDK does not support MCP extensions',
    'mcp.connectFailed': 'MCP connection failed: {message}',
    'mcp.testTimeout': 'MCP connection test timed out',
    'usage.quotaExceeded': 'your monthly token quota has been exhausted',
    'usage.turnInProgress': 'another turn is already running for this account',
    'usage.reservationFailed': 'could not reserve a usage slot, please retry',
    'usage.invalidRange': 'the selected usage date range is invalid',
    'usage.unknownProvider': 'Unknown provider',
    'usage.unknownModel': 'Unknown model',
    'usage.userNotFound': 'user not found',
    'pi.failedStart': 'failed to start Pi session: {message}',
    'pi.failedModel': 'failed to resolve selected model: {message}',
    'agent.desc.codex': 'OpenAI Codex CLI coding agent.',
    'agent.desc.opencode': 'OpenCode CLI coding agent.',
    'agent.desc.pi': 'Pi coding agent via the @earendil-works/pi-coding-agent SDK.',
    'agent.desc.agy': 'Antigravity CLI coding agent via native ACP (Beta).',
    'agent.desc.claudeAcp': 'Claude Code subscription agent via ACP bridge (Beta).',
    'agent.desc.codexAcp': 'OpenAI Codex subscription agent via ACP bridge (Beta).',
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
    'field.category': 'category',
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
    'skill.notFound': 'skill not found',
    'skill.forbidden': 'you cannot manage this skill',
    'skill.catalogNotFound': 'skill catalog entry not found',
    'skill.alreadyInstalled': 'this skill is already installed',
    'skill.slugTaken': 'a skill with this slug already exists',
    'skill.invalidSlug': 'skill slug is invalid',
    'skill.invalidDescription': 'skill description is invalid',
    'skill.instructionsEmpty':
      'skill instructions are empty: SKILL.md must have a body after the frontmatter',
    'skill.instructionsTooLong':
      'skill instructions are too long: the SKILL.md body (after frontmatter) is {chars} chars / {kib} KiB; the limit is {maxChars} chars / {maxKib} KiB',
    'skill.tagsTooLong': 'too many tags or a tag is too long',
    'skill.invalidTags': 'tags must be a JSON array of strings',
    'skill.packageMissing': 'choose a .zip skill package first',
    'skill.packageInvalidZip': 'cannot read the zip archive',
    'skill.packageNoSkillMd': 'the zip must contain a SKILL.md at the package root',
    'skill.packageUnsafePath': 'the zip contains an unsafe path: {path}',
    'skill.packageTooManyFiles': 'the zip exceeds the 1000-file limit',
    'skill.packageTooLarge': 'the zip exceeds the 8 MiB archive limit',
    'skill.packageUncompressedTooLarge': 'the zip exceeds the 25 MiB uncompressed limit',
    'skill.packageName':
      'SKILL.md frontmatter name is required (1-64 chars; non-English names are allowed)',
    'skill.packageDescription':
      'SKILL.md frontmatter description is required (1-1024 chars)',
    'skill.createFailed': 'failed to create skill: {message}',
    'skill.updateFailed': 'failed to update skill: {message}',
    'skill.deleteFailed': 'failed to delete skill: {message}',
    'skill.shareSelf': 'you cannot share a skill with yourself',
    'skill.userNotFound': 'one or more users do not exist',
    'skill.agentNotFound': 'one or more agents do not exist',
    'skill.publishNeedsTeam': 'only team-visible skills can be published to agents',
    'skill.invalidVisibility': 'skill visibility is invalid',
    'field.visibility': 'visibility',
    'field.tags': 'tags',
    'field.instructions': 'instructions',
    'field.skillIds': 'skill IDs',
    'field.userIds': 'user IDs',
    'field.agentIds': 'agent IDs',
    'validation.matches': '{property} has an invalid format',
    'validation.arrayMaxSize': '{property} must contain at most {max} items',
    'skill.marketUnavailable': 'skill market is unavailable, please try again later',
    'skill.marketNotFound': 'skill not found in the market',
    'skill.marketInstallFailed': 'failed to install skill from the market: {message}',
    'skill.skillsShInstallFailed': 'skills CLI install failed: {message}',
    'skill.teamNotFound': 'team skill not found',
    'skill.teamInstallFailed': 'failed to install team skill: {message}',
    'field.source': 'source',
    'field.ref': 'skill reference',
    'field.key': 'skill key',
    'field.q': 'search query',
    'field.limit': 'limit',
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
    'home.pathInvalid': '路径无效',
    'terminal.invalidShell': '所选终端不可用',
    'terminal.startFailed': '启动终端失败：{message}',
    'common.newChat': '新会话',
    'adapter.unknown': '未知的智能体适配器：{kind}',
    'gateway.failed': '智能体适配器执行失败：{message}',
    'cli.requiresCommand': 'cli 适配器需要在 config 中配置 "command"',
    'cli.exitCode': '智能体 CLI 退出，代码 {code}',
    'cli.commandNotAllowed': '不允许的 CLI 命令：{command}',
    'acp.commandNotAllowed': '不允许的 ACP 命令：{command}',
    'acp.notInstalled': '宿主机未安装 ACP 智能体「{agent}」。',
    'agent.cliDisabled': '本部署已禁用 CLI 智能体（设置 OTEAM_ALLOW_CLI_AGENTS=1 可启用）',
    'chat.homeUnavailable': '准备用户目录失败：{message}',
    'chat.workspaceDenied': '会话工作区不在您的用户目录内，无法使用',
    'sandbox.unavailable': '代理沙箱不可用，本轮未执行：{message}',
    'sandbox.startFailed': '启动代理沙箱失败：{message}',
    'sandbox.denied': '沙箱拒绝访问您用户目录之外的路径',
    'sandbox.timeout': '沙箱内命令执行超时',
    'sandbox.crashed': '代理沙箱意外退出，本轮已中止',
    'mcp.notFound': 'MCP 服务器不存在',
    'mcp.forbidden': '无权管理此 MCP 服务器',
    'mcp.notGlobal': '只有团队（全局）MCP 服务器才能添加到我的库',
    'mcp.duplicateName': '已存在名为 "{name}" 的 MCP 服务器',
    'mcp.invalidName': '名称须以字母开头，仅包含字母、数字、"-" 或 "_"',
    'mcp.invalidConfig': 'MCP 配置无效：{message}',
    'mcp.scopeDowngrade': '团队 MCP 服务器不可改为私有',
    'mcp.unsupported': '当前安装的 Pi SDK 不支持 MCP 扩展',
    'mcp.connectFailed': 'MCP 连接失败：{message}',
    'mcp.testTimeout': 'MCP 连接测试超时',
    'sandboxSettings.invalidBackend': '未知的沙箱后端',
    'sandboxSettings.unavailable': '系统条件不满足，未切换：{message}',
    'sandboxSettings.hostRequired':
      'OTEAM_SANDBOX=required（默认）时不允许使用直接运行后端，请选择 bwrap 或 docker',
    'usage.quotaExceeded': '您的本月 token 额度已用完',
    'usage.turnInProgress': '此账号已有正在运行的回合',
    'usage.reservationFailed': '无法预留用量名额，请重试',
    'usage.invalidRange': '所选用量日期范围无效',
    'usage.unknownProvider': '未知供应商',
    'usage.unknownModel': '未知模型',
    'usage.userNotFound': '用户不存在',
    'pi.failedStart': '启动 Pi 会话失败：{message}',
    'pi.failedModel': '解析所选模型失败：{message}',
    'agent.desc.codex': 'OpenAI Codex CLI 编码智能体。',
    'agent.desc.opencode': 'OpenCode CLI 编码智能体。',
    'agent.desc.pi': '通过 @earendil-works/pi-coding-agent SDK 接入的 Pi 编码智能体。',
    'agent.desc.agy': '通过原生 ACP 接入的 Antigravity CLI 智能体（Beta）。',
    'agent.desc.claudeAcp': '通过 ACP 桥接接入的 Claude Code 订阅智能体（Beta）。',
    'agent.desc.codexAcp': '通过 ACP 桥接接入的 OpenAI Codex 订阅智能体（Beta）。',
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
    'field.category': '分类',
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
    'skill.notFound': '技能不存在',
    'skill.forbidden': '无权管理该技能',
    'skill.catalogNotFound': '技能目录条目不存在',
    'skill.alreadyInstalled': '该技能已安装',
    'skill.slugTaken': '同名 slug 的技能已存在',
    'skill.invalidSlug': '技能 slug 无效',
    'skill.invalidDescription': '技能描述无效',
    'skill.instructionsEmpty': '技能指令为空：SKILL.md 的 frontmatter 之后必须包含正文',
    'skill.instructionsTooLong':
      '技能指令过长：SKILL.md 正文（frontmatter 之后）为 {chars} 字符 / {kib} KiB，上限为 {maxChars} 字符 / {maxKib} KiB',
    'skill.tagsTooLong': '技能标签数量或长度超出限制',
    'skill.invalidTags': '标签须为字符串 JSON 数组',
    'skill.packageMissing': '请先选择 .zip 技能包',
    'skill.packageInvalidZip': '无法读取 zip 压缩包',
    'skill.packageNoSkillMd': '压缩包必须包含包根目录的 SKILL.md',
    'skill.packageUnsafePath': '压缩包包含不安全路径：{path}',
    'skill.packageTooManyFiles': '压缩包超过 1000 个文件上限',
    'skill.packageTooLarge': '压缩包超过 8 MiB 上限',
    'skill.packageUncompressedTooLarge': '压缩包解压后超过 25 MiB 上限',
    'skill.packageName':
      'SKILL.md frontmatter 的 name 必填（1-64 字符，允许非英文名称）',
    'skill.packageDescription':
      'SKILL.md frontmatter 的 description 必填（1-1024 字符）',
    'skill.createFailed': '创建技能失败：{message}',
    'skill.updateFailed': '更新技能失败：{message}',
    'skill.deleteFailed': '删除技能失败：{message}',
    'skill.shareSelf': '不能将技能分享给自己',
    'skill.userNotFound': '一个或多个用户不存在',
    'skill.agentNotFound': '一个或多个智能体不存在',
    'skill.publishNeedsTeam': '只有团队可见的技能才能发布到智能体',
    'skill.invalidVisibility': '技能可见性无效',
    'field.visibility': '可见性',
    'field.tags': '标签',
    'field.instructions': '指令',
    'field.skillIds': '技能 ID',
    'field.userIds': '用户 ID',
    'field.agentIds': '智能体 ID',
    'validation.matches': '{property}格式不正确',
    'validation.arrayMaxSize': '{property}最多包含 {max} 项',
    'skill.marketUnavailable': '技能市场暂不可用，请稍后重试',
    'skill.marketNotFound': '技能市场中不存在该技能',
    'skill.marketInstallFailed': '从技能市场安装失败：{message}',
    'skill.skillsShInstallFailed': 'skills 命令行安装失败：{message}',
    'skill.teamNotFound': '团队技能不存在',
    'skill.teamInstallFailed': '安装团队技能失败：{message}',
    'field.source': '来源',
    'field.ref': '技能标识',
    'field.key': '技能 key',
    'field.q': '搜索关键词',
    'field.limit': '数量上限',
  },
};
