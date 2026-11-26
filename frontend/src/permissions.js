// 게스트(익명 로그인)/회원 역할별 기능 권한 — 서버 /api/permissions 결과를 모듈 단위로 캐시.
// UI 숨김용일 뿐, 실제 차단은 백엔드(permissions.py)가 한다.
import { useEffect, useState } from 'react'
import axios from './axios'
import API from './api'
import { supabase } from './supabase'

let resolved = null   // { role: 'guest'|'member', features: { key: bool } }
let pending = null
const listeners = new Set()

async function load() {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return null
  if (session.user?.is_anonymous) {
    // 가입 인증 메일을 눌렀으면 서버에선 이미 회원 — 토큰을 갱신해야 is_anonymous 클레임이 바뀐다
    const { data } = await supabase.auth.getUser()
    if (data?.user && !data.user.is_anonymous) await supabase.auth.refreshSession()
  }
  const { data } = await axios.get(`${API}/permissions`)
  return data
}

export function refreshPermissions() {
  pending = load()
    .then(p => { resolved = p; listeners.forEach(fn => fn(p)); return p })
    .catch(() => resolved)
    .finally(() => { pending = null })
  return pending
}

supabase.auth.onAuthStateChange(event => {
  if (['SIGNED_IN', 'SIGNED_OUT', 'USER_UPDATED'].includes(event)) {
    resolved = null
    if (event !== 'SIGNED_OUT') refreshPermissions()
  }
})

// { loaded, role, isGuest, can(feature) } — 로드 전 can()은 false (게스트에게 버튼이 깜빡 보이지 않게)
export function usePermissions() {
  const [perm, setPerm] = useState(resolved)
  useEffect(() => {
    listeners.add(setPerm)
    if (!resolved && !pending) refreshPermissions()
    else if (resolved) setPerm(resolved)
    return () => listeners.delete(setPerm)
  }, [])
  return {
    loaded: !!perm,
    role: perm?.role,
    isGuest: perm?.role === 'guest',
    can: f => !!perm?.features?.[f],
  }
}

// 게스트 → 회원 전환. 같은 user_id가 정식 계정이 되므로 기록이 그대로 이어진다.
// 1) 서버가 익명 유저에 비밀번호 설정  2) Supabase 공식 updateUser({email}) → 인증 메일
export async function upgradeGuest(email, password) {
  await axios.post(`${API}/auth/guest-password`, { password })
  const { error } = await supabase.auth.updateUser(
    { email },
    { emailRedirectTo: `${window.location.origin}/` },
  )
  if (error) {
    const msg = (error.message || '').toLowerCase()
    if (error.code === 'email_exists' || msg.includes('already')) {
      throw new Error('이미 가입된 이메일이에요. 다른 이메일을 쓰거나 로그인해주세요 (로그인하면 게스트 기록은 이어지지 않아요).')
    }
    throw new Error(error.message || '가입에 실패했어요')
  }
}

export async function startGuest() {
  const { error } = await supabase.auth.signInAnonymously()
  if (error) {
    throw new Error(error.code === 'anonymous_provider_disabled'
      ? '게스트 모드가 아직 꺼져 있어요' : (error.message || '게스트 시작에 실패했어요'))
  }
}
