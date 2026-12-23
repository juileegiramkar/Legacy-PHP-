import { startStack, stopStack } from './stack';

export default async function setup(): Promise<void> {
  try {
    await startStack();
  } catch (error) {
    stopStack();
    throw error;
  }
}
