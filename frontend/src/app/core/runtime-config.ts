import { inject, InjectionToken } from '@angular/core';

export interface AppRuntimeConfig {
  readonly appName: string;
  readonly appShortName: string;
  readonly appSlug: string;
  /** 登录标语支持换行，末行使用品牌渐变。 */
  readonly loginTitle?: string;
  readonly loginSubtitle?: string;
  readonly loginAnnouncement?: string;
  readonly docsUrl?: string;
  readonly statusUrl?: string;
  readonly contactAdminUrl?: string;
  readonly systemStatusText?: string;
  readonly privacyUrl?: string;
  readonly termsUrl?: string;
  readonly apiBaseUrl: string;
  readonly themeStorageKey: string;
}

declare global {
  interface Window {
    __ARC_ADMIN_CONFIG__?: Partial<AppRuntimeConfig>;
  }
}

export const DEFAULT_APP_CONFIG: AppRuntimeConfig = Object.freeze({
  appName: 'RBAC 管理中心',
  appShortName: 'Arc',
  appSlug: 'arc-admin',
  apiBaseUrl: '/api/v1',
  themeStorageKey: 'arc-admin-theme',
});

function valueOrDefault(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

function optionalText(value: string | undefined): string | undefined {
  return value?.trim() || undefined;
}

function optionalSafeUrl(value: string | undefined, allowMailto = false): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? undefined : trimmed;
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    return trimmed;
  }
  if (allowMailto && lower.startsWith('mailto:')) {
    return trimmed;
  }
  return undefined;
}

export function resolveRuntimeConfig(
  source: Partial<AppRuntimeConfig> | undefined,
): AppRuntimeConfig {
  const config = source ?? {};
  const appSlug = valueOrDefault(config.appSlug, DEFAULT_APP_CONFIG.appSlug);
  const appName = valueOrDefault(config.appName, DEFAULT_APP_CONFIG.appName);
  const apiBaseUrl = valueOrDefault(config.apiBaseUrl, DEFAULT_APP_CONFIG.apiBaseUrl).replace(
    /\/+$/,
    '',
  );

  return Object.freeze({
    appName,
    appShortName: valueOrDefault(
      config.appShortName,
      config.appName?.trim() ? appName : DEFAULT_APP_CONFIG.appShortName,
    ),
    appSlug,
    loginTitle: optionalText(config.loginTitle),
    loginSubtitle: optionalText(config.loginSubtitle),
    loginAnnouncement: optionalText(config.loginAnnouncement),
    docsUrl: optionalSafeUrl(config.docsUrl),
    statusUrl: optionalSafeUrl(config.statusUrl),
    contactAdminUrl: optionalSafeUrl(config.contactAdminUrl, true),
    systemStatusText: optionalText(config.systemStatusText),
    privacyUrl: optionalSafeUrl(config.privacyUrl),
    termsUrl: optionalSafeUrl(config.termsUrl),
    apiBaseUrl,
    themeStorageKey: valueOrDefault(config.themeStorageKey, `${appSlug}-theme`),
  });
}

export const APP_CONFIG = new InjectionToken<AppRuntimeConfig>('APP_CONFIG', {
  providedIn: 'root',
  factory: () =>
    resolveRuntimeConfig(typeof window === 'undefined' ? undefined : window.__ARC_ADMIN_CONFIG__),
});

export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => inject(APP_CONFIG).apiBaseUrl,
});
