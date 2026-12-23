import type { Stack } from '@checkout/stack';

declare global {
  // Shared between Jest's global setup and teardown.
  var __stack: Stack | undefined;
}
