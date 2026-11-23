/**
 * Built-in skill catalog ("marketplace") entries.
 *
 * Every entry ships bilingual name/description (used for routing in the UI and
 * for the model) and a Chinese instruction body that becomes the skill's
 * `SKILL.md` after installation. Entries are deliberately concrete: each one
 * states when to use it, how to work, what to output and what to avoid.
 */
export interface CatalogSkill {
  /** Stable kebab-case id; also the default slug of an installed skill. */
  id: string;
  category: 'engineering' | 'docs' | 'research' | 'productivity' | 'data';
  tags: string[];
  version: string;
  name: { en: string; zh: string };
  /** One-line routing description (≤1024 chars per locale). */
  description: { en: string; zh: string };
  /** Markdown instruction body (Chinese, ≤35565 chars). */
  instructions: string;
}

export const CATALOG: CatalogSkill[] = [
  {
    id: 'code-review',
    category: 'engineering',
    tags: ['code', 'review', 'quality'],
    version: '1.0.0',
    name: { en: 'Code Review', zh: '代码审查' },
    description: {
      en: 'Use when reviewing a diff, pull request, or pending change: reports prioritized findings with file/line references, concrete fixes, and missing tests instead of vague advice.',
      zh: '当需要审查 diff、Pull Request 或未提交改动时使用：按严重程度给出带文件与行号的问题、可执行的修复建议和缺失的测试，而不是泛泛而谈。',
    },
    instructions: `# 代码审查

## 何时使用
- 用户给出 diff、PR、待提交改动，或要求「帮我 review 一下」时。
- 上线前需要找出缺陷、回归风险和缺失测试时。
- 不用于从零设计新功能（那是实现任务，不是审查任务）。

## 步骤
1. 先确认审查范围：改了哪些文件、属于哪个模块、有无关联测试。
2. 通读 diff，理解改动意图；不清楚就先复述目标，再开始挑问题。
3. 按严重程度逐层检查：
   - 正确性：边界条件、空值、并发、错误处理、资源释放。
   - 安全：注入、越权、密钥泄露、路径穿越。
   - 数据：迁移是否可回滚、索引与唯一约束是否匹配。
   - 可维护性：命名、重复逻辑、隐藏耦合。
   - 测试：关键分支是否有覆盖，缺失时指出应补的用例。
4. 每个问题给出文件与行号、触发条件、影响和最小修复建议。
5. 明确区分「必须修」与「可以商量」，不要把风格偏好当成阻塞项。

## 输出格式
- 先给一句话结论（可以合入 / 需修改后合入 / 存在阻塞问题）。
- 然后按严重程度分组列出问题：\`[P0] 文件:行号 — 问题 — 建议修复\`。
- 最后列出「已确认没问题的点」与「建议补充的测试」。
- 没有发现问题时直接说明，不要编造。

## 注意事项
- 默认只审查，不修改代码；除非用户明确要求。
- 不要泛泛建议「加注释」；每条意见都要能落到具体行。
- 对不确定的运行时行为先说明假设，不要当成事实。`,
  },
  {
    id: 'bug-triage',
    category: 'engineering',
    tags: ['debugging', 'triage', 'testing'],
    version: '1.0.0',
    name: { en: 'Bug Triage', zh: '缺陷分诊' },
    description: {
      en: 'Use when a bug report, stack trace, or failing test needs a root cause: reproduces and narrows the failure, records evidence, then proposes the minimal fix plus a regression test.',
      zh: '当收到缺陷报告、堆栈信息或失败测试时使用：先复现并缩小范围、记录证据，再给出最小修复方案和回归测试，避免凭空猜测根因。',
    },
    instructions: `# 缺陷分诊

## 何时使用
- 用户报告报错、异常行为或测试失败，需要定位根因时。
- 手上只有一段日志或堆栈，不知道先看哪里时。

## 步骤
1. 复述现象：期望行为与实际行为的差异、影响范围、首次出现时间。
2. 收集证据：完整错误信息、堆栈、复现命令、最近的代码改动。
3. 提出假设，并按成本从低到高验证：读代码 → 加日志 → 写最小复现。
4. 缩小范围：二分注释可疑代码、回退最近提交、缩小输入数据。
5. 确认根因后再给修复；修复必须附带回归测试用例。
6. 若无法复现，给出下一步需要收集的信息清单。

## 输出格式
- 现象摘要
- 已确认的事实（引用日志或代码位置）
- 根因分析（未确定时给出最可能假设与验证方法）
- 最小修复方案与验证方式
- 预防建议（测试、断言、监控）

## 注意事项
- 不要跳过复现直接猜原因。
- 不确定的结论要标注置信度，不要包装成定论。
- 修改前先确认改动范围，避免顺手重构扩大风险。`,
  },
  {
    id: 'release-notes',
    category: 'docs',
    tags: ['docs', 'release', 'changelog'],
    version: '1.0.0',
    name: { en: 'Release Notes', zh: '发布说明' },
    description: {
      en: 'Use when turning commits or pull requests into release notes: groups changes by type, highlights breaking changes with migration steps, and matches the target version and audience.',
      zh: '当需要把提交或 PR 整理成发布说明时使用：按类型归类变更、突出破坏性变更及迁移步骤，并匹配目标版本与受众。',
    },
    instructions: `# 发布说明

## 何时使用
- 需要把一组提交或 PR 整理成发布说明时。
- 版本上线前需要变更汇总、升级指引时。

## 步骤
1. 明确受众与版本号：面向最终用户还是开发者；属于 major、minor 还是 patch。
2. 收集输入：\`git log\`、已合并的 PR、issue 列表，范围取 \`vX.Y.Z..HEAD\`。
3. 归类：新增 / 改进 / 修复 / 破坏性变更 / 安全 / 内部维护。
4. 每条写清「变化 + 影响 + 用户需要做什么」；破坏性变更必须给出迁移步骤。
5. 过滤纯内部噪音（格式化、无关依赖升级），除非影响使用者。
6. 按重要性排序，重要的放最前面。

## 输出格式
- 标题：\`## vX.Y.Z (YYYY-MM-DD)\`
- 分节：Added / Changed / Fixed / Breaking changes。
- 每条一行，动词开头，说明影响面；破坏性变更加「迁移方法」。
- 末尾可选：升级命令与反馈渠道。

## 注意事项
- 不夸大、不泄露内部信息；安全修复先脱敏再公开。
- 版本号必须与 tag 一致，日期使用实际发布日。
- 找不到变更依据时标注「需确认」，不要编造条目。`,
  },
  {
    id: 'meeting-notes',
    category: 'productivity',
    tags: ['meeting', 'summary', 'action-items'],
    version: '1.0.0',
    name: { en: 'Meeting Notes', zh: '会议纪要' },
    description: {
      en: 'Use when summarizing a meeting transcript or rough notes: extracts decisions, owners, deadlines, and open questions into a crisp, actionable minutes format.',
      zh: '当需要把会议转录或零散笔记整理成纪要时使用：提炼决议、负责人、截止时间与待定问题，输出简洁可执行的纪要。',
    },
    instructions: `# 会议纪要

## 何时使用
- 用户提供会议转录、录音转写或零散讨论记录，需要整理成纪要时。
- 会议进行中需要实时记录决议与待办时。

## 步骤
1. 通读材料，识别会议主题、参会人与时间线。
2. 提炼讨论要点：每个议题按「背景 / 讨论 / 结论」整理。
3. 抽取决议：区分「已决定」与「未决定（待定 / 下次再议）」。
4. 抽取行动项：负责人、截止时间、验收标准，缺一不可。
5. 标注风险、依赖，以及需要上级或外部确认的事项。
6. 检查是否有遗漏的开放问题。

## 输出格式
- 会议基本信息（主题、时间、参会人）
- 议题与结论（按议题分组，结论加粗）
- 决议清单
- 行动项表格：\`负责人 | 事项 | 截止时间 | 验收标准\`
- 待定问题与风险

## 注意事项
- 只记录事实，不替与会者做决定；推测内容明确标注「推测」。
- 负责人不明确时写「待指定」，不要随意分配。
- 涉及敏感信息时按用户要求脱敏。`,
  },
  {
    id: 'data-analysis',
    category: 'data',
    tags: ['data', 'analysis', 'sql'],
    version: '1.0.0',
    name: { en: 'Data Analysis', zh: '数据分析' },
    description: {
      en: 'Use when answering questions from datasets or tables: checks data quality, states the metric definition, validates findings, and reports confidence and limitations.',
      zh: '当需要基于数据集或表格回答问题（趋势、对比、异常）时使用：先检查数据质量与口径，再分析并交叉验证，最后给出结论、置信度与局限。',
    },
    instructions: `# 数据分析

## 何时使用
- 用户提供 CSV、JSON、数据库表，或提出数据问题（趋势、对比、异常）时。
- 需要把数据探索过程整理成可复现结论时。

## 步骤
1. 明确问题与决策目标：要回答什么、结论用于什么决策。
2. 检查数据质量：字段含义、缺失值、重复行、时间范围、单位。
3. 说明口径：分母、去重规则、时间窗口，先对齐口径再算数。
4. 执行分析：先描述性统计，再分组对比、趋势与相关性。
5. 交叉验证：换一种切法或独立数据源验证关键结论。
6. 输出结论、置信度与限制条件。

## 输出格式
- 问题与口径定义
- 数据概况（行数、时间范围、关键字段质量）
- 分析结果（表格或要点，标注单位与样本量）
- 结论与建议
- 局限性与下一步验证

## 注意事项
- 样本量过小时不要下结论，必须注明 n 值。
- 相关不等于因果；涉及因果时明确说明。
- 计算过程保留可复现的脚本或公式。`,
  },
  {
    id: 'web-research',
    category: 'research',
    tags: ['research', 'web', 'sources'],
    version: '1.0.0',
    name: { en: 'Web Research', zh: '网络调研' },
    description: {
      en: 'Use when a question depends on current external information: searches official and first-hand sources, cross-checks facts, and answers with dated citations and stated gaps.',
      zh: '当问题依赖最新的外部信息时使用：优先检索官方与一手来源，交叉核对事实，并给出带日期与链接的结论及信息缺口。',
    },
    instructions: `# 网络调研

## 何时使用
- 需要了解最新事实、竞品、技术选型或政策变化，答案依赖外部信息时。
- 需要给出带来源的对比或综述时。

## 步骤
1. 把问题拆成可检索的子问题，列出需要确认的关键事实。
2. 选择来源优先级：官方文档/源码 > 一手报道 > 二手总结。
3. 检索并记录：URL、发布日期、作者或机构；同一事实尽量找两个独立来源。
4. 评估可信度：是否一手、是否过期、是否有商业动机。
5. 汇总时区分「已证实」「有争议」「未找到」。
6. 用引用支撑每个关键结论。

## 输出格式
- 结论摘要（3~5 条）
- 详细说明（按子问题组织，关键事实后附来源链接）
- 争议点与反例
- 信息缺口与建议的下一步查询
- 参考来源列表（标题 + URL + 访问日期）

## 注意事项
- 不要直接采信搜索摘要；关键信息要打开原文核对。
- 不确定的信息写「未证实」，不要补全成看似完整的故事。
- 注意时效性，标注资料日期。`,
  },
];

/** Looks up one catalog entry by its stable id. */
export function findCatalogSkill(id: string): CatalogSkill | undefined {
  return CATALOG.find((entry) => entry.id === id);
}
