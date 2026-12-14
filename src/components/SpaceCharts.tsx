// Storage charts (Recharts through shadcn's ChartContainer, so they share the
// app's colours and tooltip look).
import { Bar, BarChart, CartesianGrid, Cell, Label, LabelList, Pie, PieChart, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip } from '@/components/ui/chart';
import { bytes, plural } from '@/lib/format';
import type { AgeTotal, GroupTotal } from '@/lib/spaceTypes';
import { typeSlices, type Slice } from '@/lib/spaceSlices';

const pct = (part: number, total: number) => {
  if (!total) return '0%';
  const p = (part / total) * 100;
  return p < 1 ? '<1%' : `${Math.round(p)}%`;
};

/** Shared hover card: name, size, share and file count. */
export function SliceDetail({ slice, total }: { slice: Slice; total: number }) {
  return (
    <div className="min-w-40">
      <div className="flex items-center gap-2 font-semibold text-text">
        <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: slice.color }} />
        {slice.label}
      </div>
      <div className="mt-1 text-dim">
        <span className="text-text">{bytes(slice.bytes)}</span> · {pct(slice.bytes, total)} of scanned space
      </div>
      {slice.files > 0 && <div className="text-faint">{plural(slice.files, 'file')}</div>}
    </div>
  );
}

function ChartTip({ active, payload, total }: { active?: boolean; payload?: readonly { payload: Slice }[]; total: number }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-line bg-raised px-3 py-2 text-xs shadow-xl">
      <SliceDetail slice={payload[0].payload} total={total} />
    </div>
  );
}

/** Donut of space by file type, with the total in the middle and a legend beside it. */
export function TypeDonut({ groups, total }: { groups: GroupTotal[]; total: number }) {
  const slices = typeSlices(groups, total);
  return (
    <div className="flex flex-wrap items-center gap-6">
      <ChartContainer config={{}} className="aspect-square h-[210px] shrink-0">
        <PieChart>
          <ChartTooltip cursor={false} content={<ChartTip total={total} />} />
          <Pie
            data={slices}
            dataKey="bytes"
            nameKey="label"
            innerRadius={68}
            outerRadius={98}
            paddingAngle={1.5}
            stroke="none"
            startAngle={90}
            endAngle={-270}
          >
            {slices.map((s) => (
              <Cell key={s.label} fill={s.color} />
            ))}
            <Label
              content={({ viewBox }) =>
                viewBox && 'cx' in viewBox && 'cy' in viewBox ? (
                  <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) - 6} className="fill-text text-[18px] font-bold">
                      {bytes(total)}
                    </tspan>
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) + 16} className="fill-faint text-[11px]">
                      scanned
                    </tspan>
                  </text>
                ) : null
              }
            />
          </Pie>
        </PieChart>
      </ChartContainer>
      <div className="min-w-[220px] flex-1 space-y-2">
        {slices.map((s) => (
          <div key={s.label} className="grid grid-cols-[12px_1fr_auto_44px] items-center gap-2.5 text-[13px]">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
            <span className="truncate text-dim">{s.label}</span>
            <span className="font-semibold">{bytes(s.bytes)}</span>
            <span className="text-right text-[12px] text-faint">{pct(s.bytes, total)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** "1–6 months" → "1–6 mo" so five buckets fit under the bars. */
const shortAge = (label: string) =>
  label.replace('Last 30 days', '< 30 days').replace('Older than ', '> ').replace(' months', ' mo').replace(' years', ' yr');

// Fresh files are cool, old ones warm: the eye goes to what's likely stale.
const AGE_COLORS = ['var(--chart-1)', 'var(--chart-8)', 'var(--chart-6)', 'var(--chart-4)', 'var(--chart-7)'];

/** Column chart of space by how long ago files last changed (newest on the left). */
export function AgeBars({ ages, total }: { ages: AgeTotal[]; total: number }) {
  const data: Slice[] = ages.map((a, i) => ({
    label: a.label,
    bytes: a.bytes,
    files: a.files,
    color: AGE_COLORS[Math.min(i, AGE_COLORS.length - 1)],
  }));
  return (
    <ChartContainer config={{}} className="aspect-auto h-[230px] w-full">
      <BarChart data={data} margin={{ top: 22, right: 4, left: 4, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line-soft)" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} interval={0} tickFormatter={shortAge} />
        <YAxis hide />
        <ChartTooltip cursor={{ fill: 'var(--color-raised)' }} content={<ChartTip total={total} />} />
        <Bar dataKey="bytes" radius={[6, 6, 0, 0]} maxBarSize={56}>
          {data.map((d) => (
            <Cell key={d.label} fill={d.color} />
          ))}
          <LabelList
            dataKey="bytes"
            content={({ x, y, width, value }) =>
              typeof value === 'number' ? (
                <text x={Number(x) + Number(width) / 2} y={Number(y) - 8} textAnchor="middle" className="fill-text text-[12px] font-semibold">
                  {bytes(value)}
                </text>
              ) : null
            }
          />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
