/** Built-in model provider catalogue, based on the Octop provider presets. */
export interface ModelProviderSite {
  /** Stable key used as the stored config key. */
  id: string;
  /** Human label for a provider that has multiple deployment sites. */
  label: string;
  /** Small flag (or globe) shown in front of the site label. */
  flag?: string;
  /** Wire protocol used by this site. */
  protocol: string;
  baseUrl: string;
  model: string;
}

export interface ModelProvider {
  id: string;
  name: string;
  logo: string;
  sites: ModelProviderSite[];
}

/** Sorted A–Z by provider id (the picker shows them in this order). */
export const MODEL_PROVIDERS: ModelProvider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    logo: '/brand/providers/anthropic.png',
    sites: [
      {
        id: 'anthropic',
        protocol: 'anthropic-messages',
        label: '默认',
        baseUrl: 'https://api.anthropic.com/v1',
        model: 'claude-sonnet-4-20250514',
      },
    ],
  },
  {
    id: 'dashscope',
    name: 'DashScope 通义千问',
    logo: '/brand/providers/dashscope.png',
    sites: [
      {
        id: 'dashscope',
        protocol: 'openai-chat',
        flag: '/brand/flags/cn.svg',
        label: '中国',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: 'qwen3.7-plus',
      },
      {
        id: 'dashscope-intl',
        protocol: 'openai-chat',
        flag: '/brand/flags/sg.svg',
        label: '新加坡',
        baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        model: 'qwen3-max',
      },
      {
        id: 'dashscope-us',
        protocol: 'openai-chat',
        flag: '/brand/flags/us.svg',
        label: '美国',
        baseUrl: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
        model: 'qwen3-max',
      },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    logo: '/brand/providers/deepseek.png',
    sites: [
      {
        id: 'deepseek',
        protocol: 'openai-chat',
        label: '默认',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-v4-flash',
      },
    ],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    logo: '/brand/providers/gemini.png',
    sites: [
      {
        id: 'gemini',
        protocol: 'openai-chat',
        label: '默认',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-3.1-pro-preview',
      },
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    logo: '/brand/providers/groq.png',
    sites: [
      {
        id: 'groq',
        protocol: 'openai-chat',
        label: '默认',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
      },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi 月之暗面',
    logo: '/brand/providers/moonshot.webp',
    sites: [
      {
        id: 'kimi-cn',
        protocol: 'openai-chat',
        flag: '/brand/flags/cn.svg',
        label: '中国',
        baseUrl: 'https://api.moonshot.cn/v1',
        model: 'kimi-k3',
      },
      {
        id: 'kimi-intl',
        protocol: 'openai-chat',
        flag: '/brand/flags/globe.svg',
        label: '国际',
        baseUrl: 'https://api.moonshot.ai/v1',
        model: 'kimi-k3',
      },
    ],
  },
  {
    id: 'minimax',
    name: 'MiniMax 稀宇',
    logo: '/brand/providers/minimax.png',
    sites: [
      {
        id: 'minimax-cn',
        protocol: 'openai-chat',
        flag: '/brand/flags/cn.svg',
        label: '中国',
        baseUrl: 'https://api.minimaxi.com/v1',
        model: 'MiniMax-M2.5',
      },
      {
        id: 'minimax-intl',
        protocol: 'openai-chat',
        flag: '/brand/flags/globe.svg',
        label: '国际',
        baseUrl: 'https://api.minimax.io/v1',
        model: 'MiniMax-M2.5',
      },
    ],
  },
  {
    id: 'modelscope',
    name: 'ModelScope 魔搭',
    logo: '/brand/providers/modelscope.png',
    sites: [
      {
        id: 'modelscope',
        protocol: 'openai-chat',
        label: '默认',
        baseUrl: 'https://api-inference.modelscope.cn/v1',
        model: 'Qwen/Qwen3.5-122B-A10B',
      },
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    logo: '/brand/providers/ollama.png',
    sites: [
      {
        id: 'ollama',
        protocol: 'openai-chat',
        label: '本地',
        baseUrl: 'http://localhost:11434/v1',
        model: 'llama3',
      },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    logo: '/brand/providers/openai.png',
    sites: [
      {
        id: 'openai',
        protocol: 'openai-chat',
        label: '默认',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-5.2',
      },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    logo: '/brand/providers/openrouter.png',
    sites: [
      {
        id: 'openrouter',
        protocol: 'openai-chat',
        label: '默认',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'anthropic/claude-sonnet-4',
      },
    ],
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow 硅基流动',
    logo: '/brand/providers/silicon.png',
    sites: [
      {
        id: 'siliconflow-cn',
        protocol: 'openai-chat',
        flag: '/brand/flags/cn.svg',
        label: '中国',
        baseUrl: 'https://api.siliconflow.cn/v1',
        model: 'deepseek-ai/DeepSeek-V3.2',
      },
      {
        id: 'siliconflow-intl',
        protocol: 'openai-chat',
        flag: '/brand/flags/globe.svg',
        label: '国际',
        baseUrl: 'https://api.siliconflow.com/v1',
        model: 'deepseek-ai/DeepSeek-V3.2',
      },
    ],
  },
  {
    id: 'volcengine',
    name: 'Volcano Engine 火山引擎',
    logo: '/brand/providers/volces.svg',
    sites: [
      {
        id: 'volcengine-cn',
        protocol: 'openai-chat',
        flag: '/brand/flags/cn.svg',
        label: '华北',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        model: 'doubao-seed-2-0-code-preview-260215',
      },
    ],
  },
  {
    id: 'zhipu',
    name: 'Zhipu 智谱',
    logo: '/brand/providers/zhipu.png',
    sites: [
      {
        id: 'zhipu-cn',
        protocol: 'openai-chat',
        flag: '/brand/flags/cn.svg',
        label: '国内',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        model: 'glm-4.7-flash',
      },
      {
        id: 'zhipu-intl',
        protocol: 'openai-chat',
        flag: '/brand/flags/globe.svg',
        label: '国际',
        baseUrl: 'https://api.z.ai/api/paas/v4',
        model: 'glm-4.7-flash',
      },
    ],
  },
];

export const CUSTOM_PROVIDER = {
  id: 'custom',
  name: '自定义',
  logo: '/brand/providers/custom-provider.svg',
} as const;

export interface ResolvedProviderSite {
  provider: ModelProvider;
  site: ModelProviderSite;
}

export function findProviderSite(siteId: string): ResolvedProviderSite | null {
  for (const provider of MODEL_PROVIDERS) {
    const site = provider.sites.find((item) => item.id === siteId);
    if (site) return { provider, site };
  }
  return null;
}

export function providerLogo(key: string, custom: boolean): string {
  if (custom) return CUSTOM_PROVIDER.logo;
  return findProviderSite(key)?.provider.logo ?? CUSTOM_PROVIDER.logo;
}
