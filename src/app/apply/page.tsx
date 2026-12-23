import { auth } from "@/auth"
import { prisma } from "@/lib/db"
import { getUserLeaveBalance } from "@/lib/leave-utils"
import { startOfYearUTC, formatTaipeiDateISO, currentYearTaipei } from "@/lib/date-format"
import { redirect } from "next/navigation"
import { LeaveForm, EditTarget } from "./LeaveForm"
import { activeUserWhere } from "@/lib/employment"

export const metadata = {
  title: "申請休假 | Timeoff",
}

export default async function ApplyLeavePage(props: { searchParams: Promise<{ edit?: string }> }) {
  const searchParams = await props.searchParams
  const session = await auth()
  if (!session?.user) redirect("/")

  const user = await prisma.user.findUnique({ where: { id: session.user.id! } })
  if (!user) redirect("/")

  // 修改模式：?edit={leaveRequestId}；只允許本人 + PENDING + 未過 startDate 的單
  let editTarget: EditTarget | undefined = undefined
  if (searchParams.edit) {
    const target = await prisma.leaveRequest.findUnique({ where: { id: searchParams.edit } })
    if (target && target.userId === user.id && target.status === "PENDING") {
      editTarget = {
        id: target.id,
        leaveTypeId: target.leaveTypeId,
        startDate: formatTaipeiDateISO(target.startDate),
        endDate: formatTaipeiDateISO(target.endDate),
        partOfDay: target.partOfDay,
        endPartOfDay: target.endPartOfDay,
        reason: target.reason,
        backupId: target.backupId,
      }
    }
  }

  // 代理人下拉清單：在職、排除自己；顯示姓名（部門）
  const coworkers = await prisma.user.findMany({
    where: { ...activeUserWhere(), id: { not: user.id } },
    select: { id: true, name: true, department: { select: { name: true, sortOrder: true } } },
    orderBy: [{ department: { sortOrder: "asc" } }, { name: "asc" }],
  })

  const year = currentYearTaipei()
  // 依後台「假別管理」的拖拉順序；表單預設選第一個
  const leaveTypes = await prisma.leaveType.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  })
  
  // Fetch available balances to pass to the client form for validation
  // Filter out Menstrual Leave (生理假) if the user is MALE
  const balances = await Promise.all(
      leaveTypes
        .filter(lt => !(user.gender === "MALE" && lt.name.includes("生理假")))
        .map(async (lt) => {
          // 日曆可選到明年 1 月：明年的假要用明年 1/1 起算的餘額（與 applyLeave 以開始日為準一致）
          // 修改模式：排除被修改的單，餘額即為「這張單最多可改成幾天」（與 updateLeave 一致）
          const [bal, nextYearBal] = await Promise.all([
            getUserLeaveBalance(user.id, lt.id, undefined, undefined, editTarget?.id),
            getUserLeaveBalance(user.id, lt.id, startOfYearUTC(year + 1), undefined, editTarget?.id),
          ])
          return {
            id: lt.id,
            name: lt.name,
            type: lt.name,
            total: bal.total,
            used: bal.used,
            remaining: bal.remaining,
            remainingByYear: { [year]: bal.remaining, [year + 1]: nextYearBal.remaining },
            // 是否需證明文件（婚假 / 喪假）；前端用來顯示提示與決定附件區行為
            requireProof: lt.requireProof,
          }
        })
  )

  // Fetch holidays to pass to client to highlight/disable in calendar
  // 日曆可選到明年 1 月，所以要含明年的國定假日
  const holidays = await prisma.holiday.findMany({
    where: {
      date: {
        gte: startOfYearUTC(year),
        lt: startOfYearUTC(year + 2)
      }
    }
  })

  // We map holidays to pass to client
  // isWorkDay = true means it's a weekend make-up day (should be selectable)
  // isWorkDay = false means it's a public holiday (should be disabled or shown differently)
  const holidayDates = holidays
    .filter(h => !h.isWorkDay)
    .map(h => h.date.toISOString().split('T')[0])

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">{editTarget ? "修改假單" : "申請休假"}</h1>
        <p className="mt-1 text-sm text-gray-500">
          {editTarget
            ? "您正在修改一張待審核的假單，更新後仍維持「待審核」狀態。"
            : "請選擇您要請假的日期區間，系統會自動排除週末與國定假日。"}
        </p>
      </div>

      <div className="bg-white rounded-lg shadow border border-gray-200 overflow-hidden">
        <LeaveForm balances={balances} holidayDates={holidayDates} editTarget={editTarget} coworkers={coworkers} currentYear={year} />
      </div>
    </div>
  )
}
