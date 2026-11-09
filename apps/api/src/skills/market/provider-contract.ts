import type {
  MarketCategory,
  MarketSkillDetail,
  MarketSkillSummary,
} from '@oteam/shared';
import type { Locale } from '../../i18n/messages';

/** Optional server-side filters forwarded to a market provider. */
export interface MarketListOptions {
  /** First-level category key (SkillHub only). */
  category?: string;
  /** Upstream sort key (`updated_at` | `downloads` | `stars` | `installs` | `score`). */
  sortBy?: string;
  /** 1-based page number. */
  page?: number;
}

export interface MarketListResult {
  items: MarketSkillSummary[];
  /** Total matching entries when the source reports it (otherwise items.length). */
  total: number;
}

/** Contract every remote skill market provider implements. */
export interface MarketProvider {
  list(
    q: string,
    limit: number,
    locale: Locale,
    options?: MarketListOptions,
  ): Promise<MarketListResult>;
  detail(ref: string, locale: Locale): Promise<MarketSkillDetail>;
  /** First-level categories, when the source exposes them. */
  categories?(locale: Locale): Promise<MarketCategory[]>;
}
