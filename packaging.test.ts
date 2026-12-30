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
    expect(ignored('/editor/FileStrip.tsx')).toBe(true);
    expect(ignored('/editor/capture.cjs')).toBe(false);
    expect(ignored('/electron/document-creation.cjs')).toBe(false);
    expect(ignored('/electron/document-service.cjs')).toBe(false);
    expect(ignored('/electron/native/liquid-glass.node')).toBe(false);
    expect(ignored('/native/liquid-glass.mm')).toBe(true);
    expect(ignored('/workspace-starter/people/_template.md')).toBe(false);
    expect(ignored('/workspace-starter/interviews/_behavioral.md')).toBe(false);
  });

  test('ships only main-process packages as production dependencies', async () => {
    const packageJson = JSON.parse(
      await readFile(new URL('./package.json', import.meta.url), 'utf8'),
    ) as { dependencies: Record<string, string> };
    expect(Object.keys(packageJson.dependencies).sort()).toEqual([
      '@babel/parser',
      '@lezer/markdown',
      'electron-squirrel-startup',
      'ignore',
      'oxfmt',
    ]);
  });
});

const version = (versionString: string, appVersionState: string, platform = 'IOS') => ({
  attributes: { appVersionState, platform, versionString },
  id: versionString,
});

describe('App Store release policy', () => {
  const { plan, versionOf } = require('./scripts/release-ios.cjs');
  const live = version('1.0', 'READY_FOR_DISTRIBUTION');

  test('maps desktop tags to numeric App Store versions and rejects mismatched tags', () => {
    expect(versionOf('1.0.0-beta.2', 'idee-v1.0.0-beta.2')).toBe('1.0');
    expect(versionOf('1.0.0')).toBe('1.0');
    expect(versionOf('1.0.1-beta.1')).toBe('1.0.1');
    expect(versionOf('1.3.0', 'idee-v1.3.0-ios')).toBe('1.3');
    expect(() => versionOf('1.3.0', 'idee-v1.2.0-ios')).toThrow();
    expect(versionOf('1.10.0')).toBe('1.10');
    expect(() => versionOf('1.0.1', 'idee-v1.0.0')).toThrow();
    expect(() => versionOf('1.0.0-rc.1')).toThrow();
  });

  test('never sends the first submission, including a retry or a live Mac version', () => {
    expect(plan([], '1.0', 'release').submit).toBe(false);
    const draft = version('1.0', 'PREPARE_FOR_SUBMISSION');
    expect(plan([draft, version('1.0', 'READY_FOR_SALE', 'MAC_OS')], '1.0', 'release')).toEqual({
      existing: '1.0',
      first: true,
      submit: false,
    });
    expect(plan([version('1.1', 'REJECTED')], '1.1', 'release').submit).toBe(false);
  });

  test('only submits tagged updates after an iOS version is live', () => {
    expect(plan([live], '1.1', 'prepare').submit).toBe(false);
    expect(plan([live], '1.1', 'release').submit).toBe(true);
    const legacy = {
      attributes: { appStoreState: 'READY_FOR_SALE', platform: 'IOS', versionString: '1.0' },
    };
    expect(plan([legacy], '1.1', 'release').submit).toBe(true);
    expect(plan([live, version('1.1', 'DEVELOPER_REJECTED')], '1.1', 'release').existing).toBe(
      '1.1',
    );
  });

  test.each(['WAITING_FOR_REVIEW', 'IN_REVIEW', 'READY_FOR_DISTRIBUTION', 'UNKNOWN'])(
    'does not overwrite a version in state %s',
    (state) => {
      expect(() => plan([version('1.0', state)], '1.0', 'release')).toThrow(/already/);
    },
  );
});

describe('App Store launch price', () => {
  const { preparePricing } = require('./scripts/release-ios.cjs');
  const japan = {
    appId: '123',
    baseTerritory: 'JPN',
    currency: 'JPY',
    customerPrice: '300.00',
    isFree: false,
  };
  const us = { territories: [{ currency: 'USD', customerPrice: '1.99', territory: 'USA' }] };

  test('sets ¥300 only when Apple confirms that the app has no price schedule', () => {
    const request = vi
      .fn()
      .mockImplementationOnce(() => {
        throw Object.assign(new Error('Unconfigured'), {
          status: 1,
          stdout: '{"appId":"123","configured":false}',
        });
      })
      .mockReturnValueOnce({})
      .mockReturnValueOnce(japan)
      .mockReturnValueOnce(us);
    preparePricing('123', request);
    expect(request).toHaveBeenCalledWith(
      'pricing',
      'schedule',
      'create',
      '--app',
      '123',
      '--base-territory',
      'JPN',
      '--price',
      '300',
    );
    expect(request).toHaveBeenLastCalledWith(
      'pricing',
      'current',
      '--app',
      '123',
      '--territory',
      'USA',
    );
  });
  test('keeps existing prices and manual territory overrides on retry', () => {
    const request = vi.fn().mockReturnValueOnce(japan).mockReturnValueOnce(us);
    preparePricing('123', request);
    expect(request.mock.calls.every((args) => args[1] === 'current')).toBe(true);
  });
  test.each([
    { ...japan, customerPrice: '400' },
    { ...japan, baseTerritory: 'USA' },
    { appId: '123', configured: false, reason: 'no_current_base_price' },
    { appId: '456', configured: false },
  ])('stops on a schedule mismatch without replacing prices', (value) => {
    const request = vi.fn().mockReturnValue(value);
    expect(() => preparePricing('123', request)).toThrow(/pricing/);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('replacing a waiting iOS build', () => {
  const { withdrawWaiting } = require('./scripts/release-ios.cjs');
  const waiting = 'WAITING_FOR_REVIEW';
  const request = (states: Array<string>, number = '13', count = 1, submission = waiting) =>
    vi.fn((_command: string, action: string) => {
      if (action === 'list') {
        return {
          data: [version('1.1.1', states.shift()!)],
          included: [{ attributes: { version: number }, id: 'build', type: 'builds' }],
        };
      }
      if (action === 'submissions-list') {
        return { data: [{ attributes: { state: submission }, id: 'queued' }] };
      }
      if (action === 'items-list') {
        return {
          data: Array.from({ length: count }, () => ({
            relationships: { appStoreVersion: { data: { id: '1.1.1' } } },
          })),
        };
      }
      if (action !== 'submissions-cancel') {
        throw Error('Unexpected operation');
      }
    });
  const ios = ['--app', 'example', '--platform', 'IOS'];
  test('waits for Apple to make the version editable', () => {
    const query = request([waiting, waiting, waiting, 'DEVELOPER_REJECTED']);
    expect(withdrawWaiting(ios, '1.1.1:13', query, vi.fn())).toBe('1.1.1');
    expect(query).toHaveBeenCalledWith(
      'review',
      'submissions-cancel',
      '--id',
      'queued',
      '--confirm',
    );
  });
  test('requires explicit authorization and a matching active submission', () => {
    const states = ['IN_REVIEW', 'IN_REVIEW', 'DEVELOPER_REJECTED'];
    const query = request([...states], '13', 1, 'IN_REVIEW');
    expect(withdrawWaiting(ios, '1.1.1:13', query, vi.fn(), true)).toBe('1.1.1');
    expect(() => withdrawWaiting(ios, '1.1.1:13', request([...states]), vi.fn(), true)).toThrow();
  });
  test('leaves changed builds, mixed submissions and active reviews alone', () => {
    for (const query of [
      request([waiting], '14'),
      request([waiting], '13', 2),
      request(['IN_REVIEW']),
      request([waiting, 'IN_REVIEW']),
    ]) {
      expect(() => withdrawWaiting(ios, '1.1.1:13', query, vi.fn())).toThrow();
      expect(query.mock.calls.some(([, action]) => action === 'submissions-cancel')).toBe(false);
    }
  });
});
