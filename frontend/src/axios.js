import axios from 'axios'
import { supabase } from './supabase'
import { getAdminToken, clearAdminToken } from './adminToken'

const instance = axios.create()

let currentToken = null

// getSession() 완료 전에 API 요청이 나가지 않도록 Promise로 대기
const tokenReady = supabase.auth.getSession().then(({ data: { session } }) => {
  currentToken = session?.access_token || null
})

// 토큰 변경 시 캐시 업데이트
supabase.auth.onAuthStateChange((event, session) => {
  currentToken = session?.access_token || null
  if (event === 'SIGNED_OUT') {
    clearAdminToken()  // 로그아웃/만료 시 관리자 잠금 해제
  }
  // /agent는 자체 로그인 폼이 있다 (:8009엔 /login이 쓰는 /api가 없음)
  if (!session && !['/login', '/reset-password', '/agent'].some(p => window.location.pathname.startsWith(p))) {
    window.location.href = '/login'
  }
})

instance.interceptors.request.use(async config => {
  await tokenReady
  if (currentToken) {
    config.headers.Authorization = `Bearer ${currentToken}`
  }
  const adm = getAdminToken()   // 관리자 잠금 해제 시 받은 토큰 (admin_auth.py)
  if (adm) config.headers['X-Admin-Token'] = adm
  return config
})

instance.interceptors.response.use(
  res => res,
  err => {
    // 관리자 토큰 만료·무효(비번 변경 등) → 잠금 화면으로
    if (err.response?.status === 403 && err.response.data?.detail?.startsWith?.('관리자 인증')) {
      clearAdminToken()
      if (window.location.pathname.startsWith('/admin')) window.location.reload()
    }
    return Promise.reject(err)
  }
)

export default instance
