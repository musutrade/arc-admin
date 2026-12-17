import { DEFAULT_APP_CONFIG, resolveRuntimeConfig } from './runtime-config';

describe('runtime product config', () => {
  it('uses stable defaults when no deployment config is provided', () => {
    const config = resolveRuntimeConfig(undefined);

    expect(config).toEqual(DEFAULT_APP_CONFIG);
    expect(config.appShortName).toBe('Arc');
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('normalizes deployment values and removes a trailing API slash', () => {
    const config = resolveRuntimeConfig({
      appName: ' 股票分析系统 ',
      appShortName: ' 投研平台 ',
      appSlug: ' stock-analysis ',
      apiBaseUrl: ' https://api.example.test/v1/ ',
      themeStorageKey: ' stock-theme ',
    });

    expect(config).toEqual({
      appName: '股票分析系统',
      appShortName: '投研平台',
      appSlug: 'stock-analysis',
      loginTitle: undefined,
      loginSubtitle: undefined,
      loginAnnouncement: undefined,
      docsUrl: undefined,
      statusUrl: undefined,
      contactAdminUrl: undefined,
      systemStatusText: undefined,
      privacyUrl: undefined,
      termsUrl: undefined,
      apiBaseUrl: 'https://api.example.test/v1',
      themeStorageKey: 'stock-theme',
    });
  });

  it('normalizes optional login copy and safe links while rejecting unsafe URLs', () => {
    const config = resolveRuntimeConfig({
      loginTitle: ' 欢迎回来，\n继续工作。 ',
      loginSubtitle: ' 使用公司账号登录 ',
      loginAnnouncement: ' 系统将于周日凌晨维护 ',
      docsUrl: ' https://docs.example.test ',
      statusUrl: ' /status ',
      contactAdminUrl: ' mailto:admin@example.test ',
      systemStatusText: ' 所有系统运行正常 ',
      privacyUrl: ' https://example.test/privacy ',
      termsUrl: ' https://example.test/terms ',
    });

    expect(config.loginTitle).toBe('欢迎回来，\n继续工作。');
    expect(config.loginSubtitle).toBe('使用公司账号登录');
    expect(config.loginAnnouncement).toBe('系统将于周日凌晨维护');
    expect(config.docsUrl).toBe('https://docs.example.test');
    expect(config.statusUrl).toBe('/status');
    expect(config.contactAdminUrl).toBe('mailto:admin@example.test');
    expect(config.systemStatusText).toBe('所有系统运行正常');
    expect(config.privacyUrl).toBe('https://example.test/privacy');
    expect(config.termsUrl).toBe('https://example.test/terms');

    const unsafe = resolveRuntimeConfig({
      loginTitle: ' ',
      loginSubtitle: ' ',
      docsUrl: 'javascript:alert(1)',
      statusUrl: '//evil.example.test',
      contactAdminUrl: 'data:text/html,hi',
      privacyUrl: 'mailto:not-allowed-here@example.test',
    });
    expect(unsafe.loginTitle).toBeUndefined();
    expect(unsafe.loginSubtitle).toBeUndefined();
    expect(unsafe.docsUrl).toBeUndefined();
    expect(unsafe.statusUrl).toBeUndefined();
    expect(unsafe.contactAdminUrl).toBeUndefined();
    expect(unsafe.privacyUrl).toBeUndefined();
  });

  it('derives a theme key from the product slug', () => {
    const config = resolveRuntimeConfig({ appSlug: 'company-oa', themeStorageKey: ' ' });

    expect(config.themeStorageKey).toBe('company-oa-theme');
  });

  it('uses a custom product name as the short name when none is provided', () => {
    const config = resolveRuntimeConfig({ appName: '公司办公系统' });

    expect(config.appShortName).toBe('公司办公系统');
  });
});
