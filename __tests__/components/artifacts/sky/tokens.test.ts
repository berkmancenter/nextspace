import {
  SESSION_PALETTE,
  contrastRatio,
  mixHex,
  sessionColor,
  skyColors,
  skyCss,
  starRadius,
  haloOpacity,
  cgVarName,
} from '../../../../components/artifacts/sky/tokens';

const sky = skyColors.surfaceSky;

describe('sessionColor', () => {
  it('indexes the palette and wraps modulo its length', () => {
    expect(SESSION_PALETTE).toHaveLength(8);
    expect(sessionColor(0)).toBe(SESSION_PALETTE[0]);
    expect(sessionColor(7)).toBe(SESSION_PALETTE[7]);
    expect(sessionColor(8)).toBe(SESSION_PALETTE[0]);
    expect(sessionColor(10)).toBe(SESSION_PALETTE[2]);
    expect(sessionColor(-1)).toBe(SESSION_PALETTE[7]);
    expect(sessionColor(NaN)).toBe(SESSION_PALETTE[0]);
  });
  it('has 8 distinct colours', () => {
    expect(new Set(SESSION_PALETTE).size).toBe(8);
  });
});

describe('contrast on the sky surface', () => {
  it.each(SESSION_PALETTE.map((c, i) => [i + 1, c]))('session %i (%s) >= 5:1', (_i, c) => {
    expect(contrastRatio(c as string, sky)).toBeGreaterThanOrEqual(5);
  });

  const documented: Array<[keyof typeof skyColors, number]> = [
    ['star', 14.6],
    ['textPrimary', 14.6],
    ['textBody', 11.3],
    ['textSecondary', 8.1],
    ['label', 8.1],
    ['accent', 9.8],
    ['focusRing', 9.8],
    ['textRelation', 11.7],
    ['linkBase', 2.5],
    ['textPlaceholder', 4.8],
  ];
  it.each(documented)('%s matches documented ratio %f', (name, ratio) => {
    expect(contrastRatio(skyColors[name], sky)).toBeCloseTo(ratio, 0);
  });

  it('link, link-summary, prompt-link and fallback keep the designed ~5:1 (4.98 for the line tint)', () => {
    for (const n of ['link', 'linkSummary', 'promptLink', 'sessionFallback'] as const) {
      expect(contrastRatio(skyColors[n], sky)).toBeGreaterThanOrEqual(4.97);
    }
  });
});

describe('derived tokens', () => {
  it('mixHex matches the link derivation', () => {
    expect(skyColors.link).toBe(mixHex(skyColors.linkBase, skyColors.star, 60));
  });
  it('emits scoped css variables', () => {
    const css = skyCss();
    expect(css).toContain('.concept-sky {');
    expect(css).toContain('--cg-surface-sky: #1A1214;');
    expect(css).toContain('--cg-session-8:');
    expect(css).toContain('color-mix(in srgb, var(--cg-link-base) 60%, var(--cg-star))');
    expect(cgVarName('promptLink')).toBe('--cg-prompt-link');
  });
});

describe('geometry rules', () => {
  it('star radius caps at 14', () => {
    expect(starRadius(2)).toBe(5);
    expect(starRadius(40)).toBe(14);
  });
  it('halo opacity caps at .6', () => {
    expect(haloOpacity(1)).toBeCloseTo(0.2);
    expect(haloOpacity(50)).toBe(0.6);
  });
});

describe('session colours stay apart for many sessions', () => {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const rgb = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(lin);
  };
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  // CIE76 distance, optionally after a deuteranopia simulation (Machado 2009, full severity).
  const lab = (lr: number[]) => {
    const [r, g, b] = lr;
    const x = 0.4124 * r + 0.3576 * g + 0.1805 * b;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
    const [fx, fy, fz] = [f(x / 0.95047), f(y), f(z / 1.08883)];
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  };
  const deut = ([r, g, b]: number[]) => [
    0.367322 * r + 0.860646 * g - 0.227968 * b,
    0.280085 * r + 0.672501 * g + 0.047413 * b,
    -0.01182 * r + 0.04294 * g + 0.968881 * b,
  ];
  const minDistance = (simulate: (c: number[]) => number[]) => {
    let min = Infinity;
    for (let i = 0; i < SESSION_PALETTE.length; i++) {
      for (let j = i + 1; j < SESSION_PALETTE.length; j++) {
        const a = lab(simulate(rgb(SESSION_PALETTE[i])));
        const b = lab(simulate(rgb(SESSION_PALETTE[j])));
        min = Math.min(min, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
      }
    }
    return min;
  };
  it('keeps every pair clearly different in normal vision', () => {
    expect(minDistance((c) => c)).toBeGreaterThan(25);
  });
  it('keeps every pair distinguishable for red-green colour blindness', () => {
    expect(minDistance(deut)).toBeGreaterThan(10);
  });
});
