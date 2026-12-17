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
      sidebarStorageKey: ' stock-sidebar ',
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
      sidebarStorageKey: 'stock-sidebar',
    });
  });

  it('normalizes optional login copy and safe links while rejecting unsafe URLs', () => {
    const config = resolveRuntimeConfig({
      loginTitle: ' 欢迎回来，\n继续工作。 ',
      loginSubtitle: ' 使用公司账号登录 ',
      loginAnnouncement: ' 系统将于周日凌晨维护 ',
      docsUrl: ' https://docs.example.test/guide?tab=1#top ',
      statusUrl: ' /status/health ',
      contactAdminUrl: ' mailto:admin@example.test ',
      systemStatusText: ' 所有系统运行正常 ',
      privacyUrl: ' http://example.test/privacy ',
      termsUrl: ' /legal/terms ',
    });

    expect(config.loginTitle).toBe('欢迎回来，\n继续工作。');
    expect(config.loginSubtitle).toBe('使用公司账号登录');
    expect(config.loginAnnouncement).toBe('系统将于周日凌晨维护');
    expect(config.docsUrl).toBe('https://docs.example.test/guide?tab=1#top');
    expect(config.statusUrl).toBe('/status/health');
    expect(config.contactAdminUrl).toBe('mailto:admin@example.test');
    expect(config.systemStatusText).toBe('所有系统运行正常');
    expect(config.privacyUrl).toBe('http://example.test/privacy');
    expect(config.termsUrl).toBe('/legal/terms');

    const unsafe = resolveRuntimeConfig({
      loginTitle: ' ',
      loginSubtitle: ' ',
      docsUrl: 'javascript:alert(1)',
      statusUrl: '//evil.example.test',
      contactAdminUrl: 'data:text/html,hi',
      privacyUrl: 'mailto:not-allowed-here@example.test',
      termsUrl: 'https://',
    });
    expect(unsafe.loginTitle).toBeUndefined();
    expect(unsafe.loginSubtitle).toBeUndefined();
    expect(unsafe.docsUrl).toBeUndefined();
    expect(unsafe.statusUrl).toBeUndefined();
    expect(unsafe.contactAdminUrl).toBeUndefined();
    expect(unsafe.privacyUrl).toBeUndefined();
    expect(unsafe.termsUrl).toBeUndefined();

    for (const bypass of [
      '/\\example.invalid',
      '/\t/example.invalid',
      '/\n/example.invalid',
      '/\r/example.invalid',
      '/ok\u0000path',
      'https://',
      'http://',
      'mailto:',
    ]) {
      const checked = resolveRuntimeConfig({
        docsUrl: bypass,
        contactAdminUrl: bypass,
      });
      expect(checked.docsUrl, `docsUrl should reject ${JSON.stringify(bypass)}`).toBeUndefined();
      expect(
        checked.contactAdminUrl,
        `contactAdminUrl should reject ${JSON.stringify(bypass)}`,
      ).toBeUndefined();
    }
  });

  it('derives theme and sidebar storage keys from the product slug', () => {
    const config = resolveRuntimeConfig({
      appSlug: 'company-oa',
      themeStorageKey: ' ',
      sidebarStorageKey: ' ',
    });

    expect(config.themeStorageKey).toBe('company-oa-theme');
    expect(config.sidebarStorageKey).toBe('company-oa-sidebar-collapsed');
  });

  it('uses a custom product name as the short name when none is provided', () => {
    const config = resolveRuntimeConfig({ appName: '公司办公系统' });

    expect(config.appShortName).toBe('公司办公系统');
  });
});
