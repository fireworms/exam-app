// 관리자 '접속자' 탭 — 지금 앱을 열어둔 사용자 (Realtime Presence, presence.js)
import { useEffect, useState } from 'react'
import axios from '../axios'
import API from '../api'
import { useOnlineUsers } from '../presence'
import { supabase } from '../supabase'

function ago(iso) {
  const m = Math.floor((Date.now() - new Date(iso)) / 60000)
  if (m < 1) return '방금'
  if (m < 60) return `${m}분`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h}시간 ${m % 60}분` : `${Math.floor(h / 24)}일`
}

export default function OnlineUsers() {
  const users = useOnlineUsers()
  const [info, setInfo] = useState({})   // uid → { email, is_anonymous } | null
  const [me, setMe] = useState(null)
  const [, tick] = useState(0)

  useEffect(() => { supabase.auth.getSession().then(({ data }) => setMe(data.session?.user.id)) }, [])
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30000); return () => clearInterval(t) }, [])

  const missing = users.map(u => u.uid).filter(uid => !(uid in info))
  const key = missing.join(',')
  useEffect(() => {
    if (!key) return
    axios.get(`${API}/admin/users`, { params: { ids: key } })
      .then(({ data }) => setInfo(prev => ({ ...prev, ...data })))
      .catch(() => {})
  }, [key])

  const guests = users.filter(u => u.anon).length
  const th = { textAlign: 'left', padding: '8px 10px', fontSize: 12, color: 'var(--text2)', fontWeight: 600, borderBottom: '1px solid var(--border)' }
  const td = { padding: '10px', fontSize: 13, borderBottom: '1px solid var(--border)', verticalAlign: 'top' }

  return (
    <div>
      <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: 0, marginBottom: 16 }}>
        지금 앱을 열어둔 사용자 <b style={{ color: 'var(--text)' }}>{users.length}명</b>
        {guests > 0 && ` (게스트 ${guests})`} · 실시간 갱신
      </p>
      {users.length === 0 ? (
        <div style={{ color: 'var(--text2)', fontSize: 14, padding: 24, textAlign: 'center' }}>연결 중...</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <th style={th}>사용자</th><th style={th}>보는 화면</th><th style={th}>접속</th>
            </tr></thead>
            <tbody>
              {users.map(u => {
                const i = info[u.uid]
                return (
                  <tr key={u.uid}>
                    <td style={td}>
                      <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>
                        {u.anon ? '게스트' : (i?.email || '…')}
                        {u.uid === me && <span style={{ color: 'var(--accent)', fontWeight: 400 }}> (나)</span>}
                      </div>
                      <div style={{ color: 'var(--text2)', fontSize: 11, marginTop: 2 }}>
                        {u.uid.slice(0, 8)} · {u.device === 'mobile' ? '📱' : '💻'}{u.tabs > 1 && ` 탭 ${u.tabs}개`}
                      </div>
                    </td>
                    <td style={{ ...td, fontFamily: 'monospace', fontSize: 12 }}>{u.path}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap', color: 'var(--text2)' }}>{ago(u.since)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
