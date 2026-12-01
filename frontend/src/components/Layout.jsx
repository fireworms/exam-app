import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { supabase } from '../supabase'
import { usePermissions } from '../permissions'
import { usePresenceTracker } from '../presence'
import { clearAdminToken } from '../adminToken'

const links = [
  { to: '/', label: '홈', icon: '⌂', end: true },
  { to: '/wrong-notes', label: '오답노트', icon: '✗', feature: 'wrong_notes' },
  { to: '/scraps', label: '스크랩', icon: '★', feature: 'scraps' },
  { to: '/vocab', label: '단어장', icon: '📖', feature: 'vocab' },
  { to: '/stats', label: '통계', icon: '📊', feature: 'stats' },
  { to: '/settings', label: '설정', icon: '⚙' },
  { to: '/admin', label: '관리자', icon: '🔐', memberOnly: true },
]

// 경로 → 필요한 권한 (링크 숨김과 별개로 URL 직접 진입도 막는다)
const ROUTE_GATES = [
  ['/wrong-notes', 'wrong_notes'], ['/scraps', 'scraps'], ['/vocab', 'vocab'],
  ['/stats', 'stats'], ['/session/', 'stats'], ['/admin', null], ['/edit/', null],
]

export default function Layout() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { loaded, isGuest, can } = usePermissions()
  usePresenceTracker(pathname)
  const visibleLinks = links.filter(l =>
    !loaded ? !l.feature && !l.memberOnly : (l.feature ? can(l.feature) : !(l.memberOnly && isGuest)))
  const gate = ROUTE_GATES.find(([p]) => pathname.startsWith(p))
  const blocked = loaded && gate && (gate[1] ? !can(gate[1]) : isGuest)

  async function logout() {
    if (isGuest && !window.confirm('게스트로 나가면 지금까지 기록을 다시 찾을 수 없어요. 가입하면 기록이 유지돼요. 나갈까요?')) return
    await supabase.auth.signOut()
    localStorage.removeItem('exam_user')
    clearAdminToken()  // 관리자 잠금 해제 (다음 로그인 시 비번 재입력)
    navigate('/login')
  }

  return (
    <div className="layout">
      {/* 데스크탑 사이드바 */}
      <nav className="sidebar">
        <div className="logo">
          <span className="logo-icon">合</span>
          <span className="logo-text">공시문제집</span>
        </div>
        <ul className="nav-links">
          {visibleLinks.map(({ to, label, icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              >
                <span className="nav-icon">{icon}</span>
                <span>{label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
        <button onClick={logout} style={{marginTop:'auto',padding:'8px 12px',borderRadius:8,border:'1px solid var(--border)',background:'transparent',color:'var(--text2)',cursor:'pointer',fontSize:13}}>로그아웃</button>
      </nav>

      {/* 모바일 상단 헤더 */}
      <header className="mobile-header">
        <span className="logo-icon">合</span>
        <span className="logo-text">공시문제집</span>
      </header>

      <main className="content">
        {isGuest && (
          <div className="guest-banner">
            <span>👤 게스트 모드 — 가입하면 지금 기록이 그대로 유지돼요</span>
            <button onClick={() => navigate('/login?mode=signup')}>가입하기</button>
          </div>
        )}
        {blocked ? (
          <div style={{ padding: '80px 16px', textAlign: 'center', color: 'var(--text2)' }}>
            <div style={{ fontSize: 36, marginBottom: 12 }}>🔒</div>
            {isGuest ? '회원가입 후 이용할 수 있어요' : '현재 사용할 수 없는 기능이에요'}
          </div>
        ) : <Outlet />}
      </main>

      {/* 모바일 하단 탭바 */}
      <nav className="tab-bar">
        {visibleLinks.map(({ to, label, icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => `tab-item ${isActive ? 'active' : ''}`}
          >
            <span className="tab-icon">{icon}</span>
            <span className="tab-label">{label}</span>
          </NavLink>
        ))}
      </nav>

      <style>{`
        /* ── 공통 ── */
        .layout {
          display: flex;
          min-height: 100vh;
        }

        /* ── 데스크탑 사이드바 ── */
        .sidebar {
          width: 220px;
          background: var(--bg2);
          border-right: 1px solid var(--border);
          padding: 28px 16px;
          display: flex;
          flex-direction: column;
          gap: 32px;
          position: fixed;
          top: 0; left: 0; bottom: 0;
          z-index: 100;
        }
        .logo {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 0 8px;
        }
        .logo-icon {
          font-size: 28px;
          color: var(--accent);
        }
        .logo-text {
          font-size: 15px;
          font-weight: 700;
          letter-spacing: -0.3px;
        }
        .nav-links {
          list-style: none;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .nav-link {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 8px;
          font-size: 14px;
          color: var(--text2);
          transition: all 0.15s;
        }
        .nav-link:hover {
          background: var(--bg3);
          color: var(--text);
        }
        .nav-link.active {
          background: var(--accent);
          color: white;
        }
        .nav-icon {
          font-size: 16px;
          width: 20px;
          text-align: center;
        }

        .guest-banner {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          background: var(--bg2); border: 1px solid var(--accent); border-radius: 10px;
          padding: 10px 14px; margin-bottom: 16px; font-size: 13px; color: var(--text2);
        }
        .guest-banner button {
          flex-shrink: 0; background: var(--accent); color: #fff; border: none;
          border-radius: 7px; padding: 6px 12px; font-size: 13px; font-weight: 600; cursor: pointer;
        }

        /* ── 컨텐츠 영역 ── */
        .content {
          margin-left: 220px;
          flex: 1;
          padding: 40px;
          max-width: 860px;
        }

        /* ── 모바일 전용 (기본 숨김) ── */
        .mobile-header {
          display: none;
        }
        .tab-bar {
          display: none;
        }

        /* ── 모바일 미디어쿼리 ── */
        @media (max-width: 768px) {
          .sidebar {
            display: none;
          }

          .mobile-header {
            display: flex;
            align-items: center;
            gap: 8px;
            position: fixed;
            top: 0; left: 0; right: 0;
            height: 52px;
            background: var(--bg2);
            border-bottom: 1px solid var(--border);
            padding: 0 16px;
            z-index: 100;
          }
          .mobile-header .logo-icon {
            font-size: 22px;
            color: var(--accent);
          }
          .mobile-header .logo-text {
            font-size: 15px;
            font-weight: 700;
          }

          .content {
            margin-left: 0;
            padding: 16px 16px calc(80px + env(safe-area-inset-bottom));
            margin-top: 52px;
            max-width: 100%;
          }

          .tab-bar {
            display: flex;
            position: fixed;
            bottom: 0; left: 0; right: 0;
            height: calc(60px + env(safe-area-inset-bottom));
            padding-bottom: env(safe-area-inset-bottom);
            background: var(--bg2);
            border-top: 1px solid var(--border);
            z-index: 100;
          }
          .tab-item {
            flex: 1;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 3px;
            color: var(--text2);
            transition: color 0.15s;
            font-size: 10px;
          }
          .tab-item.active {
            color: var(--accent);
          }
          .tab-icon {
            font-size: 18px;
            line-height: 1;
          }
          .tab-label {
            font-size: 10px;
            font-weight: 500;
          }
        }
      `}</style>
    </div>
  )
}
