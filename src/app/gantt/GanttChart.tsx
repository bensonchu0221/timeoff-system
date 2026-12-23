"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { flushSync } from "react-dom"
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react"
import {
  DAY_MS, addMonths, dayKey, dayMs, halfDayShape, headcountByDay, isOffDay, leaveColor, partsAt, workingRuns,
  type GanttHoliday, type GanttLeave, type Run,
} from "@/lib/gantt"
import { partsLabel } from "@/lib/leave-period"
import { LeaveDialog } from "./LeaveDialog"
import s from "./gantt.module.css"

// 尺寸與 gantt.module.css 對應
const CELL = 40
const NAME_COL = 88
const BLOCK_H = 36
const BLOCK_MARGIN = 1
// 距離邊緣幾天內就接上下一個月
const EDGE_DAYS = 14
const WEEKDAYS = "日一二三四五六"
// 公司代號 → 顯示名稱
const COMPANY_LABELS: Record<string, string> = { POPIN: "博英", BROADCIEL: "鉑芯" }

type GanttUser = { id: string; name: string; company: string | null; department: string }

const monthText = (ms: number) => `${new Date(ms).getUTCFullYear()} 年 ${new Date(ms).getUTCMonth() + 1} 月`
const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ")
const toggled = <T,>(set: Set<T>, v: T) => {
  const next = new Set(set)
  if (!next.delete(v)) next.add(v)
  return next
}

export function GanttChart({ users, leaves, holidays, typeNames, today, min, max, initialMonth, isAdmin }: {
  users: GanttUser[]
  leaves: GanttLeave[]
  holidays: GanttHoliday[]
  typeNames: string[]
  today: string // YYYY-MM-DD（台北）
  min: number // 可瀏覽範圍 [min, max)
  max: number
  initialMonth: string | null // ?month=YYYY-MM
  isAdmin: boolean
}) {
  const todayMs = dayMs(today)
  const clamp = useCallback((ms: number) => Math.min(Math.max(ms, min), max), [min, max])
  const startMonth = Math.min(clamp(initialMonth ? dayMs(`${initialMonth}-01`) : addMonths(todayMs, 0)), addMonths(max, -1))

  // 目前畫出來的範圍 [from, to)，以月為單位，捲到邊緣再往外接
  const [range, setRange] = useState(() => ({ from: clamp(addMonths(startMonth, -1)), to: clamp(addMonths(startMonth, 2)) }))
  const rangeRef = useRef(range)
  const [month, setMonth] = useState(startMonth) // 標題顯示的月份，跟著捲動位置走
  const scrollRef = useRef<HTMLDivElement>(null)
  const anim = useRef(0)
  const goal = useRef<number | null>(null) // 連按上下個月時，以上一次的目標月份累加

  const [company, setCompany] = useState("")
  const [dept, setDept] = useState("")
  const [types, setTypes] = useState<Set<string>>(new Set())
  const [marked, setMarked] = useState<Set<string>>(new Set()) // 點人名標色，重新整理即清除
  const [openId, setOpenId] = useState<string | null>(null)
  const closeDialog = useCallback(() => setOpenId(null), [])
  const hasFilter = company !== "" || dept !== "" || types.size > 0

  const xOf = (ms: number) => ((ms - rangeRef.current.from) / DAY_MS) * CELL

  // 擴大範圍；往左接時同步補回等量的捲動距離，畫面才不會跳
  const grow = useCallback((from: number, to: number) => {
    const cur = rangeRef.current
    const next = { from: clamp(Math.min(from, cur.from)), to: clamp(Math.max(to, cur.to)) }
    if (next.from === cur.from && next.to === cur.to) return
    const el = scrollRef.current!
    const left = el.scrollLeft
    rangeRef.current = next
    flushSync(() => setRange(next))
    if (next.from !== cur.from) el.scrollLeft = left + ((cur.from - next.from) / DAY_MS) * CELL
  }, [clamp])

  const visibleMonth = useCallback(() => {
    const el = scrollRef.current!
    const probe = el.scrollLeft + Math.min((el.clientWidth - NAME_COL) / 3, 320)
    const { from, to } = rangeRef.current
    return addMonths(Math.min(from + Math.floor(probe / CELL) * DAY_MS, to - DAY_MS), 0)
  }, [])

  const stopGlide = useCallback(() => {
    cancelAnimationFrame(anim.current)
    anim.current = 0
    goal.current = null
  }, [])

  const centerOffset = () => (scrollRef.current!.clientWidth - NAME_COL - CELL) / 2

  const glideTo = (ms: number, center = false) => {
    grow(addMonths(ms, -1), addMonths(ms, 3))
    cancelAnimationFrame(anim.current)
    const el = scrollRef.current!
    const start = el.scrollLeft
    const target = Math.max(0, xOf(ms) - (center ? centerOffset() : 0))
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420
    const t0 = performance.now()
    const step = (now: number) => {
      const k = duration ? Math.min(Math.max(now - t0, 0) / duration, 1) : 1
      el.scrollLeft = start + (target - start) * (1 - (1 - k) ** 3)
      if (k < 1) { anim.current = requestAnimationFrame(step); return }
      stopGlide()
      setMonth(visibleMonth())
    }
    anim.current = requestAnimationFrame(step)
  }

  const moveMonth = (n: number) => {
    const next = addMonths(goal.current ?? visibleMonth(), n)
    if (next < min || next >= max) return
    goal.current = next
    glideTo(next)
  }

  // 初始位置：有指定月份就對齊 1 號，否則把今天放在可視區域正中央
  useLayoutEffect(() => {
    const el = scrollRef.current!
    el.scrollLeft = initialMonth ? xOf(startMonth) : xOf(todayMs) - centerOffset()
    // 只在第一次進頁面時定位；之後審核、篩選造成的重繪都不動捲動位置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 捲動接月份 + 滑鼠拖曳（觸控與觸控板用瀏覽器原生捲動）
  useEffect(() => {
    const el = scrollRef.current!
    let last: { x: number; y: number } | null = null
    let moved = 0

    const onScroll = () => {
      if (!anim.current) {
        const { from, to } = rangeRef.current
        if (el.scrollLeft < EDGE_DAYS * CELL) grow(addMonths(from, -1), to)
        if (el.scrollLeft + el.clientWidth > el.scrollWidth - EDGE_DAYS * CELL) grow(rangeRef.current.from, addMonths(to, 1))
      }
      setMonth(visibleMonth())
    }
    const onDown = (e: PointerEvent) => {
      moved = 0
      stopGlide()
      if (e.pointerType === "mouse" && e.button === 0) last = { x: e.clientX, y: e.clientY }
    }
    const onMove = (e: PointerEvent) => {
      if (!last) return
      const dx = e.clientX - last.x
      const dy = e.clientY - last.y
      moved += Math.abs(dx) + Math.abs(dy)
      // 移動超過 4px 才算拖曳，避免蓋掉點擊
      if (moved > 4 && !el.hasPointerCapture(e.pointerId)) {
        el.setPointerCapture(e.pointerId)
        el.classList.add(s.dragging)
      }
      el.scrollLeft -= dx
      el.scrollTop -= dy
      last = { x: e.clientX, y: e.clientY }
    }
    const onUp = () => {
      last = null
      el.classList.remove(s.dragging)
    }
    // 拖曳放開時不要觸發色塊或人名的點擊
    const onClick = (e: MouseEvent) => {
      if (moved > 4) { e.stopPropagation(); e.preventDefault() }
      moved = 0
    }

    el.addEventListener("scroll", onScroll)
    el.addEventListener("wheel", stopGlide, { passive: true })
    el.addEventListener("pointerdown", onDown)
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
    el.addEventListener("click", onClick, true)
    return () => {
      cancelAnimationFrame(anim.current)
      el.removeEventListener("scroll", onScroll)
      el.removeEventListener("wheel", stopGlide)
      el.removeEventListener("pointerdown", onDown)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      el.removeEventListener("click", onClick, true)
    }
  }, [grow, stopGlide, visibleMonth])

  const holidayMap = useMemo(() => new Map(holidays.map((h) => [h.date, h])), [holidays])
  const isOff = useCallback((ms: number) => isOffDay(ms, holidayMap), [holidayMap])

  const companies = [...new Set(users.map((u) => u.company).filter((c): c is string => !!c))]
  const departments = [...new Set(users.map((u) => u.department))]

  // 公司、部門篩人；假別只篩色塊，名單維持不變（否則邊捲動名單會邊變）
  const shownUsers = users.filter((u) => (!company || u.company === company) && (!dept || u.department === dept))
  const shownIds = new Set(shownUsers.map((u) => u.id))
  const shownLeaves = leaves.filter((l) =>
    shownIds.has(l.userId) && (types.size === 0 || types.has(l.typeName)) && dayMs(l.end) >= range.from && dayMs(l.start) < range.to)
  const headcount = headcountByDay(shownLeaves, isOff)

  const days: { ms: number; cls: string; title?: string }[] = []
  for (let ms = range.from; ms < range.to; ms += DAY_MS) {
    const h = holidayMap.get(dayKey(ms))
    days.push({
      ms,
      cls: cx(h && !h.isWorkDay && ![0, 6].includes(new Date(ms).getUTCDay()) ? s.holiday : isOff(ms) && s.off, ms === todayMs && s.today),
      title: h ? (h.isWorkDay ? "補班" : h.name) : undefined,
    })
  }
  const months: number[] = []
  for (let m = range.from; m < range.to; m = addMonths(m, 1)) months.push(m)

  const left = (ms: number) => ((ms - range.from) / DAY_MS) * CELL
  const opened = openId ? leaves.find((l) => l.id === openId) : undefined

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg shadow-sm border border-gray-200">
        <div className="flex items-center gap-x-4 gap-y-2 flex-wrap px-4 py-3">
          <div className="flex items-center gap-1">
            <NavButton label="上個月" disabled={month <= min} onClick={() => moveMonth(-1)}><ChevronLeft className="w-5 h-5" /></NavButton>
            <div className="min-w-[8.5rem] text-center text-lg font-semibold text-gray-900 tabular-nums" aria-live="polite">{monthText(month)}</div>
            <NavButton label="下個月" disabled={addMonths(month, 1) >= max} onClick={() => moveMonth(1)}><ChevronRight className="w-5 h-5" /></NavButton>
          </div>
          <button
            type="button"
            onClick={() => { goal.current = null; glideTo(todayMs, true) }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-[var(--brand-primary)] rounded-md border border-[var(--brand-primary)]/30 hover:bg-[var(--brand-primary)]/5 transition"
          >
            <Calendar className="w-4 h-4" />
            回今天
          </button>
          <StatusKey />
        </div>

        <div className="border-t border-gray-100 px-4 py-3 flex items-center gap-2 flex-wrap">
          <select value={company} onChange={(e) => setCompany(e.target.value)} aria-label="公司"
            className="px-2.5 py-1.5 border border-gray-200 rounded-md text-sm bg-white hover:bg-gray-50">
            <option value="">所有公司</option>
            {companies.map((c) => <option key={c} value={c}>{COMPANY_LABELS[c] ?? c}</option>)}
          </select>
          <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="部門"
            className="px-2.5 py-1.5 border border-gray-200 rounded-md text-sm bg-white hover:bg-gray-50">
            <option value="">所有部門</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          {typeNames.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={types.has(name)}
              onClick={() => setTypes((prev) => toggled(prev, name))}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[13px] text-gray-800 border transition ${
                types.has(name) ? "border-gray-400 bg-gray-100" : "border-transparent hover:bg-gray-100"
              }`}
            >
              <span className="w-3.5 h-3.5 rounded-[3px]" style={{ background: leaveColor(name) }} />
              {name}
            </button>
          ))}
          {(hasFilter || marked.size > 0) && (
            <div className="flex items-center gap-1 ml-auto">
              {marked.size > 0 && <ClearButton onClick={() => setMarked(new Set())}>清除標色（{marked.size}）</ClearButton>}
              {hasFilter && <ClearButton onClick={() => { setCompany(""); setDept(""); setTypes(new Set()) }}>清除篩選</ClearButton>}
            </div>
          )}
        </div>
      </div>

      <div className={s.frame}>
        {/* 半天待審核的斜線底紋（SVG 圖形用；整天的用 CSS 漸層） */}
        <svg width="0" height="0" className="absolute" aria-hidden="true">
          <defs>
            {typeNames.map((name, i) => (
              <pattern key={name} id={`gantt-hatch-${i}`} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="10" height="10" fill="#fff" />
                <rect width="5" height="10" style={{ fill: `color-mix(in srgb, ${leaveColor(name)} 32%, #fff)` }} />
              </pattern>
            ))}
          </defs>
        </svg>
        <div ref={scrollRef} className={s.scroll} tabIndex={0} role="region" aria-label="團隊請假甘特圖">
          <div style={{ width: NAME_COL + days.length * CELL }}>
            <div className={s.head}>
              <div className={s.line}>
                <div className={s.corner}>成員</div>
                {months.map((m) => (
                  <div key={m} className={s.month} style={{ width: ((addMonths(m, 1) - m) / DAY_MS) * CELL }}><span>{monthText(m)}</span></div>
                ))}
              </div>
              <div className={s.line}>
                <div className={s.corner} />
                {days.map((d) => (
                  <div key={d.ms} className={cx(s.day, d.cls)} title={d.title}>
                    <b>{new Date(d.ms).getUTCDate()}</b>
                    <small>{WEEKDAYS[new Date(d.ms).getUTCDay()]}</small>
                  </div>
                ))}
              </div>
              <div className={s.counts}>
                <div className={s.corner}>請假人數</div>
                {days.map((d) => {
                  const n = headcount.get(d.ms) ?? 0
                  return <i key={d.ms} style={n ? { background: `color-mix(in srgb, #66706f ${Math.min(n * 9, 42)}%, #fff)` } : undefined}>{n || ""}</i>
                })}
              </div>
            </div>

            <div className={s.body}>
              <div className={s.cols}>{days.map((d) => <i key={d.ms} className={d.cls} />)}</div>
              {shownUsers.length === 0 && <div className={s.empty}>無符合篩選條件的成員</div>}
              {shownUsers.map((u) => (
                <div key={u.id} className={cx(s.row, marked.has(u.id) && s.marked)}>
                  <button
                    type="button"
                    className={s.name}
                    aria-pressed={marked.has(u.id)}
                    title={marked.has(u.id) ? "取消標色" : "標色這一列"}
                    onClick={() => setMarked((prev) => toggled(prev, u.id))}
                  >
                    <b>{u.name}</b>
                    <small>{u.department}</small>
                  </button>
                  <div className={s.lane}>
                    {shownLeaves.filter((l) => l.userId === u.id).map((l) => (
                      <LeaveBlocks
                        key={l.id}
                        leave={l}
                        runs={workingRuns(l, isOff)}
                        left={left}
                        hatch={`url(#gantt-hatch-${typeNames.indexOf(l.typeName)})`}
                        onOpen={l.canReview || isAdmin ? () => setOpenId(l.id) : undefined}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {opened && (
        <LeaveDialog
          leave={opened}
          userName={users.find((u) => u.id === opened.userId)?.name ?? ""}
          isAdmin={isAdmin}
          onClose={closeDialog}
        />
      )}
    </div>
  )
}

// 一張假單：每段連續工作日一個色塊，中間的休假日用淡色帶連起來
function LeaveBlocks({ leave, runs, left, hatch, onOpen }: {
  leave: GanttLeave
  runs: Run[]
  left: (ms: number) => number
  hatch: string
  onOpen?: () => void
}) {
  const pending = leave.status === "PENDING"
  const color = { "--c": leaveColor(leave.typeName) } as CSSProperties
  const period = leave.start === leave.end ? leave.start : `${leave.start} ~ ${leave.end}`
  const parts = partsLabel(new Date(dayMs(leave.start)), new Date(dayMs(leave.end)), leave)
  const title = `${leave.typeName}（${parts}） ${period} ${pending ? "待審核" : "已核准"}`

  return runs.map((run, i) => {
    const width = ((run.to - run.from) / DAY_MS + 1) * CELL - BLOCK_MARGIN * 2
    const { startsPm, endsAm } = partsAt(leave, run)
    const half = startsPm || endsAm
    const label = width > CELL ? leave.typeName : leave.typeName[0]
    const shape = half ? halfDayShape(width, BLOCK_H, CELL - BLOCK_MARGIN * 2, startsPm, endsAm, pending ? 0.75 : 0) : null
    const content = shape ? (
      <svg aria-hidden="true">
        <path d={shape.path} fill={pending ? hatch : "var(--c)"} stroke={pending ? "var(--c)" : "none"} strokeWidth="1.5" />
        <text x={shape.textX} y={shape.textY}>{label}</text>
      </svg>
    ) : <span>{label}</span>
    const className = cx(s.block, pending && s.pending, half && s.half, onOpen && s.clickable)
    const style = { ...color, left: left(run.from) + BLOCK_MARGIN, width }
    const gapFrom = i > 0 ? left(runs[i - 1].to) + CELL - BLOCK_MARGIN : 0

    return (
      <div key={run.from} className="contents">
        {i > 0 && <div className={cx(s.link, pending && s.pending)} style={{ ...color, left: gapFrom, width: left(run.from) + BLOCK_MARGIN - gapFrom }} />}
        {onOpen
          ? <button type="button" className={className} style={style} title={title} aria-label={title} onClick={onOpen}>{content}</button>
          : <div className={className} style={style} title={title}>{content}</div>}
      </div>
    )
  })
}

function NavButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="p-2 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800 transition disabled:opacity-30 disabled:pointer-events-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-primary)]"
    >
      {children}
    </button>
  )
}

function ClearButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-1 px-2.5 py-1.5 text-sm text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/5 rounded-md transition">
      <X className="w-4 h-4" />
      {children}
    </button>
  )
}

function StatusKey() {
  const items: [string, React.ReactNode][] = [
    ["已核准", <rect key="a" width="24" height="16" rx="3" fill="#6b7373" />],
    ["待審核", <g key="b"><rect x=".75" y=".75" width="22.5" height="14.5" rx="3" fill="#fff" stroke="#6b7373" strokeWidth="1.5" /><path d="M5 14 15 2M11 14 21 2" stroke="#b5bcbc" strokeWidth="3" /></g>],
    ["上午", <path key="c" d="M2 0H23L0 15V2Q0 0 2 0Z" fill="#6b7373" />],
    ["下午", <path key="d" d="M24 1V14Q24 16 22 16H1Z" fill="#6b7373" />],
  ]
  return (
    <div className="flex items-center gap-3.5 text-[13px] text-gray-600">
      {items.map(([label, icon]) => (
        <span key={label} className="flex items-center gap-1.5">
          <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden="true">{icon}</svg>
          {label}
        </span>
      ))}
    </div>
  )
}
