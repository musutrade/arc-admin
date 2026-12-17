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
  readonly sidebarStorageKey: string;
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
  sidebarStorageKey: 'arc-admin-sidebar-collapsed',
});

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const RELATIVE_ORIGIN = 'https://app.invalid';

function valueOrDefault(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

function optionalText(value: string | undefined): string | undefined {
  return value?.trim() || undefined;
}

function hasForbiddenUrlChars(value: string): boolean {
  return CONTROL_CHARS.test(value) || value.includes('\\');
}

function isSafeRelativePath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) {
    return false;
  }
  try {
    return new URL(value, RELATIVE_ORIGIN).origin === RELATIVE_ORIGIN;
  } catch {
    return false;
  }
}

function isAllowedAbsoluteUrl(value: string, allowMailto: boolean): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.hostname.length > 0;
    }
    return allowMailto && parsed.protocol === 'mailto:' && parsed.pathname.trim().length > 0;
  } catch {
    return false;
  }
}

function optionalSafeUrl(value: string | undefined, allowMailto: boolean): string | undefined {
  const trimmed = optionalText(value);
  if (!trimmed || hasForbiddenUrlChars(trimmed)) {
    return undefined;
  }
  if (isSafeRelativePath(trimmed) || isAllowedAbsoluteUrl(trimmed, allowMailto)) {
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
    docsUrl: optionalSafeUrl(config.docsUrl, false),
    statusUrl: optionalSafeUrl(config.statusUrl, false),
    contactAdminUrl: optionalSafeUrl(config.contactAdminUrl, true),
    systemStatusText: optionalText(config.systemStatusText),
    privacyUrl: optionalSafeUrl(config.privacyUrl, false),
    termsUrl: optionalSafeUrl(config.termsUrl, false),
    apiBaseUrl,
    themeStorageKey: valueOrDefault(config.themeStorageKey, `${appSlug}-theme`),
    sidebarStorageKey: valueOrDefault(config.sidebarStorageKey, `${appSlug}-sidebar-collapsed`),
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
