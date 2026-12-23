// 團隊甘特圖的純計算（client / server 共用，不碰 DB）。
// 日期一律用台北日期的 UTC 午夜毫秒數表示，與 DB 的 startDate / endDate 一致，不受瀏覽器時區影響。

export const DAY_MS = 86_400_000

export type GanttHoliday = { date: string; name: string; isWorkDay: boolean }
export type GanttLeave = {
  id: string
  userId: string
  typeName: string
  start: string // YYYY-MM-DD
  end: string
  partOfDay: string
  endPartOfDay: string
  status: string
  durationDays: number
  reason: string | null // 只有能審核／銷假的人才會收到，其他人為 null
  canReview: boolean
}
export type Run = { from: number; to: number }

export const dayMs = (key: string) => Date.parse(`${key}T00:00:00Z`)
export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// 位移 n 個月，一律回傳該月 1 號
export function addMonths(ms: number, n: number): number {
  const d = new Date(ms)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)
}

// 可瀏覽範圍 [min, max)：最早假單的月份（至少含上個月）～ 明年 12 月
export function ganttBounds(earliest: string | null, today: string): { min: number; max: number } {
  const now = dayMs(today)
  const lastMonth = addMonths(now, -1)
  return {
    min: earliest ? Math.min(addMonths(dayMs(earliest), 0), lastMonth) : lastMonth,
    max: Date.UTC(new Date(now).getUTCFullYear() + 2, 0, 1),
  }
}

// 與 leave-utils.calculateDurationDays 等價：國定假日休息、補班日（isWorkDay）上班、其餘看週末
export function isOffDay(ms: number, holidays: Map<string, GanttHoliday>): boolean {
  const h = holidays.get(dayKey(ms))
  if (h) return !h.isWorkDay
  const dow = new Date(ms).getUTCDay()
  return dow === 0 || dow === 6
}

// 假單依非工作日切開，每段是連續的工作日
export function workingRuns(leave: Pick<GanttLeave, "start" | "end">, isOff: (ms: number) => boolean): Run[] {
  const runs: Run[] = []
  let open: Run | null = null
  for (let t = dayMs(leave.start); t <= dayMs(leave.end); t += DAY_MS) {
    if (isOff(t)) { open = null; continue }
    if (open) open.to = t
    else runs.push((open = { from: t, to: t }))
  }
  return runs
}

// 這段色塊的左端是否「下午才開始」、右端是否「上午就結束」
export function partsAt(leave: GanttLeave, run: Run): { startsPm: boolean; endsAm: boolean } {
  const single = leave.start === leave.end
  return {
    startsPm: leave.partOfDay === "AFTERNOON" && run.from === dayMs(leave.start),
    endsAm: (single ? leave.partOfDay : leave.endPartOfDay) === "MORNING" && run.to === dayMs(leave.end),
  }
}

// 每日請假人數：含待審核，半天也算一人，同一人同一天只算一次
export function headcountByDay(leaves: GanttLeave[], isOff: (ms: number) => boolean): Map<number, number> {
  const people = new Map<number, Set<string>>()
  for (const l of leaves) {
    for (const run of workingRuns(l, isOff)) {
      for (let t = run.from; t <= run.to; t += DAY_MS) {
        if (!people.has(t)) people.set(t, new Set())
        people.get(t)!.add(l.userId)
      }
    }
  }
  return new Map([...people].map(([t, s]) => [t, s.size]))
}

// 低彩度灰調，配白字對比都在 4.5 以上
const LEAVE_COLORS: Record<string, string> = {
  特休: "#4f7672", 病假: "#90635d", 事假: "#7f6d4a", 生理假: "#876479", 喪假: "#5d646c", 婚假: "#6a6690", 補假: "#5f7650",
}
// 後台新增的假別：依名稱固定配一個同系列顏色
const SPARE_COLORS = ["#567088", "#7a6a61", "#4f7560", "#7d6385", "#6f7046"]
export function leaveColor(name: string): string {
  if (LEAVE_COLORS[name]) return LEAVE_COLORS[name]
  const hash = [...name].reduce((n, c) => n + c.codePointAt(0)!, 0)
  return SPARE_COLORS[hash % SPARE_COLORS.length]
}

type Pt = [number, number]

// 圓角多邊形 SVG path（頂點順時針）。銳角只微圓，否則三角形的尖角會被磨掉太多
function roundedPath(points: Pt[], radius: number): string {
  const n = points.length
  return points.map((v, i) => {
    const p = points[(i - 1 + n) % n]
    const q = points[(i + 1) % n]
    const a: Pt = [p[0] - v[0], p[1] - v[1]]
    const b: Pt = [q[0] - v[0], q[1] - v[1]]
    const la = Math.hypot(...a)
    const lb = Math.hypot(...b)
    const angle = Math.acos((a[0] * b[0] + a[1] * b[1]) / (la * lb))
    const t = Math.min((angle < 1.4 ? 1 : radius) / Math.tan(angle / 2), la / 2, lb / 2)
    const r = t * Math.tan(angle / 2)
    const sweep = a[0] * b[1] - a[1] * b[0] < 0 ? 1 : 0
    const f = (x: number) => +x.toFixed(2)
    return `${i ? "L" : "M"}${f(v[0] + (a[0] / la) * t)},${f(v[1] + (a[1] / la) * t)} A${f(r)},${f(r)} 0 0 ${sweep} ${f(v[0] + (b[0] / lb) * t)},${f(v[1] + (b[1] / lb) * t)}`
  }).join(" ") + "Z"
}

// 含半天的色塊外形：單日是三角形（上午左上、下午右下），多天則在那一端斜切
export function halfDayShape(w: number, h: number, cell: number, startsPm: boolean, endsAm: boolean, inset: number) {
  const single = w <= cell
  const [l, r, top, bot] = [inset, w - inset, inset, h - inset]
  const gap = 1 + inset // 沿對角線各退一點，同一天上下午兩張單中間留一條縫
  const pts: Pt[] = single
    ? startsPm ? [[r, top + gap], [r, bot], [l + gap, bot]] : [[l, top], [r - gap, top], [l, bot - gap]]
    : [[startsPm ? cell : l, top], [r, top], endsAm ? [w - cell, bot] : [r, bot], [l, bot]]
  return {
    path: roundedPath(pts, 4),
    textX: single ? w * (startsPm ? 0.72 : 0.28) : w / 2 + (startsPm ? 6 : 0) - (endsAm ? 6 : 0),
    textY: single ? h * (startsPm ? 0.68 : 0.33) : h / 2,
  }
}
