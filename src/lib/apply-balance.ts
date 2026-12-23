// 申請表單的餘額預檢（純函式，client 可用）。
// 後端以「請假開始日」為基準算額度，前端也必須依開始日的年度取餘額，否則預請明年假會被誤擋。
export type YearlyBalance = {
  remaining: number // 今天的餘額
  remainingByYear: Record<number, number>
}

export function remainingForYear(balance: YearlyBalance, startDate?: Date): number {
  if (!startDate) return balance.remaining
  return balance.remainingByYear[startDate.getFullYear()] ?? balance.remaining
}

// 假別下拉能不能點：已選日期看那一年的餘額；還沒選日期則任一年有額度即可
export function isSelectable(balance: YearlyBalance, startDate?: Date): boolean {
  if (startDate) return remainingForYear(balance, startDate) > 0
  return balance.remaining > 0 || Object.values(balance.remainingByYear).some((r) => r > 0)
}

// 首頁特休下方：明年特休發放後就能預請，不必等 1/1
export function upcomingAnnualText(u: { year: number; amount: number; booked: number }): string {
  return `${u.year} 年特休 ${u.amount} 天已發放，${u.booked > 0 ? `已預請 ${u.booked} 天` : "現在就能預請"}`
}
