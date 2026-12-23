import { auth } from "@/auth"
import { prisma } from "@/lib/db"
import { redirect } from "next/navigation"
import { formatTaipeiDateISO, todayStartUTCFromTaipei } from "@/lib/date-format"
import { activeUserWhere } from "@/lib/employment"
import { dayKey, ganttBounds, type GanttLeave } from "@/lib/gantt"
import { GanttChart } from "./GanttChart"

export const metadata = {
  title: "團隊請假甘特圖 | Timeoff",
}

export default async function GanttPage(props: { searchParams: Promise<{ month?: string }> }) {
  const searchParams = await props.searchParams
  const session = await auth()
  // 未登入：帶 callbackUrl 讓登入後自動跳回 /gantt（email 連結點開時無 session 的情境）
  if (!session?.user) redirect("/?callbackUrl=/gantt")

  const user = await prisma.user.findUnique({
    where: { email: session.user.email! },
  })

  if (!user) {
    return <div className="p-6 text-red-500">找不到使用者資料。</div>
  }

  // 銷假（含刪附件、不發通知）僅限 ADMIN（HR）
  const isAdmin = user.role === "ADMIN"

  // 所有 role 都看全公司在職員工（透明化）
  const targetUsers = await prisma.user.findMany({
    where: activeUserWhere(),
    select: { id: true, name: true, company: true, department: { select: { name: true } } },
    orderBy: [{ department: { sortOrder: "asc" } }, { name: "asc" }],
  })

  // 一次載入全部範圍的假單（一年約 250 張），捲動與換月都在前端完成，不必再等伺服器
  const [rows, leaveTypes] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: { userId: { in: targetUsers.map((u) => u.id) }, status: { in: ["APPROVED", "PENDING"] } },
      select: {
        id: true, userId: true, startDate: true, endDate: true, partOfDay: true, endPartOfDay: true,
        status: true, durationDays: true, reason: true, firstApprovedAt: true, approverId: true, secondApproverId: true,
        leaveType: { select: { name: true } },
      },
      orderBy: { startDate: "asc" },
    }),
    prisma.leaveType.findMany({
      where: { isActive: true },
      select: { name: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
  ])

  const leaves: GanttLeave[] = rows.map((l) => {
    // 與 reviewLeaveAsUser 一致：admin 全可；否則只有當前階段的指定審核者（一審 approverId、二審 secondApproverId）
    const canReview = l.status === "PENDING" &&
      (isAdmin || (l.firstApprovedAt == null ? l.approverId : l.secondApproverId) === user.id)
    return {
      id: l.id,
      userId: l.userId,
      typeName: l.leaveType.name,
      start: formatTaipeiDateISO(l.startDate),
      end: formatTaipeiDateISO(l.endDate),
      partOfDay: l.partOfDay,
      endPartOfDay: l.endPartOfDay,
      status: l.status,
      durationDays: l.durationDays,
      // 請假事由只送給能打開審核／銷假視窗的人
      reason: canReview || isAdmin ? l.reason : null,
      canReview,
    }
  })

  const today = dayKey(todayStartUTCFromTaipei().getTime())
  const { min, max } = ganttBounds(leaves[0]?.start ?? null, today)

  const holidays = await prisma.holiday.findMany({
    where: { date: { gte: new Date(min), lt: new Date(max) } },
    select: { date: true, name: true, isWorkDay: true },
  })

  // 假別篩選：後台啟用中的假別，加上停用但仍有假單的
  const typeNames = [...new Set([...leaveTypes.map((t) => t.name), ...leaves.map((l) => l.typeName)])]
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(searchParams.month ?? "") ? searchParams.month! : null

  return (
    <div className="max-w-7xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">團隊請假甘特圖</h1>
        <p className="mt-1 text-sm text-gray-500">
          左右拖曳或捲動，月份會自動接上。點人名可標色整列方便對照。
        </p>
      </div>

      <GanttChart
        users={targetUsers.map((u) => ({ id: u.id, name: u.name ?? "", company: u.company, department: u.department?.name ?? "未設定" }))}
        leaves={leaves}
        holidays={holidays.map((h) => ({ date: formatTaipeiDateISO(h.date), name: h.name, isWorkDay: h.isWorkDay }))}
        typeNames={typeNames}
        today={today}
        min={min}
        max={max}
        initialMonth={month}
        isAdmin={isAdmin}
      />
    </div>
  )
}
