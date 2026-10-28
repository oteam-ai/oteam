import { Injectable } from '@nestjs/common';
import { I18nService } from '../../i18n/i18n.service';
import type { AgentAdapter } from './agent-adapter';
import { CliAdapter } from './cli.adapter';
import { PiAdapter } from './pi/pi.adapter';
import { PiSdkClient } from './pi/pi-sdk.client';

@Injectable()
export class AgentAdapterRegistry {
  private readonly adapters = new Map<string, AgentAdapter>();
  private readonly i18n: I18nService;

  constructor(i18n: I18nService) {
    this.i18n = i18n;
    this.register(new CliAdapter(i18n.t));
    this.register(new PiAdapter(new PiSdkClient(), i18n.t));
  }

  register(adapter: AgentAdapter): void {
    this.adapters.set(adapter.kind, adapter);
  }

  get(kind: string): AgentAdapter {
    const adapter = this.adapters.get(kind);
    if (!adapter) {
      throw new Error(this.i18n.t('adapter.unknown', { kind }));
    }
    return adapter;
  }

  listKinds(): string[] {
    return [...this.adapters.keys()];
  }
}
