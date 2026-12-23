import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ErrorFilter } from './common/errors';
import { CONFIG, type Config } from './config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'], rawBody: true });
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  const { port } = app.get<Config>(CONFIG);
  await app.listen(port);
  console.log(`checkout service listening on ${port}`);
}

void bootstrap();
