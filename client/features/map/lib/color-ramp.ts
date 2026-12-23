/**
 * Quantile-based colour ramp for H3 hex risk scores.
 * Labels describe "recorded incidents", never "predicted crime".
 */

export interface ColorRampLegendItem {
  label: string;
  color: [number, number, number, number]; // RGBA 0-255
  range: string; // e.g. "0.00 – 0.25"
  colorHex: string; // CSS hex for legend display
}

export interface ColorRamp {
  breaks: number[]; // quantile breakpoints (5 classes => 4 breaks)
  getColor: (score: number) => [number, number, number, number];
  legendItems: ColorRampLegendItem[];
  dataMin: number;
  dataMax: number;
}

// 5-class diverging blue→red colour scale
const CLASS_COLORS: [number, number, number, number][] = [
  [59, 130, 246, 180], // blue-500   — fewest recorded incidents
  [16, 185, 129, 180], // emerald-500
  [234, 179, 8, 180],  // yellow-500
  [249, 115, 22, 180], // orange-500
  [239, 68, 68, 200],  // red-500    — most recorded incidents
];

const CLASS_LABELS = ['Lowest', 'Low', 'Middle', 'High', 'Highest'];

function toHex(rgba: [number, number, number, number]): string {
  const [r, g, b] = rgba;
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (idx - lo) * (sorted[hi] - sorted[lo]);
}

/**
 * Compute a quantile-based 5-class colour ramp from an array of risk scores.
 * If fewer than 5 unique values exist, classes are collapsed gracefully.
 */
export function computeColorRamp(scores: number[]): ColorRamp {
  if (scores.length === 0) {
    // Return a neutral ramp when no data is available
    const breaks = [0.2, 0.4, 0.6, 0.8];
    return {
      breaks,
      getColor: () => [156, 163, 175, 100],
      legendItems: CLASS_COLORS.map((color, i) => ({
        label: CLASS_LABELS[i],
        color,
        range: `${(breaks[i - 1] ?? 0).toFixed(2)} – ${(breaks[i] ?? 1).toFixed(2)}`,
        colorHex: toHex(color),
      })),
      dataMin: 0,
      dataMax: 1,
    };
  }

  const sorted = [...scores].sort((a, b) => a - b);
  const dataMin = sorted[0];
  const dataMax = sorted[sorted.length - 1];

  // Compute 4 quantile breakpoints that split data into 5 equal-count classes
  const breaks = [
    quantile(sorted, 0.2),
    quantile(sorted, 0.4),
    quantile(sorted, 0.6),
    quantile(sorted, 0.8),
  ];

  const getColor = (score: number): [number, number, number, number] => {
    if (score <= breaks[0]) return CLASS_COLORS[0];
    if (score <= breaks[1]) return CLASS_COLORS[1];
    if (score <= breaks[2]) return CLASS_COLORS[2];
    if (score <= breaks[3]) return CLASS_COLORS[3];
    return CLASS_COLORS[4];
  };

  const rangeBounds = [dataMin, ...breaks, dataMax];
  const legendItems: ColorRampLegendItem[] = CLASS_COLORS.map((color, i) => ({
    label: CLASS_LABELS[i],
    color,
    range: `${rangeBounds[i].toFixed(2)} – ${rangeBounds[i + 1].toFixed(2)}`,
    colorHex: toHex(color),
  }));

  return { breaks, getColor, legendItems, dataMin, dataMax };
}
