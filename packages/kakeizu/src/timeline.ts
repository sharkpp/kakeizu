import type { Ast, Layout, LayoutNode, LayoutOptions, PartialDate } from "./types.js";

/**
 * Life-span chart （人物年表） layout: one bar per person from birth to
 * death along a time axis. `direction left-right` / `right-left` puts
 * time horizontally; `top-down` / `bottom-up` puts it vertically.
 * Persons keep declaration order, one lane each.
 */

export function dateToYear(date: PartialDate | undefined): number | null {
  if (!date || date.unknown) return null;
  return date.year + ((date.month ?? 1) - 1) / 12 + ((date.day ?? 1) - 1) / 365;
}

function tickStep(span: number): number {
  const raw = span / 8;
  const mag = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  for (const m of [1, 2, 5, 10]) {
    if (raw <= m * mag) return m * mag;
  }
  return 10 * mag;
}

export function layoutTimeline(ast: Ast, options: LayoutOptions = {}): Layout {
  const direction = options.direction ?? ast.direction;
  const horizontal = direction === "left-right" || direction === "right-left";
  const reversed = direction === "right-left" || direction === "bottom-up";
  const padding = options.padding ?? 24;
  const titleHeight = options.includeTitle ? 44 : 0;

  const years: number[] = [];
  for (const person of ast.persons) {
    const b = dateToYear(person.birth);
    const d = dateToYear(person.death);
    if (b !== null) years.push(b);
    if (d !== null) years.push(d);
  }
  let minYear = years.length ? Math.min(...years) : 1900;
  let maxYear = years.length ? Math.max(...years) : 2000;
  if (maxYear - minYear < 10) {
    minYear -= 5;
    maxYear += 5;
  }
  const span = maxYear - minYear;
  const step = tickStep(span);
  minYear = Math.floor(minYear / step) * step;
  maxYear = Math.ceil(maxYear / step) * step;

  // Axis length grows with the span but stays readable.
  const axisLength = Math.min(1150, Math.max(520, (maxYear - minYear) * (horizontal ? 6.5 : 4)));
  const pxPerYear = axisLength / (maxYear - minYear);

  const laneSize = horizontal ? 36 : 48;
  const barThickness = horizontal ? 18 : 26;
  const axisLabelSpace = horizontal ? 34 : 64; // tick labels
  const endLabelSpace = horizontal ? 200 : 130; // name labels past the axis end
  const laneCount = ast.persons.length;
  const lanesLength = laneCount * laneSize;

  const width = horizontal
    ? padding * 2 + axisLength + endLabelSpace
    : padding * 2 + axisLabelSpace + lanesLength;
  const height = horizontal
    ? padding * 2 + titleHeight + axisLabelSpace + lanesLength
    : padding * 2 + titleHeight + axisLength + endLabelSpace;

  const origin = horizontal ? padding : padding + titleHeight;
  const laneStart = horizontal ? padding + titleHeight + axisLabelSpace : padding + axisLabelSpace;
  const laneEnd = laneStart + lanesLength;

  const posOf = (year: number) =>
    reversed ? origin + (maxYear - year) * pxPerYear : origin + (year - minYear) * pxPerYear;

  const ticks: { year: number; pos: number }[] = [];
  for (let y = minYear; y <= maxYear + 0.001; y += step) {
    ticks.push({ year: Math.round(y), pos: posOf(y) });
  }

  const nodes: LayoutNode[] = ast.persons.map((person, i) => {
    const birth = dateToYear(person.birth);
    const death = dateToYear(person.death);
    const startYear = birth ?? minYear;
    const endYear = death ?? maxYear;
    const p1 = posOf(startYear);
    const p2 = posOf(endYear);
    const axisStart = Math.min(p1, p2);
    const axisEnd = Math.max(p1, p2);
    const laneCentre = laneStart + i * laneSize + laneSize / 2;
    const x = horizontal ? axisStart : laneCentre - barThickness / 2;
    const y = horizontal ? laneCentre - barThickness / 2 : axisStart;
    const w = horizontal ? Math.max(axisEnd - axisStart, 3) : barThickness;
    const h = horizontal ? barThickness : Math.max(axisEnd - axisStart, 3);
    return {
      person,
      x,
      y,
      cx: x + w / 2,
      cy: y + h / 2,
      width: w,
      height: h,
      generation: 0,
    };
  });

  return {
    width: Math.ceil(width),
    height: Math.ceil(height),
    direction,
    title: ast.title,
    titleHeight,
    legendHeight: 0,
    nodes,
    edges: [],
    diagnostics: [],
    timeline: {
      orientation: horizontal ? "horizontal" : "vertical",
      reversed,
      minYear,
      maxYear,
      origin,
      pxPerYear,
      ticks,
      laneStart,
      laneEnd,
    },
  };
}
