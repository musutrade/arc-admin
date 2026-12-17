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
  const opaqueBg = bg.a < 1 ? compositeOver(bg, { r: 255, g: 255, b: 255, a: 1 }) : bg;
  const compositedFg = fg.a < 1 ? compositeOver(fg, opaqueBg) : fg;
  const l1 = relativeLuminance(compositedFg);
  const l2 = relativeLuminance(opaqueBg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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

  for (const theme of ['light', 'dark'] as const) {
    describe(`${theme} theme`, () => {
      const tokens = themes[theme];
      const pageBg = resolveColor(tokens, '--ui-color-surface-page');
      const panelBg = resolveColor(tokens, '--ui-color-surface-panel');
      const subtleBg = resolveColor(tokens, '--ui-color-surface-subtle');
      const mutedBg = resolveColor(tokens, '--ui-color-surface-muted');
      const glassOnPage = compositeOver(resolveColor(tokens, '--ui-glass'), pageBg);
      const glassStrongOnPage = compositeOver(resolveColor(tokens, '--ui-glass-strong'), pageBg);
      const brandSoftOnPanel = compositeOver(resolveColor(tokens, '--ui-brand-soft'), panelBg);
      const brandSoftOnPage = compositeOver(resolveColor(tokens, '--ui-brand-soft'), pageBg);

      const coreSurfaces: readonly [string, RgbaColor][] = [
        ['--ui-color-surface-page', pageBg],
        ['--ui-color-surface-panel', panelBg],
        ['--ui-glass (over page)', glassOnPage],
        ['--ui-glass-strong (over page)', glassStrongOnPage],
        ['--ui-color-surface-subtle', subtleBg],
        ['--ui-color-surface-muted', mutedBg],
      ];

      it('ensures all neutral text tokens meet >= 4.5:1 on page, panel, and glass surfaces', () => {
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

      it('ensures non-text UI graphics, focus ring, status dots, and switch track meet >= 3.0:1', () => {
        const allSurfaceGraphics = [
          '--ui-brand-600',
          '--ui-brand-700',
          '--ui-color-success',
          '--ui-color-warning',
          '--ui-color-error',
          '--ui-color-feature',
        ];
        const allSurfaces: readonly [string, RgbaColor][] = [
          ['--ui-color-surface-page', pageBg],
          ['--ui-color-surface-panel', panelBg],
          ['--ui-glass (over page)', glassOnPage],
          ['--ui-glass-strong (over page)', glassStrongOnPage],
        ];
        for (const fgToken of allSurfaceGraphics) {
          const fg = resolveColor(tokens, fgToken);
          for (const [bgLabel, bg] of allSurfaces) {
            const ratio = contrastRatio(fg, bg);
            expect(
              ratio,
              `[${theme}] graphic ${fgToken} on ${bgLabel} = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }

        const brand500 = resolveColor(tokens, '--ui-brand-500');
        const containerSurfaces: readonly (readonly [string, RgbaColor])[] = [
          ['--ui-color-surface-panel', panelBg],
          ['--ui-glass (over page)', glassOnPage],
          ['--ui-glass-strong (over page)', glassStrongOnPage],
          ...(theme === 'dark' ? ([['--ui-color-surface-page', pageBg]] as const) : []),
        ];
        for (const [bgLabel, bg] of containerSurfaces) {
          const ratio = contrastRatio(brand500, bg);
          expect(
            ratio,
            `[${theme}] graphic --ui-brand-500 on ${bgLabel} = ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      });
    });
  }
});
