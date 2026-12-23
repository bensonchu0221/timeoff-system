import { describe, it, expect } from "vitest"
import { addMonths, dayMs, ganttBounds, headcountByDay, isOffDay, leaveColor, partsAt, workingRuns, type GanttLeave } from "./gantt"

const leave = (over: Partial<GanttLeave> = {}): GanttLeave => ({
  id: "l", userId: "u1", typeName: "特休", start: "2026-12-24", end: "2026-12-29", partOfDay: "ALL_DAY", endPartOfDay: "ALL_DAY",
  status: "APPROVED", durationDays: 3, reason: null, canReview: false, ...over,
})
const holidays = new Map([
  ["2026-12-25", { date: "2026-12-25", name: "行憲紀念日", isWorkDay: false }],
  ["2027-01-09", { date: "2027-01-09", name: "補班", isWorkDay: true }],
])
const off = (ms: number) => isOffDay(ms, holidays)

describe("isOffDay", () => {
  it("週末與國定假日休息、補班的週六要上班", () => {
    expect(["2026-12-24", "2026-12-25", "2026-12-26", "2027-01-09"].map((d) => off(dayMs(d)))).toEqual([false, true, true, false])
  })
})

describe("workingRuns：假單切成連續工作日的色塊", () => {
  it("跨國定假日與週末 → 切成兩段", () => {
    expect(workingRuns(leave(), off)).toEqual([
      { from: dayMs("2026-12-24"), to: dayMs("2026-12-24") },
      { from: dayMs("2026-12-28"), to: dayMs("2026-12-29") },
    ])
  })
  it("整張都落在假日 → 沒有色塊", () => {
    expect(workingRuns(leave({ start: "2026-12-26", end: "2026-12-27" }), off)).toEqual([])
  })
})

describe("partsAt：色塊兩端是否為半天", () => {
  const whole = { from: dayMs("2026-12-28"), to: dayMs("2026-12-29") }
  it("單日上午／下午", () => {
    const one = { start: "2026-12-28", end: "2026-12-28" }
    const run = { from: whole.from, to: whole.from }
    expect(partsAt(leave({ ...one, partOfDay: "MORNING", endPartOfDay: "MORNING" }), run)).toEqual({ startsPm: false, endsAm: true })
    expect(partsAt(leave({ ...one, partOfDay: "AFTERNOON", endPartOfDay: "AFTERNOON" }), run)).toEqual({ startsPm: true, endsAm: false })
  })
  it("多天假只有真正的首日、末日那一段才斜切", () => {
    const l = leave({ partOfDay: "AFTERNOON", endPartOfDay: "MORNING" })
    const [a, b] = workingRuns(l, off)
    expect(partsAt(l, a)).toEqual({ startsPm: true, endsAm: false })
    expect(partsAt(l, b)).toEqual({ startsPm: false, endsAm: true })
  })
})

describe("headcountByDay", () => {
  it("同一人同一天兩張半天單只算一人；含待審核；假日不計", () => {
    const c = headcountByDay([
      leave({ id: "a", start: "2026-12-24", end: "2026-12-24", partOfDay: "MORNING" }),
      leave({ id: "b", start: "2026-12-24", end: "2026-12-24", partOfDay: "AFTERNOON", status: "PENDING" }),
      leave({ id: "c", userId: "u2", status: "PENDING" }),
    ], off)
    expect(c.get(dayMs("2026-12-24"))).toBe(2)
    expect(c.get(dayMs("2026-12-25"))).toBeUndefined()
    expect(c.get(dayMs("2026-12-28"))).toBe(1)
  })
})

describe("範圍與月份", () => {
  it("從最早假單那個月到明年 12 月；沒有假單時從上個月開始", () => {
    expect(ganttBounds("2026-01-05", "2026-12-23")).toEqual({ min: dayMs("2026-01-01"), max: dayMs("2028-01-01") })
    expect(ganttBounds(null, "2026-12-23").min).toBe(dayMs("2026-11-01"))
    expect(ganttBounds("2026-12-30", "2026-12-23").min).toBe(dayMs("2026-11-01"))
  })
  it("addMonths 一律回到該月 1 號並可跨年", () => {
    expect(addMonths(dayMs("2026-12-31"), 1)).toBe(dayMs("2027-01-01"))
    expect(addMonths(dayMs("2027-01-15"), -1)).toBe(dayMs("2026-12-01"))
  })
})

describe("leaveColor", () => {
  it("已知假別固定顏色；後台新增的假別配到同系列備用色且穩定", () => {
    expect(leaveColor("特休")).toBe("#4f7672")
    expect(leaveColor("公假")).toMatch(/^#[0-9a-f]{6}$/)
    expect(leaveColor("公假")).toBe(leaveColor("公假"))
  })
})
