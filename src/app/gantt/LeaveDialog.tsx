"use client"

import { useEffect, useTransition } from "react"
import { useRouter } from "next/navigation"
import toast from "react-hot-toast"
import { reviewLeave, adminCancelLeave } from "@/app/actions/leave"
import { formatTaipeiDate } from "@/lib/date-format"
import { dayMs, type GanttLeave } from "@/lib/gantt"
import { partsLabel } from "@/lib/leave-period"

// 點色塊打開：指定審核者可核准／駁回待審單；admin 可銷假。兩者皆可時同時顯示。
export function LeaveDialog({ leave, userName, isAdmin, onClose }: {
  leave: GanttLeave
  userName: string
  isAdmin: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const start = new Date(dayMs(leave.start))
  const end = new Date(dayMs(leave.end))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const run = (action: () => Promise<{ success?: boolean } | undefined | void>, done: string, failed: string) =>
    startTransition(async () => {
      try {
        const res = await action()
        if (res?.success) toast.success(done)
        router.refresh()
        onClose()
      } catch (err) {
        toast.error((err as Error).message || failed)
      }
    })

  const review = (status: "APPROVED" | "REJECTED") =>
    run(() => reviewLeave(leave.id, status), `假單已${status === "APPROVED" ? "核准" : "駁回"}`, "更新失敗")

  // admin 銷假：刪附件、不發任何通知；破壞性操作，需二次確認
  const cancel = () => {
    if (!confirm("確定要銷假嗎？將一併刪除此假單的附件，且不會發送任何通知。")) return
    run(() => adminCancelLeave(leave.id), "已銷假", "銷假失敗")
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/30 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="gantt-leave-title"
        className="bg-white rounded-lg shadow-xl border border-gray-100 p-5 max-w-sm w-full flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="gantt-leave-title" className="text-lg font-medium text-gray-900">假單 - {userName}</h3>
        <div className="text-sm text-gray-600 bg-gray-50 p-3 rounded-md border border-gray-100">
          <p className="mb-1"><strong>假別：</strong>{leave.typeName} ({partsLabel(start, end, leave)})</p>
          <p className="mb-1"><strong>期間：</strong>{formatTaipeiDate(start)} ~ {formatTaipeiDate(end)}</p>
          <p><strong>天數：</strong>{leave.durationDays} 天</p>
          {leave.reason && <p className="mt-2 text-gray-500 italic">{`"${leave.reason}"`}</p>}
        </div>

        <div className="flex gap-3 items-center mt-2 flex-wrap">
          {/* admin 限定，靠左、紅色，與右側審核動作區隔 */}
          {isAdmin && (
            <button
              onClick={cancel}
              disabled={busy}
              className="px-4 py-2 border border-[#C48F8B] text-[#a36863] rounded-md text-sm hover:bg-[#C48F8B]/10 transition font-medium disabled:opacity-50"
            >
              銷假
            </button>
          )}
          <div className="flex gap-3 justify-end ml-auto">
            <button autoFocus onClick={onClose} className="px-4 py-2 text-gray-500 hover:bg-gray-100 rounded-md text-sm transition font-medium">
              關閉
            </button>
            {leave.canReview && (
              <>
                <button
                  onClick={() => review("REJECTED")}
                  disabled={busy}
                  className="px-4 py-2 bg-[#C48F8B] text-white rounded-md text-sm hover:bg-[#b0807c] transition font-medium shadow-sm disabled:opacity-50"
                >
                  駁回
                </button>
                <button
                  onClick={() => review("APPROVED")}
                  disabled={busy}
                  className="px-4 py-2 bg-[#7A9A8A] text-white rounded-md text-sm hover:bg-[#6c8879] transition font-medium shadow-sm disabled:opacity-50"
                >
                  核准
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
