// Squarified treemap layout (Bruls, Huizing & van Wijk): tiles keep close to
// square, so even small folders stay readable. Works in 0..1 units.

export interface Tile<T> {
  item: T;
  x: number;
  y: number;
  w: number;
  h: number;
}

function worst(row: number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0);
  const max = Math.max(...row);
  const min = Math.min(...row);
  const s2 = side * side;
  const sum2 = sum * sum;
  return Math.max((s2 * max) / sum2, sum2 / (s2 * min));
}

/** Lay out `items` (largest first works best) by `value` in a w×h box. */
export function squarify<T>(items: T[], value: (t: T) => number, width = 1, height = 1): Tile<T>[] {
  const list = items.filter((i) => value(i) > 0);
  const total = list.reduce((a, i) => a + value(i), 0);
  if (!total) return [];
  const scale = (width * height) / total;
  const areas = list.map((i) => value(i) * scale);

  const out: Tile<T>[] = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let i = 0;
  while (i < list.length) {
    const side = Math.min(w, h);
    const row = [areas[i]];
    let j = i + 1;
    while (j < list.length && worst([...row, areas[j]], side) <= worst(row, side)) {
      row.push(areas[j]);
      j++;
    }
    const rowSum = row.reduce((a, b) => a + b, 0);
    if (w >= h) {
      // Column on the left.
      const colW = rowSum / h;
      let cy = y;
      row.forEach((a, k) => {
        const th = a / colW;
        out.push({ item: list[i + k], x, y: cy, w: colW, h: th });
        cy += th;
      });
      x += colW;
      w -= colW;
    } else {
      // Row on top.
      const rowH = rowSum / w;
      let cx = x;
      row.forEach((a, k) => {
        const tw = a / rowH;
        out.push({ item: list[i + k], x: cx, y, w: tw, h: rowH });
        cx += tw;
      });
      y += rowH;
      h -= rowH;
    }
    i = j;
  }
  return out;
}
