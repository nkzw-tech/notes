import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { describe, expect, test, vi } from 'vite-plus/test';

const require = createRequire(import.meta.url);

describe('macOS release signing', () => {
  test.each([
    { identity: undefined, name: 'local development', notarize: false, signed: false },
    {
      identity: undefined,
      name: 'notarization with automatic identity',
      notarize: true,
      signed: true,
    },
    {
      identity: 'Developer ID Application: Example Company (EXAMPLE123)',
      name: 'notarization with explicit identity',
      notarize: true,
      signed: true,
    },
    {
      identity: 'Developer ID Application: Example Company (EXAMPLE123)',
      name: 'signing only',
      notarize: false,
      signed: true,
    },
  ])('$name', ({ identity, notarize, signed }) => {
    const configPath = require.resolve('./forge.config.cjs');
    vi.stubEnv('APPLE_ID', notarize ? 'developer@example.com' : undefined);
    vi.stubEnv('APPLE_PASSWORD', notarize ? 'fictional-test-password' : undefined);
    vi.stubEnv('APPLE_TEAM_ID', notarize ? 'EXAMPLE123' : undefined);
    vi.stubEnv('APPLE_SIGNING_IDENTITY', identity);
    delete require.cache[configPath];

    try {
      const { packagerConfig } = require(configPath);
      expect(Boolean(packagerConfig.osxNotarize)).toBe(notarize);
      expect(Boolean(packagerConfig.osxSign)).toBe(signed);
      if (signed) {
        expect(packagerConfig.osxSign.identity).toBe(identity);
        expect(packagerConfig.osxSign.continueOnError).toBe(false);
        expect(packagerConfig.osxSign.hardenedRuntime).toBe(true);
      }
    } finally {
      vi.unstubAllEnvs();
      delete require.cache[configPath];
    }
  });
});

describe('packaged app boundaries', () => {
  test.each(['deb', 'rpm'])('Linux %s launcher targets the packaged executable', (format) => {
    const forge = require('./forge.config.cjs') as {
      makers: Array<{
        config?: { options?: { bin?: string; productName?: string } };
        name: string;
      }>;
      packagerConfig: { executableName: string; name: string };
    };
    const maker = forge.makers.find(({ name }) => name === `@electron-forge/maker-${format}`);

    // Installer defaults use package.json's "notes-app", while Forge emits "Idee".
    expect(maker?.config?.options?.bin).toBe(forge.packagerConfig.executableName);
    expect(maker?.config?.options?.productName).toBe(forge.packagerConfig.name);
  });

  test('keeps workspace data out and runtime loaders in', () => {
    const forge = require('./forge.config.cjs') as {
      packagerConfig: { ignore: Array<RegExp> };
    };
    const ignored = (path: string) =>
      forge.packagerConfig.ignore.some((pattern) => pattern.test(path));

    expect(ignored('/config/people.json')).toBe(true);
    expect(ignored('/people/01-person.md')).toBe(true);
    expect(ignored('/meetings/example.md')).toBe(true);
    expect(ignored('/interviews/example.md')).toBe(true);
    expect(ignored('/reports/example.md')).toBe(true);
    expect(ignored('/.env.local')).toBe(true);
    expect(ignored('/.vite-hooks/pre-commit')).toBe(true);
    expect(ignored('/.gitattributes')).toBe(true);
    expect(ignored('/.github/workflows/build-app.yml')).toBe(true);
    expect(ignored('/packaging.test.ts')).toBe(true);
    expect(ignored('/scripts/idee')).toBe(false);
    expect(ignored('/scripts/build-native.cjs')).toBe(true);
    expect(ignored('/coverage/index.html')).toBe(true);
    expect(ignored('/electron/workspace-metadata.cjs')).toBe(false);
    expect(ignored('/electron/document-creation.cjs')).toBe(false);
    expect(ignored('/electron/document-service.cjs')).toBe(false);
    expect(ignored('/electron/native/liquid-glass.node')).toBe(false);
    expect(ignored('/native/liquid-glass.mm')).toBe(true);
    expect(ignored('/workspace-starter/AGENTS.md')).toBe(false);
    expect(ignored('/workspace-starter/config/workspace.json')).toBe(false);
  });

  test('ships only main-process packages as production dependencies', async () => {
    const packageJson = JSON.parse(
      await readFile(new URL('./package.json', import.meta.url), 'utf8'),
    ) as { dependencies: Record<string, string> };
    expect(Object.keys(packageJson.dependencies).sort()).toEqual([
      '@babel/parser',
      'electron-squirrel-startup',
      'ignore',
      'oxfmt',
    ]);
  });
});
