import { describe, it, expect } from "vitest"
import { remainingForYear, isSelectable, upcomingAnnualText } from "./apply-balance"

// 2026-12 實例：今年剩 1 天，明年 14 天已於 12/1 發放（2027-01-01 生效）
const annual = { remaining: 1, remainingByYear: { 2026: 1, 2027: 15 } }

describe("remainingForYear", () => {
  it("還沒選日期 → 今年餘額", () => {
    expect(remainingForYear(annual)).toBe(1)
  })
  it("請今年的假 → 今年餘額", () => {
    expect(remainingForYear(annual, new Date(2026, 11, 31))).toBe(1)
  })
  it("請明年 1 月的假 → 明年餘額（含已發放的明年特休）", () => {
    expect(remainingForYear(annual, new Date(2027, 0, 1))).toBe(15)
    expect(remainingForYear(annual, new Date(2027, 0, 11))).toBe(15)
  })
  it("明年餘額為 0 時不會退回今年餘額", () => {
    expect(remainingForYear({ remaining: 3, remainingByYear: { 2026: 3, 2027: 0 } }, new Date(2027, 0, 11))).toBe(0)
  })
  it("沒有該年資料 → 今年餘額", () => {
    expect(remainingForYear(annual, new Date(2025, 11, 31))).toBe(1)
  })
})

describe("isSelectable", () => {
  const usedUp = { remaining: 0, remainingByYear: { 2026: 0, 2027: 14 } }
  it("還沒選日期、今年用完但明年有 → 仍可選這個假別", () => {
    expect(isSelectable(usedUp)).toBe(true)
  })
  it("已選日期 → 只看那一年的餘額", () => {
    expect(isSelectable(usedUp, new Date(2026, 11, 24))).toBe(false)
    expect(isSelectable(usedUp, new Date(2027, 0, 11))).toBe(true)
    expect(isSelectable({ remaining: 3, remainingByYear: { 2026: 3, 2027: 0 } }, new Date(2027, 0, 11))).toBe(false)
  })
  it("兩年都沒有 → 不可選", () => {
    expect(isSelectable({ remaining: 0, remainingByYear: { 2026: 0, 2027: 0 } })).toBe(false)
  })
})

describe("upcomingAnnualText", () => {
  it("說明已可預請；有預請時列出天數", () => {
    expect(upcomingAnnualText({ year: 2027, amount: 15, booked: 0 })).toBe("2027 年特休 15 天已發放，現在就能預請")
    expect(upcomingAnnualText({ year: 2027, amount: 14, booked: 5 })).toBe("2027 年特休 14 天已發放，已預請 5 天")
  })
})
