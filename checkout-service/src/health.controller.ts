import { Controller, Get } from '@nestjs/common';
import { Database } from './database/database.service';

@Controller('healthz')
export class HealthController {
  constructor(private readonly db: Database) {}

  @Get()
  async check() {
    await this.db.query('SELECT 1');
    return { status: 'ok' };
  }
}
