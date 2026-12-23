const project = (name, dir) => ({
  displayName: name,
  rootDir: `${__dirname}/${dir}`,
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: `${__dirname}/${dir}/tsconfig.json` }] },
});

module.exports = {
  projects: [project('gateway', 'gateway')],
};
