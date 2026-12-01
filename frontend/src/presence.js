// 현재 접속자 — Supabase Realtime Presence (DB 테이블·하트비트 없이 소켓 연결 기준).
// 앱을 열어둔 로그인 사용자(게스트 포함)는 'online' 채널에 user_id 키로 참가한다.
// 페이로드는 anon 키로 누구나 구독할 수 있으므로 이메일 같은 개인정보는 싣지 않는다
// (관리자 화면이 /api/admin/users로 이메일을 따로 조회).
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const TOPIC = 'online'
const since = new Date().toISOString()   // 이 탭이 열린 시각
const device = /Mobi|Android|iPhone/i.test(navigator.userAgent) ? 'mobile' : 'pc'

let channel = null
let channelUid = null
let meta = null
let state = {}
const listeners = new Set()

function emit() {
  state = channel ? channel.presenceState() : {}
  listeners.forEach(fn => fn(state))
}

function join(user) {
  channelUid = user.id
  channel = supabase.channel(TOPIC, { config: { presence: { key: user.id } } })
  channel
    .on('presence', { event: 'sync' }, emit)
    .subscribe(status => { if (status === 'SUBSCRIBED' && meta) channel.track(meta) })
}

function leave() {
  if (channel) supabase.removeChannel(channel)
  channel = null; channelUid = null
  emit()
}

async function sync(session, path) {
  if (!session) { leave(); return }
  meta = { anon: !!session.user.is_anonymous, path: path ?? meta?.path ?? '/', since, device }
  if (channel && channelUid !== session.user.id) leave()   // 다른 계정으로 바뀜
  if (!channel) join(session.user)
  else if (channel.state === 'joined') channel.track(meta)
}

supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT') leave()
  else if (['SIGNED_IN', 'USER_UPDATED'].includes(event) && channel) sync(session)
})

/** Layout에서 호출 — 로그인 상태면 접속자로 등록하고 현재 경로를 갱신한다. */
export function usePresenceTracker(pathname) {
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => sync(session, pathname))
  }, [pathname])
}

/** 접속자 목록 — [{ uid, anon, device, path, since, tabs }] (최근 접속순) */
export function useOnlineUsers() {
  const [s, setS] = useState(state)
  useEffect(() => {
    listeners.add(setS)
    setS(channel ? channel.presenceState() : {})
    return () => listeners.delete(setS)
  }, [])
  return Object.entries(s).map(([uid, metas]) => {
    const latest = metas.reduce((a, b) => (a.since > b.since ? a : b))
    return {
      uid, anon: latest.anon, device: latest.device, path: latest.path,
      since: metas.reduce((a, b) => (a.since < b.since ? a : b)).since,
      tabs: metas.length,
    }
  }).sort((a, b) => b.since.localeCompare(a.since))
}
