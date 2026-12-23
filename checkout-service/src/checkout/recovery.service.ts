import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { CONFIG, type Config } from '../config';
import { CheckoutService } from './checkout.service';

/** Runs checkout recovery in the background. Safe on several instances at once. */
@Injectable()
export class RecoveryService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly checkout: CheckoutService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.run(), this.config.recoveryIntervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.checkout.recover();
    } catch (error) {
      console.error('checkout recovery failed:', (error as Error).message);
    } finally {
      this.running = false;
    }
  }
}
