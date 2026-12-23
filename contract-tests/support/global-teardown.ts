export default async function teardown(): Promise<void> {
  globalThis.__stack?.stop();
}
