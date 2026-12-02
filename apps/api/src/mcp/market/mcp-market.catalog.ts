/**
 * Curated "MCP market" catalog of popular Model Context Protocol servers.
 *
 * Every entry ships bilingual name/description and a ready-to-run connection
 * template. stdio commands launch inside the agent sandbox (npx is available
 * there); `fields` lists the credentials/arguments the user supplies in the
 * quick-setup dialog. Values are always passed literally — never shell-expanded.
 */
export type McpCategoryKey =
  | 'browser'
  | 'search'
  | 'dev'
  | 'data'
  | 'productivity'
  | 'cloud';

export interface CatalogMcpField {
  key: string;
  label: { en: string; zh: string };
  hint: { en: string; zh: string };
  placeholder: string;
  in: 'env' | 'header';
  required: boolean;
  secret: boolean;
}

export interface CatalogMcp {
  /** Stable kebab-case id; also the default server name on install. */
  id: string;
  category: McpCategoryKey;
  /** Popularity metric (approximate GitHub stars) used for ranking. */
  stars: number;
  name: { en: string; zh: string };
  description: { en: string; zh: string };
  transport: 'stdio' | 'http';
  command: string;
  args: string[];
  url: string;
  fields: CatalogMcpField[];
  homepage: string;
  tags: string[];
}

export const MCP_CATEGORIES: { key: McpCategoryKey; name: { en: string; zh: string } }[] = [
  { key: 'browser', name: { en: 'Browser', zh: '浏览器' } },
  { key: 'search', name: { en: 'Search', zh: '搜索' } },
  { key: 'dev', name: { en: 'Development', zh: '开发' } },
  { key: 'data', name: { en: 'Data', zh: '数据' } },
  { key: 'productivity', name: { en: 'Productivity', zh: '效率' } },
  { key: 'cloud', name: { en: 'Cloud', zh: '云服务' } },
];

const NPX = 'npx';

export const MCP_CATALOG: CatalogMcp[] = [
  {
    id: 'playwright',
    category: 'browser',
    stars: 12400,
    name: { en: 'Playwright', zh: 'Playwright 浏览器' },
    description: {
      en: 'Drive a real browser: navigate pages, click, fill forms, take screenshots and read rendered content through accessibility snapshots.',
      zh: '操控真实浏览器：打开网页、点击、填写表单、截图，并通过无障碍快照读取渲染后的页面内容。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@playwright/mcp@latest'],
    url: '',
    fields: [],
    homepage: 'https://github.com/microsoft/playwright-mcp',
    tags: ['browser', 'automation', 'screenshot'],
  },
  {
    id: 'context7',
    category: 'search',
    stars: 9100,
    name: { en: 'Context7', zh: 'Context7 文档' },
    description: {
      en: 'Pull up-to-date, version-specific documentation and code examples for any library straight into the prompt.',
      zh: '为任意代码库拉取最新、对应版本的官方文档与代码示例，直接注入上下文，避免过时 API。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@upstash/context7-mcp@latest'],
    url: '',
    fields: [],
    homepage: 'https://github.com/upstash/context7',
    tags: ['docs', 'library', 'reference'],
  },
  {
    id: 'deepwiki',
    category: 'search',
    stars: 7300,
    name: { en: 'DeepWiki', zh: 'DeepWiki 仓库问答' },
    description: {
      en: 'Ask questions about any public GitHub repository and get AI-generated, citation-backed answers from its wiki. No credentials needed.',
      zh: '针对任意公开 GitHub 仓库提问，获得基于其 Wiki 生成、带引用的解答。无需任何凭据，开箱即用。',
    },
    transport: 'http',
    command: '',
    args: [],
    url: 'https://mcp.deepwiki.com/mcp',
    fields: [],
    homepage: 'https://deepwiki.com',
    tags: ['github', 'wiki', 'qa'],
  },
  {
    id: 'github',
    category: 'dev',
    stars: 6200,
    name: { en: 'GitHub', zh: 'GitHub' },
    description: {
      en: 'Manage repositories, issues, pull requests and code search on GitHub with a personal access token.',
      zh: '使用个人访问令牌管理 GitHub 仓库、Issue、Pull Request，并进行代码搜索。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-github'],
    url: '',
    fields: [
      {
        key: 'GITHUB_PERSONAL_ACCESS_TOKEN',
        label: { en: 'Personal access token', zh: '个人访问令牌' },
        hint: {
          en: 'A GitHub PAT with repo / read:org scopes. Passed literally to the server.',
          zh: '具备 repo / read:org 权限的 GitHub PAT，以字面量传入服务器。',
        },
        placeholder: 'ghp_...',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/github',
    tags: ['git', 'issues', 'pull-request'],
  },
  {
    id: 'memory',
    category: 'productivity',
    stars: 4100,
    name: { en: 'Memory', zh: '知识图谱记忆' },
    description: {
      en: 'A persistent knowledge-graph memory: create entities, relations and observations that survive across conversations.',
      zh: '持久化的知识图谱记忆：创建实体、关系与观察记录，跨会话保留，让智能体记住长期信息。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-memory'],
    url: '',
    fields: [],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory',
    tags: ['memory', 'knowledge-graph'],
  },
  {
    id: 'sequential-thinking',
    category: 'productivity',
    stars: 3600,
    name: { en: 'Sequential Thinking', zh: '顺序思考' },
    description: {
      en: 'A structured tool for step-by-step reasoning: break a problem into numbered thoughts, revise and branch as understanding grows.',
      zh: '结构化的逐步推理工具：把问题拆解为编号的思考步骤，随理解深入而修正、分支，适合复杂规划。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
    url: '',
    fields: [],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking',
    tags: ['reasoning', 'planning'],
  },
  {
    id: 'filesystem',
    category: 'data',
    stars: 3000,
    name: { en: 'Filesystem', zh: '文件系统' },
    description: {
      en: 'Read, write, search and edit files inside an allowed directory. Set the directory argument to the path the sandbox should expose.',
      zh: '在允许的目录内读取、写入、搜索与编辑文件。将目录参数设置为沙箱中要暴露的路径。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-filesystem', '/workspace'],
    url: '',
    fields: [],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem',
    tags: ['files', 'read', 'write'],
  },
  {
    id: 'brave-search',
    category: 'search',
    stars: 2600,
    name: { en: 'Brave Search', zh: 'Brave 搜索' },
    description: {
      en: 'Web and local search powered by the Brave Search API. Requires a Brave API key.',
      zh: '基于 Brave Search API 的网页与本地搜索，需要 Brave API 密钥。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-brave-search'],
    url: '',
    fields: [
      {
        key: 'BRAVE_API_KEY',
        label: { en: 'Brave API key', zh: 'Brave API 密钥' },
        hint: {
          en: 'From the Brave Search API dashboard (free tier available).',
          zh: '来自 Brave Search API 控制台（提供免费额度）。',
        },
        placeholder: 'BSA...',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/brave-search',
    tags: ['web', 'search'],
  },
  {
    id: 'postgres',
    category: 'data',
    stars: 2300,
    name: { en: 'PostgreSQL', zh: 'PostgreSQL' },
    description: {
      en: 'Run read-only SQL queries and inspect schema against a PostgreSQL database. Provide the connection string as the argument.',
      zh: '对 PostgreSQL 数据库执行只读 SQL 查询并查看表结构。将连接字符串作为参数填入。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-postgres', 'postgresql://user:pass@host:5432/db'],
    url: '',
    fields: [],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/postgres',
    tags: ['sql', 'database', 'readonly'],
  },
  {
    id: 'puppeteer',
    category: 'browser',
    stars: 2100,
    name: { en: 'Puppeteer', zh: 'Puppeteer 浏览器' },
    description: {
      en: 'Browser automation and web scraping with Puppeteer: navigate, screenshot, click and execute JavaScript in a headless page.',
      zh: '使用 Puppeteer 进行浏览器自动化与网页抓取：导航、截图、点击，并在无头页面中执行 JavaScript。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-puppeteer'],
    url: '',
    fields: [],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/puppeteer',
    tags: ['browser', 'scraping'],
  },
  {
    id: 'sqlite',
    category: 'data',
    stars: 1900,
    name: { en: 'SQLite', zh: 'SQLite' },
    description: {
      en: 'Query and inspect a SQLite database file with read/write SQL and schema exploration. Set the database path argument.',
      zh: '对 SQLite 数据库文件执行读写 SQL 与表结构探索。将数据库路径作为参数填入。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-sqlite', '/workspace/data.db'],
    url: '',
    fields: [],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/sqlite',
    tags: ['sql', 'database', 'local'],
  },
  {
    id: 'slack',
    category: 'productivity',
    stars: 1750,
    name: { en: 'Slack', zh: 'Slack' },
    description: {
      en: 'Read channels, post messages and manage a Slack workspace with a bot token and team id.',
      zh: '使用机器人令牌与团队 ID 读取频道、发送消息并管理 Slack 工作区。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-slack'],
    url: '',
    fields: [
      {
        key: 'SLACK_BOT_TOKEN',
        label: { en: 'Bot token', zh: '机器人令牌' },
        hint: { en: 'Slack app bot token (xoxb-...).', zh: 'Slack 应用机器人令牌（xoxb-...）。' },
        placeholder: 'xoxb-...',
        in: 'env',
        required: true,
        secret: true,
      },
      {
        key: 'SLACK_TEAM_ID',
        label: { en: 'Team / workspace id', zh: '团队 / 工作区 ID' },
        hint: { en: 'The Slack workspace id (T...).', zh: 'Slack 工作区 ID（T...）。' },
        placeholder: 'T01234567',
        in: 'env',
        required: true,
        secret: false,
      },
    ],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/slack',
    tags: ['chat', 'messages'],
  },
  {
    id: 'notion',
    category: 'productivity',
    stars: 1650,
    name: { en: 'Notion', zh: 'Notion' },
    description: {
      en: 'Search, read and update Notion pages and databases with an integration token.',
      zh: '使用集成令牌搜索、读取与更新 Notion 页面和数据库。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@notionhq/notion-mcp-server'],
    url: '',
    fields: [
      {
        key: 'NOTION_TOKEN',
        label: { en: 'Integration token', zh: '集成令牌' },
        hint: {
          en: 'A Notion internal integration secret (secret_... / ntn_...).',
          zh: 'Notion 内部集成密钥（secret_... / ntn_...）。',
        },
        placeholder: 'ntn_...',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/makenotion/notion-mcp-server',
    tags: ['docs', 'database', 'wiki'],
  },
  {
    id: 'gitlab',
    category: 'dev',
    stars: 1500,
    name: { en: 'GitLab', zh: 'GitLab' },
    description: {
      en: 'Manage GitLab projects, issues and merge requests with a personal access token.',
      zh: '使用个人访问令牌管理 GitLab 项目、Issue 与合并请求。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-gitlab'],
    url: '',
    fields: [
      {
        key: 'GITLAB_PERSONAL_ACCESS_TOKEN',
        label: { en: 'Personal access token', zh: '个人访问令牌' },
        hint: { en: 'A GitLab PAT with api scope.', zh: '具备 api 权限的 GitLab PAT。' },
        placeholder: 'glpat-...',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/gitlab',
    tags: ['git', 'issues', 'merge-request'],
  },
  {
    id: 'stripe',
    category: 'cloud',
    stars: 1350,
    name: { en: 'Stripe', zh: 'Stripe' },
    description: {
      en: 'Inspect customers, payments, subscriptions and invoices through the Stripe API with a secret key.',
      zh: '通过 Stripe API 查看客户、支付、订阅与发票，需要密钥。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@stripe/mcp', '--tools=all'],
    url: '',
    fields: [
      {
        key: 'STRIPE_SECRET_KEY',
        label: { en: 'Secret key', zh: '密钥' },
        hint: { en: 'A Stripe secret key (sk_...). Use a restricted key.', zh: 'Stripe 密钥（sk_...），建议使用受限密钥。' },
        placeholder: 'sk_...',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/stripe/agent-toolkit',
    tags: ['payments', 'billing'],
  },
  {
    id: 'google-maps',
    category: 'productivity',
    stars: 1200,
    name: { en: 'Google Maps', zh: 'Google 地图' },
    description: {
      en: 'Geocode addresses, search places, get directions and elevation via the Google Maps API.',
      zh: '通过 Google Maps API 进行地址地理编码、地点搜索、路线与海拔查询。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-google-maps'],
    url: '',
    fields: [
      {
        key: 'GOOGLE_MAPS_API_KEY',
        label: { en: 'Maps API key', zh: 'Maps API 密钥' },
        hint: { en: 'A Google Cloud API key with Maps services enabled.', zh: '已启用 Maps 服务的 Google Cloud API 密钥。' },
        placeholder: 'AIza...',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/google-maps',
    tags: ['maps', 'places', 'directions'],
  },
  {
    id: 'cloudflare',
    category: 'cloud',
    stars: 1100,
    name: { en: 'Cloudflare', zh: 'Cloudflare' },
    description: {
      en: 'Manage Workers, KV, R2 and D1 on Cloudflare with an API token and account id.',
      zh: '使用 API 令牌与账户 ID 管理 Cloudflare 的 Workers、KV、R2 与 D1。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@cloudflare/mcp-server-cloudflare'],
    url: '',
    fields: [
      {
        key: 'CLOUDFLARE_API_TOKEN',
        label: { en: 'API token', zh: 'API 令牌' },
        hint: { en: 'A Cloudflare API token with the needed permissions.', zh: '具备所需权限的 Cloudflare API 令牌。' },
        placeholder: 'cf-...',
        in: 'env',
        required: true,
        secret: true,
      },
      {
        key: 'CLOUDFLARE_ACCOUNT_ID',
        label: { en: 'Account id', zh: '账户 ID' },
        hint: { en: 'Your Cloudflare account id.', zh: '你的 Cloudflare 账户 ID。' },
        placeholder: 'a1b2c3...',
        in: 'env',
        required: true,
        secret: false,
      },
    ],
    homepage: 'https://github.com/cloudflare/mcp-server-cloudflare',
    tags: ['workers', 'kv', 'r2'],
  },
  {
    id: 'sentry',
    category: 'dev',
    stars: 950,
    name: { en: 'Sentry', zh: 'Sentry' },
    description: {
      en: 'Retrieve and inspect issues, events and stack traces from Sentry with an auth token.',
      zh: '使用认证令牌从 Sentry 获取并查看 Issue、事件与堆栈信息。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-sentry'],
    url: '',
    fields: [
      {
        key: 'SENTRY_AUTH_TOKEN',
        label: { en: 'Auth token', zh: '认证令牌' },
        hint: { en: 'A Sentry auth token with project:read scopes.', zh: '具备 project:read 权限的 Sentry 认证令牌。' },
        placeholder: 'sntrys_...',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/sentry',
    tags: ['errors', 'monitoring'],
  },
  {
    id: 'everything',
    category: 'dev',
    stars: 800,
    name: { en: 'Everything (reference)', zh: 'Everything（参考服务器）' },
    description: {
      en: 'The official reference server exercising every MCP feature: echo, add, sample tools, prompts and resources. Great for a first connection test.',
      zh: '官方参考服务器，演示 MCP 的全部能力：echo、add、采样等工具、提示与资源。非常适合首次连接测试。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-everything'],
    url: '',
    fields: [],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/everything',
    tags: ['reference', 'demo', 'test'],
  },
  {
    id: 'aws-kb',
    category: 'cloud',
    stars: 700,
    name: { en: 'AWS KB Retrieval', zh: 'AWS 知识库检索' },
    description: {
      en: 'Retrieve from AWS Bedrock Knowledge Bases with AWS credentials and a knowledge base id.',
      zh: '使用 AWS 凭据与知识库 ID 从 AWS Bedrock Knowledge Bases 检索内容。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-aws-kb-retrieval'],
    url: '',
    fields: [
      {
        key: 'AWS_ACCESS_KEY_ID',
        label: { en: 'AWS access key id', zh: 'AWS 访问密钥 ID' },
        hint: { en: 'IAM access key id.', zh: 'IAM 访问密钥 ID。' },
        placeholder: 'AKIA...',
        in: 'env',
        required: true,
        secret: true,
      },
      {
        key: 'AWS_SECRET_ACCESS_KEY',
        label: { en: 'AWS secret access key', zh: 'AWS 私有访问密钥' },
        hint: { en: 'IAM secret access key.', zh: 'IAM 私有访问密钥。' },
        placeholder: 'aws-secret',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/aws-kb-retrieval-server',
    tags: ['aws', 'bedrock', 'rag'],
  },
  {
    id: 'everart',
    category: 'productivity',
    stars: 600,
    name: { en: 'EverArt', zh: 'EverArt 图像生成' },
    description: {
      en: 'Generate images with EverArt models using an API key.',
      zh: '使用 API 密钥调用 EverArt 模型生成图像。',
    },
    transport: 'stdio',
    command: NPX,
    args: ['-y', '@modelcontextprotocol/server-everart'],
    url: '',
    fields: [
      {
        key: 'EVERART_API_KEY',
        label: { en: 'EverArt API key', zh: 'EverArt API 密钥' },
        hint: { en: 'Your EverArt API key.', zh: '你的 EverArt API 密钥。' },
        placeholder: 'ea_...',
        in: 'env',
        required: true,
        secret: true,
      },
    ],
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/everart',
    tags: ['image', 'generation'],
  },
];

/** Looks up one catalog entry by its stable id. */
export function findCatalogMcp(id: string): CatalogMcp | undefined {
  return MCP_CATALOG.find((entry) => entry.id === id);
}