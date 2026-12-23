const project = (name, dir) => ({
  displayName: name,
  rootDir: `${__dirname}/${dir}`,
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: `${__dirname}/${dir}/tsconfig.json` }] },
});

module.exports = {
  projects: [
    project('gateway', 'gateway'),
    project('service', 'checkout-service'),
    {
      ...project('contract', 'contract-tests'),
      globalSetup: '<rootDir>/support/global-setup.ts',
      globalTeardown: '<rootDir>/support/global-teardown.ts',
    },
  ],
};
