import { useRef, useLayoutEffect, useCallback } from 'react'

const MARGIN = 16

// 아코디언 등에서 위쪽 항목이 접히며 클릭한 요소가 화면 위로 밀려 올라가는 것을 막는다.
// anchor(el)을 상태 변경 직전에 호출하면, 다음 렌더 직후(페인트 전) el의 화면상 위치가
// 클릭 당시와 같아지도록 스크롤을 보정한다.
// anchor(el, revealEl)이면 이어서 revealEl(펼쳐진 카드)이 화면 아래로 잘릴 때 부드럽게
// 올려 보여준다 — 단 revealEl의 윗부분이 화면 위로 넘어가지 않는 만큼만.
export function useScrollAnchor() {
  const pending = useRef(null)

  useLayoutEffect(() => {
    const p = pending.current
    if (!p) return
    pending.current = null
    if (!p.el.isConnected) return
    const delta = p.el.getBoundingClientRect().top - p.top
    if (delta) window.scrollBy(0, delta)

    const r = p.revealEl?.isConnected && p.revealEl.getBoundingClientRect()
    if (!r) return
    const overflow = r.bottom - (window.innerHeight - MARGIN)
    const room = r.top - MARGIN
    const dy = Math.min(overflow, room)
    if (dy > 0) window.scrollBy({ top: dy, behavior: 'smooth' })
  })

  return useCallback((el, revealEl = null) => {
    pending.current = { el, revealEl, top: el.getBoundingClientRect().top }
  }, [])
}
