import { DEFAULT_APP_CONFIG, resolveRuntimeConfig } from './runtime-config';

describe('runtime product config', () => {
  it('uses stable defaults when no deployment config is provided', () => {
    const config = resolveRuntimeConfig(undefined);

    expect(config).toEqual(DEFAULT_APP_CONFIG);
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
      apiBaseUrl: 'https://api.example.test/v1',
      themeStorageKey: 'stock-theme',
    });
  });

  it('normalizes optional login copy while preserving a deliberate line break', () => {
    const config = resolveRuntimeConfig({
      loginTitle: ' 欢迎回来，\n继续工作。 ',
      loginSubtitle: ' 使用公司账号登录 ',
    });

    expect(config.loginTitle).toBe('欢迎回来，\n继续工作。');
    expect(config.loginSubtitle).toBe('使用公司账号登录');
    expect(resolveRuntimeConfig({ loginTitle: ' ' }).loginTitle).toBeUndefined();
    expect(resolveRuntimeConfig({ loginSubtitle: ' ' }).loginSubtitle).toBeUndefined();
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
