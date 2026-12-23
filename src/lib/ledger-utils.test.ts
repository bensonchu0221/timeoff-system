import { describe, it, expect, vi, beforeEach } from "vitest"

const mockPrisma = vi.hoisted(() => ({
  leaveType: { findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
  annualLeaveGrant: { findMany: vi.fn() },
  leaveRequest: { findMany: vi.fn() },
  userLeaveBalance: { findUnique: vi.fn() },
}))
vi.mock("./db", () => ({ prisma: mockPrisma }))

import { getLeaveLedger } from "./ledger-utils"

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

describe("getLeaveLedger 特休（讀 grants）", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPrisma.leaveType.findUnique.mockResolvedValue({ id: "lt", name: "特休", defaultDays: 10 })
    mockPrisma.user.findUnique.mockResolvedValue({ id: "u", hireDate: d("2026-10-01") })
    mockPrisma.leaveRequest.findMany.mockResolvedValue([
      { id: "r1", startDate: d("2026-11-02"), endDate: d("2026-11-02"), durationDays: 1, status: "PENDING" },
    ])
  })

  it("發放說明用 basis.text；running balance 正確", async () => {
    mockPrisma.annualLeaveGrant.findMany.mockResolvedValue([
      { id: "g1", kind: "PRORATA", effectiveAt: d("2020-10-01"), amount: 2.5, basis: { text: "到職首年：剩 3 個月 × 10 ÷ 12 → 2.5 天" } },
    ])
    const events = await getLeaveLedger("u", "lt")
    expect(events.map((e) => e.description)).toEqual([
      "請假 (2026-11-02~2026-11-02) [待審核]",
      "到職首年：剩 3 個月 × 10 ÷ 12 → 2.5 天",
    ])
    expect(events[0].runningBalance).toBe(1.5)
  })

  it("已發放但未生效的特休要列出並標示生效日，預請明年假後結餘才不會變負數", async () => {
    mockPrisma.annualLeaveGrant.findMany.mockResolvedValue([
      { id: "op", kind: "OPENING", effectiveAt: d("2020-01-01"), amount: 1, basis: { text: "期初 1" } },
      { id: "next", kind: "ANNUAL", effectiveAt: d("2099-01-01"), amount: 14, basis: { text: "2099 年度" } },
    ])
    mockPrisma.leaveRequest.findMany.mockResolvedValue([
      { id: "r1", startDate: d("2099-01-01"), endDate: d("2099-01-05"), durationDays: 5, status: "PENDING" },
    ])
    const events = await getLeaveLedger("u", "lt")
    expect(events.map((e) => [e.id, e.runningBalance])).toEqual([["usage-r1", 10], ["grant-next", 15], ["grant-op", 1]])
    expect(events[1].description).toBe("2099 年度\n（已發放，2099-01-01 生效）")
    expect(events[2].description).toBe("期初 1")
  })

  it("有期初：期初日當天或之前的其他發放不列出（與餘額計算一致）", async () => {
    mockPrisma.leaveRequest.findMany.mockResolvedValue([])
    mockPrisma.annualLeaveGrant.findMany.mockResolvedValue([
      { id: "p", kind: "PRORATA", effectiveAt: d("2023-08-14"), amount: 4, basis: { text: "首年" } },
      { id: "a", kind: "ANNUAL", effectiveAt: d("2026-01-01"), amount: 10, basis: { text: "2026 年度" } },
      { id: "op", kind: "OPENING", effectiveAt: d("2026-01-01"), amount: 12, basis: { text: "期初 12" } },
      { id: "adj", kind: "ADJUSTMENT", effectiveAt: d("2026-09-01"), amount: 4, basis: { text: "調整 +4" } },
    ])
    const events = await getLeaveLedger("u", "lt")
    expect(events.map((e) => e.id)).toEqual(["grant-adj", "grant-op"])
    expect(events[0].runningBalance).toBe(16)
  })

  it("負數調整列為 USAGE", async () => {
    mockPrisma.annualLeaveGrant.findMany.mockResolvedValue([
      { id: "g3", kind: "ADJUSTMENT", effectiveAt: d("2026-09-30"), amount: -1, basis: { text: "HR 調整 -1 天（扣除）" } },
    ])
    const events = await getLeaveLedger("u", "lt")
    expect(events.find((e) => e.id === "grant-g3")?.type).toBe("USAGE")
  })
})

describe("getLeaveLedger 非特休", () => {
  it("台北元旦凌晨（UTC 仍是前一年）→ 列新年度的額度", async () => {
    vi.clearAllMocks()
    mockPrisma.leaveType.findUnique.mockResolvedValue({ id: "sick", name: "病假", defaultDays: 30 })
    mockPrisma.user.findUnique.mockResolvedValue({ id: "u", hireDate: d("2023-08-14") })
    mockPrisma.userLeaveBalance.findUnique.mockResolvedValue(null)
    mockPrisma.leaveRequest.findMany.mockResolvedValue([])
    try {
      vi.useFakeTimers({ now: new Date("2026-12-31T16:30:00Z") })
      expect((await getLeaveLedger("u", "sick")).map((e) => e.id)).toEqual(["grant-2027"])
    } finally {
      vi.useRealTimers()
    }
  })
})
