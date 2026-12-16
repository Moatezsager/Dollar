import {
  AreaChart,
  Area,
  YAxis,
  XAxis,
  ResponsiveContainer,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
  ReferenceDot,
} from "recharts";
import { formatLibyaDate } from '../../utils/rateHistory';
import { PriceChartTooltip } from './PriceChartTooltip';
import { useI18n } from '../../i18n';
import { safeFormatDateTime } from '../../i18n/format';

const chartClock = { format: (time: number) => safeFormatDateTime('en-GB', time, { dateStyle: undefined, timeStyle: undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) };

interface UsdChartPlotProps {
  data: { time: string; value: number }[];
  low: number;
  high: number;
  last: { time: string; value: number };
  span: number;
  color: string;
  fillId: string;
  timeframe: 'today' | 'week' | 'month';
}

// Lazy-loaded so Recharts stays out of the visitor's first bundle; the
// surrounding section, stats and prices paint before this chunk arrives.
export function UsdChartPlot({ data, low, high, last, span, color, fillId, timeframe }: UsdChartPlotProps) {
  const { t } = useI18n();
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} accessibilityLayer margin={{ top: 18, right: 4, left: 2, bottom: 2 }}>
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.18}/>
            <stop offset="95%" stopColor={color} stopOpacity={0}/>
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="2 7" />
        <YAxis domain={[Math.max(0, low - span * 0.18), high + span * 0.18]} orientation="right" width={64} tickCount={4} tickMargin={10} axisLine={false} tickLine={false}
          tick={{ fill: 'var(--muted-ink)', fontSize: 12 }} tickFormatter={value => Math.abs(value - last.value) < span * 0.12 ? '' : value.toFixed(2)} />
        <XAxis
          dataKey={point => Date.parse(point.time)}
          type="number"
          scale="time"
          domain={['dataMin', 'dataMax']}
          axisLine={false}
          tickLine={false}
          tick={{ fill: 'var(--muted-ink)', fontSize: 12 }}
          tickFormatter={time => timeframe === 'today' ? chartClock.format(time) : formatLibyaDate(time).slice(0, 5)}
          minTickGap={36} tickMargin={12} padding={{ left: 8, right: 12 }}
        />
        <ReferenceLine y={last.value} stroke={color} strokeOpacity={0.45} strokeDasharray="3 5" label={({ viewBox }) =>
          <g className="usd-chart-price-marker" transform={`translate(${viewBox.x + viewBox.width + 6}, ${viewBox.y})`} aria-hidden="true">
            <rect x="0" y="-12" width="54" height="24" rx="4" fill={color} /><text x="27" y="1" textAnchor="middle" dominantBaseline="middle" fill="var(--page)">{last.value.toFixed(2)}</text>
          </g>} />
        <ReferenceDot x={Date.parse(last.time)} y={last.value} r={4} fill={color} stroke="var(--surface)" strokeWidth={2} />
        <Tooltip content={({ active, payload }) => <PriceChartTooltip active={active} payload={payload} caption={t('chart.cashCaption')} unit={t('chart.unitPerDollar')} color={color} />} />
        <Area
          type="monotoneX"
          dataKey="value"
          stroke={color}
          strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" connectNulls={false}
          fill={`url(#${fillId})`}
          isAnimationActive={false}
          activeDot={{ r: 5, fill: color, stroke: 'var(--surface)', strokeWidth: 3 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
