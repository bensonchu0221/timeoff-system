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

export function hasAnyRemaining(balance: YearlyBalance): boolean {
  return balance.remaining > 0 || Object.values(balance.remainingByYear).some((r) => r > 0)
}
