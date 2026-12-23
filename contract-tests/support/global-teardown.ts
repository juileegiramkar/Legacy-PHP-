import { stopStack } from './stack';

export default async function teardown(): Promise<void> {
  stopStack();
}
