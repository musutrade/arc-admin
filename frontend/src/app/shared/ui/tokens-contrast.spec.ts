interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface NodeFsModule {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
}

interface NodeProcessLike {
  getBuiltinModule?: (id: string) => unknown;
}

type ThemeName = 'light' | 'dark';

function readTokensScss(): string {
  const proc = (globalThis as { process?: NodeProcessLike }).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as NodeFsModule | undefined;
  if (!fs) {
    throw new Error('无法加载 node:fs 以读取 _tokens.scss');
  }
  const candidates = [
    'src/styles/_tokens.scss',
    'frontend/src/styles/_tokens.scss',
    '../src/styles/_tokens.scss',
  ];
  const filePath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!filePath) {
    throw new Error(`未找到 _tokens.scss，已尝试: ${candidates.join(', ')}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function extractMixinBody(source: string, mixinName: string): string {
  const marker = new RegExp(`@mixin\\s+${mixinName}\\b[^{]*\\{`);
  const match = marker.exec(source);
  if (!match) {
    throw new Error(`未在 _tokens.scss 中找到 @mixin ${mixinName}`);
  }
  const start = match.index + match[0].length;
  let depth = 1;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') depth -= 1;
    if (depth === 0) {
      return source.slice(start, i);
    }
  }
  throw new Error(`@mixin ${mixinName} 括号未闭合`);
}

function parseCustomProperties(block: string): Map<string, string> {
  const cleaned = block.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const props = new Map<string, string>();
  let depth = 0;
  let token = '';
  for (const ch of cleaned) {
    if (ch === '{' || ch === '(') {
      depth += 1;
      token += ch;
    } else if (ch === '}' || ch === ')') {
      depth = Math.max(0, depth - 1);
      token += ch;
    } else if (ch === ';' && depth === 0) {
      const colon = token.indexOf(':');
      if (colon > 0) {
        const key = token.slice(0, colon).trim();
        const value = token.slice(colon + 1).trim();
        if (key.startsWith('--ui-')) {
          props.set(key, value);
        }
      }
      token = '';
    } else {
      token += ch;
    }
  }
  return props;
}

function resolveTokenValue(
  tokens: ReadonlyMap<string, string>,
  name: string,
  seen = new Set<string>(),
): string {
  if (seen.has(name)) {
    throw new Error(`检测到循环 Token 引用: ${name}`);
  }
  const raw = tokens.get(name);
  if (raw === undefined) {
    throw new Error(`缺少 Token 定义: ${name}`);
  }
  seen.add(name);
  return raw.replace(/var\(\s*(--ui-[a-z0-9-]+)\s*\)/g, (_m, ref: string) =>
    resolveTokenValue(tokens, ref, new Set(seen)),
  );
}

function parseHexColor(input: string): RgbaColor | null {
  const hex = input.slice(1);
  if (hex.length === 3 || hex.length === 4) {
    const expand = (index: number) => parseInt(hex[index] + hex[index], 16);
    return {
      r: expand(0),
      g: expand(1),
      b: expand(2),
      a: hex.length === 4 ? expand(3) / 255 : 1,
    };
  }
  if (hex.length === 6 || hex.length === 8) {
    const pair = (index: number) => parseInt(hex.slice(index, index + 2), 16);
    return {
      r: pair(0),
      g: pair(2),
      b: pair(4),
      a: hex.length === 8 ? pair(6) / 255 : 1,
    };
  }
  return null;
}

function parseAlpha(raw: string | undefined): number {
  if (!raw) return 1;
  const trimmed = raw.trim();
  return trimmed.endsWith('%') ? parseFloat(trimmed) / 100 : parseFloat(trimmed);
}

function parseColor(raw: string): RgbaColor {
  const value = raw.trim().toLowerCase();
  if (value.startsWith('#')) {
    const parsed = parseHexColor(value);
    if (parsed) return parsed;
  }
  const modernRgb =
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*([\d.]+%?))?\s*\)$/;
  const modernMatch = modernRgb.exec(value);
  if (modernMatch) {
    return {
      r: Number(modernMatch[1]),
      g: Number(modernMatch[2]),
      b: Number(modernMatch[3]),
      a: parseAlpha(modernMatch[4]),
    };
  }
  const legacyRgb =
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*([\d.]+%?))?\s*\)$/;
  const legacyMatch = legacyRgb.exec(value);
  if (legacyMatch) {
    return {
      r: Number(legacyMatch[1]),
      g: Number(legacyMatch[2]),
      b: Number(legacyMatch[3]),
      a: parseAlpha(legacyMatch[4]),
    };
  }
  throw new Error(`无法解析颜色值: ${raw}`);
}

function compositeOver(foreground: RgbaColor, background: RgbaColor): RgbaColor {
  const alpha = foreground.a + background.a * (1 - foreground.a);
  if (alpha === 0) {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  return {
    r: (foreground.r * foreground.a + background.r * background.a * (1 - foreground.a)) / alpha,
    g: (foreground.g * foreground.a + background.g * background.a * (1 - foreground.a)) / alpha,
    b: (foreground.b * foreground.a + background.b * background.a * (1 - foreground.a)) / alpha,
    a: alpha,
  };
}

function channelLuminance(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color: RgbaColor): number {
  return (
    0.2126 * channelLuminance(color.r) +
    0.7152 * channelLuminance(color.g) +
    0.0722 * channelLuminance(color.b)
  );
}

function contrastRatio(fg: RgbaColor, bg: RgbaColor): number {
  if (bg.a < 1) {
    throw new Error(
      `对比度计算要求不透明背景（请先在真实底色上完成 Alpha 合成），当前 alpha=${bg.a}`,
    );
  }
  const compositedFg = fg.a < 1 ? compositeOver(fg, bg) : fg;
  const l1 = relativeLuminance(compositedFg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function sameRgb(a: RgbaColor, b: RgbaColor): boolean {
  return (
    Math.round(a.r) === Math.round(b.r) &&
    Math.round(a.g) === Math.round(b.g) &&
    Math.round(a.b) === Math.round(b.b) &&
    Math.abs(a.a - b.a) < 1e-6
  );
}

function buildThemeTokens(scss: string, theme: ThemeName): Map<string, string> {
  const foundation = parseCustomProperties(extractMixinBody(scss, 'foundation'));
  const specific = parseCustomProperties(extractMixinBody(scss, theme));
  return new Map([...foundation, ...specific]);
}

function resolveColor(tokens: ReadonlyMap<string, string>, tokenName: string): RgbaColor {
  return parseColor(resolveTokenValue(tokens, tokenName));
}

describe('Design tokens WCAG 2.1 AA contrast', () => {
  const scss = readTokensScss();
  const themes: Record<ThemeName, Map<string, string>> = {
    light: buildThemeTokens(scss, 'light'),
    dark: buildThemeTokens(scss, 'dark'),
  };

  it('rejects uncomposited semi-transparent backgrounds instead of assuming white', () => {
    const fg = resolveColor(themes.dark, '--ui-color-text-primary');
    const rawGlass = resolveColor(themes.dark, '--ui-glass');
    expect(() => contrastRatio(fg, rawGlass)).toThrow(/不透明背景/);
  });

  for (const theme of ['light', 'dark'] as const) {
    describe(`${theme} theme`, () => {
      const tokens = themes[theme];
      const pageBg = resolveColor(tokens, '--ui-color-surface-page');
      const panelBg = resolveColor(tokens, '--ui-color-surface-panel');
      const subtleBg = resolveColor(tokens, '--ui-color-surface-subtle');
      const mutedBg = resolveColor(tokens, '--ui-color-surface-muted');
      const rawGlass = resolveColor(tokens, '--ui-glass');
      const rawGlassStrong = resolveColor(tokens, '--ui-glass-strong');
      const rawHover = resolveColor(tokens, '--ui-hover');
      const rawBrandSoft = resolveColor(tokens, '--ui-brand-soft');

      const glassOnPage = compositeOver(rawGlass, pageBg);
      const glassOnPanel = compositeOver(rawGlass, panelBg);
      const glassStrongOnPage = compositeOver(rawGlassStrong, pageBg);
      const glassStrongOnPanel = compositeOver(rawGlassStrong, panelBg);
      const hoverOnPage = compositeOver(rawHover, pageBg);
      const hoverOnPanel = compositeOver(rawHover, panelBg);
      const hoverOnGlassPage = compositeOver(rawHover, glassOnPage);
      const hoverOnGlassPanel = compositeOver(rawHover, glassOnPanel);
      const brandSoftOnPanel = compositeOver(rawBrandSoft, panelBg);
      const brandSoftOnPage = compositeOver(rawBrandSoft, pageBg);

      const coreSurfaces: readonly [string, RgbaColor][] = [
        ['--ui-color-surface-page', pageBg],
        ['--ui-color-surface-panel', panelBg],
        ['--ui-glass (over page)', glassOnPage],
        ['--ui-glass (over panel)', glassOnPanel],
        ['--ui-glass-strong (over page)', glassStrongOnPage],
        ['--ui-glass-strong (over panel)', glassStrongOnPanel],
        ['--ui-hover (over page)', hoverOnPage],
        ['--ui-hover (over panel)', hoverOnPanel],
        ['--ui-hover (over glass/page)', hoverOnGlassPage],
        ['--ui-hover (over glass/panel)', hoverOnGlassPanel],
        ['--ui-color-surface-subtle', subtleBg],
        ['--ui-color-surface-muted', mutedBg],
      ];

      it('ensures all neutral text tokens meet >= 4.5:1 on page, panel, glass, and hover surfaces', () => {
        const neutralTextTokens = [
          '--ui-color-text-primary',
          '--ui-color-text-secondary',
          '--ui-text-3',
          '--ui-color-text-tertiary',
        ];
        for (const fgToken of neutralTextTokens) {
          const fg = resolveColor(tokens, fgToken);
          for (const [bgLabel, bg] of coreSurfaces) {
            const ratio = contrastRatio(fg, bg);
            expect(
              ratio,
              `[${theme}] ${fgToken} on ${bgLabel} = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      it('ensures brand text, links, soft containers, and solid buttons meet >= 4.5:1', () => {
        const brandPairs: readonly [string, RgbaColor, string, RgbaColor][] = [
          [
            '--ui-color-on-primary',
            resolveColor(tokens, '--ui-color-on-primary'),
            '--ui-brand-600',
            resolveColor(tokens, '--ui-brand-600'),
          ],
          [
            '--ui-color-on-primary',
            resolveColor(tokens, '--ui-color-on-primary'),
            '--ui-color-primary-hover',
            resolveColor(tokens, '--ui-color-primary-hover'),
          ],
          [
            '--ui-color-on-primary',
            resolveColor(tokens, '--ui-color-on-primary'),
            '--ui-color-primary-active',
            resolveColor(tokens, '--ui-color-primary-active'),
          ],
          [
            '--ui-brand-700',
            resolveColor(tokens, '--ui-brand-700'),
            '--ui-color-surface-page',
            pageBg,
          ],
          [
            '--ui-brand-700',
            resolveColor(tokens, '--ui-brand-700'),
            '--ui-color-surface-panel',
            panelBg,
          ],
          [
            '--ui-brand-700',
            resolveColor(tokens, '--ui-brand-700'),
            '--ui-glass (over page)',
            glassOnPage,
          ],
          [
            '--ui-brand-700',
            resolveColor(tokens, '--ui-brand-700'),
            '--ui-glass (over panel)',
            glassOnPanel,
          ],
          [
            '--ui-color-on-primary-soft',
            resolveColor(tokens, '--ui-color-on-primary-soft'),
            '--ui-brand-soft (over panel)',
            brandSoftOnPanel,
          ],
          [
            '--ui-color-on-primary-soft',
            resolveColor(tokens, '--ui-color-on-primary-soft'),
            '--ui-brand-soft (over page)',
            brandSoftOnPage,
          ],
        ];

        for (const [fgLabel, fg, bgLabel, bg] of brandPairs) {
          const ratio = contrastRatio(fg, bg);
          expect(
            ratio,
            `[${theme}] ${fgLabel} on ${bgLabel} = ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(4.5);
        }

        if (theme === 'dark') {
          const brand500 = resolveColor(tokens, '--ui-brand-500');
          for (const [bgLabel, bg] of [
            ['--ui-color-surface-page', pageBg],
            ['--ui-color-surface-panel', panelBg],
            ['--ui-glass (over page)', glassOnPage],
            ['--ui-glass (over panel)', glassOnPanel],
          ] as const) {
            const ratio = contrastRatio(brand500, bg);
            expect(
              ratio,
              `[${theme}] --ui-brand-500 on ${bgLabel} = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      it('ensures semantic text and danger solid button pairs meet >= 4.5:1', () => {
        const semanticPairs: readonly [string, string][] = [
          ['--ui-color-success', '--ui-color-success-soft'],
          ['--ui-color-warning', '--ui-color-warning-soft'],
          ['--ui-color-error', '--ui-color-error-soft'],
          ['--ui-color-feature', '--ui-color-feature-soft'],
          ['--ui-color-info', '--ui-color-info-soft'],
        ];

        for (const [fgToken, softBgToken] of semanticPairs) {
          const fg = resolveColor(tokens, fgToken);
          const surfaces: readonly [string, RgbaColor][] = [
            ['--ui-color-surface-page', pageBg],
            ['--ui-color-surface-panel', panelBg],
            ['--ui-glass (over page)', glassOnPage],
            ['--ui-glass (over panel)', glassOnPanel],
            [softBgToken, resolveColor(tokens, softBgToken)],
          ];
          for (const [bgLabel, bg] of surfaces) {
            const ratio = contrastRatio(fg, bg);
            expect(
              ratio,
              `[${theme}] ${fgToken} on ${bgLabel} = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }

        const onError = resolveColor(tokens, '--ui-color-on-error');
        for (const bgToken of [
          '--ui-color-error',
          '--ui-color-error-hover',
          '--ui-color-error-active',
        ]) {
          const ratio = contrastRatio(onError, resolveColor(tokens, bgToken));
          expect(
            ratio,
            `[${theme}] --ui-color-on-error on ${bgToken} = ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      });

      it('ensures 7 avatar gradient stops have >= 4.5:1 contrast with primary text', () => {
        const fg = resolveColor(tokens, '--ui-color-text-primary');
        for (let index = 1; index <= 7; index += 1) {
          const raw = resolveTokenValue(tokens, `--ui-avatar-${index}`);
          const stops = raw.split(',').map((stop) => stop.trim());
          expect(stops.length).toBe(2);
          for (const stop of stops) {
            const ratio = contrastRatio(fg, parseColor(stop));
            expect(
              ratio,
              `[${theme}] --ui-color-text-primary on --ui-avatar-${index} (${stop}) = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      it('ensures focus indicator borders, switch boundaries, timeline dots, and graphics meet >= 3.0:1', () => {
        const graphicSurfaces: readonly [string, RgbaColor][] = [
          ['--ui-color-surface-page', pageBg],
          ['--ui-color-surface-panel', panelBg],
          ['--ui-glass (over page)', glassOnPage],
          ['--ui-glass (over panel)', glassOnPanel],
          ['--ui-glass-strong (over page)', glassStrongOnPage],
          ['--ui-glass-strong (over panel)', glassStrongOnPanel],
        ];
        const focusSurfaces: readonly [string, RgbaColor][] = [
          ...graphicSurfaces,
          ['--ui-hover (over page)', hoverOnPage],
          ['--ui-hover (over panel)', hoverOnPanel],
          ['--ui-hover (over glass/page)', hoverOnGlassPage],
          ['--ui-hover (over glass/panel)', hoverOnGlassPanel],
        ];

        // 1. 通用语义图形（含亮色画布图形推荐的 --ui-brand-600）与实色焦点/错误焦点边界
        for (const fgToken of [
          '--ui-brand-600',
          '--ui-brand-700',
          '--ui-color-success',
          '--ui-color-warning',
          '--ui-color-error',
          '--ui-color-feature',
        ]) {
          const fg = resolveColor(tokens, fgToken);
          for (const [bgLabel, bg] of graphicSurfaces) {
            const ratio = contrastRatio(fg, bg);
            expect(
              ratio,
              `[${theme}] graphic ${fgToken} on ${bgLabel} = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }

        // 实色焦点边框/outline 承担实际焦点指示（22%/20% 投影仅作外层装饰光晕）
        for (const focusToken of ['--ui-focus-border', '--ui-error-focus-border']) {
          const fg = resolveColor(tokens, focusToken);
          for (const [bgLabel, bg] of focusSurfaces) {
            const ratio = contrastRatio(fg, bg);
            expect(
              ratio,
              `[${theme}] focus indicator ${focusToken} on ${bgLabel} = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }

        // 2. app-switch 关闭态与开启态的真实轨道外边界及滑块边界
        const switchTrackOff = resolveColor(tokens, '--ui-switch-track-off');
        const switchBorderOff = resolveColor(tokens, '--ui-switch-border-off');
        const switchTrackOn = resolveColor(tokens, '--ui-switch-track-on');
        const switchBorderOn = resolveColor(tokens, '--ui-switch-border-on');
        const switchThumb = resolveColor(tokens, '--ui-switch-thumb');
        const switchThumbBorderOff = resolveColor(tokens, '--ui-switch-thumb-border');
        const switchThumbBorderOn = resolveColor(tokens, '--ui-switch-thumb-border-on');

        for (const [bgLabel, bg] of graphicSurfaces) {
          const offTrackRatio = contrastRatio(switchBorderOff, bg);
          expect(
            offTrackRatio,
            `[${theme}] --ui-switch-border-off on ${bgLabel} = ${offTrackRatio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(3.0);

          const onTrackRatio = contrastRatio(switchBorderOn, bg);
          expect(
            onTrackRatio,
            `[${theme}] --ui-switch-border-on on ${bgLabel} = ${onTrackRatio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(3.0);
        }

        expect(
          contrastRatio(switchBorderOff, switchTrackOff),
          `[${theme}] --ui-switch-border-off vs --ui-switch-track-off`,
        ).toBeGreaterThanOrEqual(3.0);

        if (sameRgb(switchThumbBorderOff, switchThumb)) {
          expect(
            contrastRatio(switchThumb, switchTrackOff),
            `[${theme}] switch OFF thumb vs track`,
          ).toBeGreaterThanOrEqual(3.0);
        } else {
          expect(
            contrastRatio(switchThumbBorderOff, switchThumb),
            `[${theme}] switch OFF thumb outline vs thumb`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(switchThumbBorderOff, switchTrackOff),
            `[${theme}] switch OFF thumb outline vs track`,
          ).toBeGreaterThanOrEqual(3.0);
        }

        if (sameRgb(switchThumbBorderOn, switchThumb)) {
          expect(
            contrastRatio(switchThumb, switchTrackOn),
            `[${theme}] switch ON thumb vs track`,
          ).toBeGreaterThanOrEqual(3.0);
        } else {
          expect(
            contrastRatio(switchThumbBorderOn, switchThumb),
            `[${theme}] switch ON thumb outline vs thumb`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(switchThumbBorderOn, switchTrackOn),
            `[${theme}] switch ON thumb outline vs track`,
          ).toBeGreaterThanOrEqual(3.0);
        }

        // 3. app-timeline 最新节点（实心圆点与 2px 实色面板内圈相邻，外层 --ui-brand-soft 仅作装饰光晕）及普通节点
        const brand500 = resolveColor(tokens, '--ui-brand-500');
        expect(
          contrastRatio(brand500, panelBg),
          `[${theme}] timeline latest dot --ui-brand-500 vs inner --ui-color-surface-panel ring`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(resolveColor(tokens, '--ui-text-3'), panelBg),
          `[${theme}] timeline regular dot --ui-text-3 vs --ui-color-surface-panel`,
        ).toBeGreaterThanOrEqual(3.0);

        // 4. --ui-brand-500 在实色面板与玻璃容器内满足 >= 3.0:1；亮色裸画布图形须改用 --ui-brand-600
        const containerSurfaces: readonly [string, RgbaColor][] = [
          ['--ui-color-surface-panel', panelBg],
          ['--ui-glass (over page)', glassOnPage],
          ['--ui-glass (over panel)', glassOnPanel],
          ['--ui-glass-strong (over page)', glassStrongOnPage],
          ['--ui-glass-strong (over panel)', glassStrongOnPanel],
        ];
        for (const [bgLabel, bg] of containerSurfaces) {
          const ratio = contrastRatio(brand500, bg);
          expect(
            ratio,
            `[${theme}] graphic --ui-brand-500 on ${bgLabel} = ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(3.0);
        }

        const brand500OnPage = contrastRatio(brand500, pageBg);
        if (theme === 'dark') {
          expect(
            brand500OnPage,
            `[${theme}] graphic --ui-brand-500 on --ui-color-surface-page = ${brand500OnPage.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(3.0);
        } else {
          // 明确记录约束：亮色 --ui-brand-500 (#ff5a1f) 对裸画布 #faf6f2 仅 2.90:1，
          // 因此仅允许用于实色面板/玻璃容器内，亮色裸画布图形统一使用 --ui-brand-600 (>= 4.20:1)
          expect(brand500OnPage).toBeLessThan(3.0);
          expect(
            contrastRatio(resolveColor(tokens, '--ui-brand-600'), pageBg),
          ).toBeGreaterThanOrEqual(3.0);
        }
      });
    });
  }
});
