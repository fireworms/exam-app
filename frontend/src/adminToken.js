// 관리자 토큰 (관리자 페이지 잠금 해제 시 서버가 발급 — backend/admin_auth.py)
// sessionStorage라 탭을 닫으면 사라진다. 실제 차단은 서버의 admin_only, 여기선 UI 표시용.
const KEY = '_adm'

export const getAdminToken = () => {
  try {
    const v = sessionStorage.getItem(KEY)
    return v && v !== '1' ? v : null   // '1' = 토큰 도입 전 값
  } catch { return null }
}
export const setAdminToken = (t) => { try { sessionStorage.setItem(KEY, t) } catch {} }
export const clearAdminToken = () => { try { sessionStorage.removeItem(KEY) } catch {} }
export const isAdminUnlocked = () => !!getAdminToken()
