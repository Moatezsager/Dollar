import sharp, { type OverlayOptions } from 'sharp';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Facebook, Send } from 'lucide-react';
import { WeeklyHarvestData, WeeklyItem, harvestDirection, harvestNotes, harvestNumber, harvestTimestamp } from '../../shared/weeklyHarvest';

const xml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[char]!));
const WIDTH = 1800;
const INK = '#124c38', GOLD = '#8a6d1f', MUTED = '#5f6f66', LINE = '#c7cfc4', UP = '#c0392b', DOWN = '#1e8449';
const ORDER = ['USD', 'USD_CHECKS', 'EUR', 'GBP', 'TND', 'EGP', 'USD_TR', 'USD_AE', 'USD_CN', 'GOLD_SCRAP_21', 'GOLD_SCRAP_18', 'GOLD_CAST_24', 'GOLD_LIRA_8G', 'SILVER_CAST_1000'];
const SECTIONS: [string, string[]][] = [
  ['العملات', ORDER.slice(0, 6)],
  ['الحوالات', ORDER.slice(6, 9)],
  ['الذهب', ORDER.slice(9)],
];

export async function renderWeeklyHarvestImage(data: WeeklyHarvestData): Promise<Buffer> {
  const items = data.items.filter(item => !item.id.startsWith('OFFICIAL_'))
    .sort((a, b) => (ORDER.indexOf(a.id) < 0 ? 99 : ORDER.indexOf(a.id)) - (ORDER.indexOf(b.id) < 0 ? 99 : ORDER.indexOf(b.id)));
  const sections = SECTIONS.map(([title, ids]) => ({ title, rows: items.filter(item => ids.includes(item.id)) })).filter(s => s.rows.length);
  const rest = items.filter(item => !ORDER.includes(item.id));
  if (rest.length) sections.push({ title: 'أصناف أخرى', rows: rest });
  const notes = (data.notes.length ? data.notes : harvestNotes(items)).slice(0, 3);
  const usd = items.find(item => item.id === 'USD');
  const daily = (usd?.dailyCloses ?? []).map((value, day) => ({ value, day })).filter((p): p is { value: number; day: number } => p.value !== null);
  const chart = daily.length >= 2;
  const noteHeight = notes.reduce((sum, note) => sum + (note.length > 95 ? 56 : 38), 0);
  const height = 316 + (chart ? 216 : 0) + sections.length * 52 + items.length * 64 + (notes.length ? 56 + noteHeight : 0) + 150;
  const fontfile = resolve(process.env.NODE_ENV === 'production' ? 'dist/fonts/Cairo.ttf' : 'public/fonts/Cairo.ttf');
  const overlays: OverlayOptions[] = [];
  const shapes: string[] = [];
  const line = (y: number, color = LINE) => shapes.push(`<path d="M72 ${y}H828" stroke="${color}" stroke-width="1.5"/>`);
  // Pango shapes Arabic with the bundled font; host fonts and remote requests cannot change the exported image.
  const text = async (value: string, x: number, y: number, width: number, size = 14, color = INK, bold = false, align: 'left' | 'right' | 'centre' = 'right', maxHeight = 64) => {
    const ordered = value.replace(/(?:[↑↓]\s*)?[+−-]?\d[\d,.]*%|@[A-Za-z0-9_]+|(?:t\.me|facebook\.com)\/[A-Za-z0-9_.]+/g, match => `\u2066${match}\u2069`);
    const rendered = await sharp({ text: { text: `<span foreground="${color}" weight="${bold ? 'bold' : 'normal'}">${xml(ordered)}</span>`,
      font: `Cairo ${size * 2}`, fontfile, rgba: true, width: Math.round(width * 2), align, wrap: 'word', spacing: 4 } }).png().toBuffer({ resolveWithObject: true });
    if (rendered.info.height > maxHeight * 2) throw new Error('نص الحصاد أطول من مساحة الصورة؛ يلزم اختصاره قبل النشر.');
    const remaining = width * 2 - rendered.info.width;
    overlays.push({ input: rendered.data, left: Math.round(x * 2 + (align === 'right' ? remaining : align === 'centre' ? remaining / 2 : 0)), top: Math.round(y * 2) });
  };
  const fmt = (item: WeeklyItem, value: number) => Math.abs(value) >= 100
    ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : harvestNumber(value, item.id);
  const changeText = (item: WeeklyItem) => item.observations === 0 ? 'لا رصد هذا الأسبوع' : item.changePct === null ? 'رصد محدود' : `${item.changePct! > 0 ? '+' : item.changePct! < 0 ? '-' : ''}${Math.abs(item.changePct!).toFixed(2)}%`;
  const changeColor = (pct: number | null) => pct === null || pct === 0 ? MUTED : pct > 0 ? UP : DOWN;

  // Header, same owner logo and voice as the approved daily card.
  const logo = await sharp(resolve('server/assets/brand-logo-light.png')).resize(360, 183).png().toBuffer();
  overlays.push({ input: logo, left: (828 - 180) * 2, top: 28 });
  const endDate = new Date(data.inProgress ? data.generatedAt : Date.parse(data.end) - 1);
  await text(endDate.toLocaleDateString('en-GB', { timeZone: 'Africa/Tripoli' }).replaceAll('/', ' · '), 72, 52, 200, 16, MUTED, false, 'left');
  await text(data.title, 328, 112, 500, 40, INK, true);
  await text(data.dateRange, 72, 174, 756, 16, MUTED);
  await text(`${data.inProgress ? 'الأسبوع جارٍ · البيانات حتى' : 'أسبوع مكتمل · نهاية الفترة'} ${harvestTimestamp(data.inProgress ? data.generatedAt : new Date(Date.parse(data.end) - 1).toISOString())} · الرصد في ${data.daysObserved} من 7 أيام · توقيت طرابلس`, 72, 202, 756, 14, MUTED);
  line(244);

  const mover = data.biggestMover && items.some(item => item.id === data.biggestMover!.id) ? data.biggestMover
    : items.filter(item => item.changePct !== null).reduce<WeeklyItem | null>((best, item) => !best || Math.abs(item.changePct!) > Math.abs(best.changePct!) ? item : best, null);
  const direction = harvestDirection(items);
  await text(mover ? `أكبر متحرك: ${mover.name} ${changeText(mover)}` : 'لا تتوفر مقارنة كافية هذا الأسبوع', 428, 258, 400, 16, INK, true);
  await text(direction === 'up' ? 'الاتجاه العام يميل للارتفاع' : direction === 'down' ? 'الاتجاه العام يميل للتراجع' : 'الحركة متوازنة أو مستقرة', 72, 262, 340, 14, MUTED, false, 'left');
  let y = 304;
  line(y); y += 18;

  if (chart && usd) {
    await text('مسار الدولار كاش خلال الأسبوع', 428, y, 400, 17, GOLD, true);
    await text(`من ${fmt(usd, usd.open)} إلى ${fmt(usd, usd.close)} د.ل`, 72, y + 2, 340, 14, MUTED, false, 'left');
    const top = y + 44, bottom = y + 164, values = daily.map(p => p.value);
    const min = Math.min(...values), max = Math.max(...values), pad = Math.max((max - min) * 0.25, max * 0.001);
    const px = (day: number) => 828 - day * (756 / 6);
    const py = (value: number) => bottom - (value - (min - pad)) / ((max + pad) - (min - pad)) * (bottom - top);
    for (const level of [min, max]) shapes.push(`<path d="M72 ${py(level)}H828" stroke="${LINE}" stroke-dasharray="3 6"/>`);
    // Only consecutive observed days connect; a missing day stays a visible gap, never a fabricated close.
    for (let i = 1; i < daily.length; i++) if (daily[i].day - daily[i - 1].day === 1)
      shapes.push(`<path d="M${px(daily[i - 1].day)} ${py(daily[i - 1].value)}L${px(daily[i].day)} ${py(daily[i].value)}" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`);
    for (const point of daily) shapes.push(`<circle cx="${px(point.day)}" cy="${py(point.value)}" r="5" fill="${GOLD}"/>`);
    await text('السبت', 728, bottom + 8, 100, 13, MUTED);
    await text('الجمعة', 72, bottom + 8, 100, 13, MUTED, false, 'left');
    y = bottom + 42;
    line(y); y += 10;
  }

  for (const section of sections) {
    await text(section.title === 'الذهب' && section.rows.some(r => r.id === 'SILVER_CAST_1000') ? 'الذهب والفضة' : section.title, 628, y + 8, 200, 17, GOLD, true);
    y += 44;
    for (const item of section.rows) {
      await text(item.name, 478, y, 350, 21, INK, true);
      await text(`بداية الأسبوع ${fmt(item, item.open)} · ${item.unit}`, 478, y + 34, 350, 13, MUTED);
      await text(fmt(item, item.close), 72, y - 2, 240, 28, INK, true, 'left');
      await text(changeText(item), 72, y + 36, 240, 14, changeColor(item.changePct), false, 'left');
      y += 64;
      line(y - 6);
    }
    y += 8;
  }

  if (notes.length) {
    await text('قراءة الأسبوع', 628, y + 6, 200, 16, GOLD, true);
    y += 48;
    for (const note of notes) {
      shapes.push(`<circle cx="818" cy="${y + 13}" r="4" fill="${GOLD}"/>`);
      await text(note, 92, y, 706, 15, '#253e30', false, 'right', 54);
      y += note.length > 95 ? 56 : 38;
    }
  }
  y += 10;
  await text(`${data.observationCount} لقطة أسعار محفوظة · البداية آخر رصد من الأسبوع السابق وإلا أول رصد متاح · الأرقام للاسترشاد ولا تمثل عروض تنفيذ ملزمة.`, 72, y, 756, 13, MUTED, false, 'right', 44);
  y += 52;
  line(y);
  shapes.push(`<g transform="translate(796 ${y + 18})">${renderToStaticMarkup(createElement(Facebook, { size: 22, color: INK }))}</g>`);
  await text('facebook.com/libyaindex', 572, y + 16, 212, 14, INK, true);
  shapes.push(`<g transform="translate(72 ${y + 18})">${renderToStaticMarkup(createElement(Send, { size: 22, color: INK }))}</g>`);
  await text('@libya_index_dollar', 104, y + 18, 200, 14, INK, false, 'left');
  await text('أسعار السوق الموازي — طرابلس', 322, y + 18, 256, 14, MUTED, false, 'centre');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height * 2}" viewBox="0 0 900 ${height}"><rect width="900" height="${height}" fill="#f7f8f5"/>${shapes.join('')}</svg>`;
  return sharp(Buffer.from(svg)).composite(overlays).png({ compressionLevel: 9, effort: 5 }).toBuffer();
}

export async function renderWeeklyHarvestPreview(image: Buffer): Promise<Buffer> {
  return sharp(image).extract({ left: 0, top: 0, width: WIDTH, height: 830 })
    .resize(1200, 630, { fit: 'contain', background: '#f7f8f5' }).png({ compressionLevel: 9 }).toBuffer();
}
