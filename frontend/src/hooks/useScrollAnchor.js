import { useRef, useLayoutEffect, useCallback } from 'react'

// 아코디언 등에서 위쪽 항목이 접히며 클릭한 요소가 화면 위로 밀려 올라가는 것을 막는다.
// anchor(el)을 상태 변경 직전에 호출하면, 다음 렌더 직후(페인트 전) el의 화면상 위치가
// 클릭 당시와 같아지도록 스크롤을 보정한다.
export function useScrollAnchor() {
  const pending = useRef(null)

  useLayoutEffect(() => {
    const p = pending.current
    if (!p) return
    pending.current = null
    if (!p.el.isConnected) return
    const delta = p.el.getBoundingClientRect().top - p.top
    if (delta) window.scrollBy(0, delta)
  })

  return useCallback(el => {
    pending.current = { el, top: el.getBoundingClientRect().top }
  }, [])
}
