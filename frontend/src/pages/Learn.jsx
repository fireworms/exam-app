import { useState, useEffect, useRef, useCallback } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import axios from '../axios'
import API from '../api'
import QuestionText from '../components/QuestionText'
import { examDateLabel } from '../utils/format'

/**
 * 개념 학습 모드 — 과목·회차를 골라 그 시험 문제를 순서대로 풀고, 맞든 틀리든 문제에 나온 개념 정리를 바로 본다.
 * /learn → 과목·회차 선택, /learn?exam_id=…&subject=… → 풀이.
 * 개념 정리: GET /api/concepts/{id} (첫 조회 때 AI 생성 후 DB 캐시). 문제가 화면에 뜨는 순간 미리 요청해
 * 답을 고를 즈음엔 대개 준비돼 있다. 풀이 기록은 일반 모드와 같이 /api/solve (오답노트·통계 반영).
 */
export default function Learn() {
  const [searchParams] = useSearchParams()
  const examId = searchParams.get('exam_id')
  return examId ? <LearnSolve examId={examId} subject={searchParams.get('subject') || ''} /> : <LearnPicker />
}

const chip = (active) => ({
  padding: '8px 16px', borderRadius: 8, fontSize: 14, cursor: 'pointer',
  background: active ? 'var(--accent)' : 'var(--bg2)',
  color: active ? 'white' : 'var(--text)',
  border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
  fontWeight: active ? 700 : 400,
})

function LearnPicker() {
  const navigate = useNavigate()
  const [exams, setExams] = useState([])
  const [subject, setSubject] = useState(null)

  useEffect(() => {
    axios.get(`${API}/exams`).then(r => setExams(r.data)).catch(e => console.error(e))
  }, [])

  const subjects = [...new Set(exams.map(e => e.subject).filter(Boolean))].sort()
  const list = exams
    .filter(e => e.subject === subject)
    .sort((a, b) => (b.year - a.year) || (b.month - a.month) || ((b.day || 0) - (a.day || 0)))

  return (
    <div>
      <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>🧠 개념 학습</h1>
      <p style={{ color: 'var(--text2)', fontSize: 14, marginBottom: 24 }}>
        과목과 회차를 고르면 그 시험 문제를 순서대로 풀어요. 한 문제 풀 때마다 나온 개념을 정리해 드려요.
      </p>

      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text2)', marginBottom: 10 }}>과목</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 24 }}>
        {subjects.map(s => (
          <button key={s} style={chip(subject === s)} onClick={() => setSubject(p => (p === s ? null : s))}>{s}</button>
        ))}
        {!exams.length && <span style={{ color: 'var(--text2)', fontSize: 13 }}>불러오는 중…</span>}
      </div>

      {subject && (
        <>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text2)', marginBottom: 10 }}>회차</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 40 }}>
            {list.map(exam => (
              <button key={exam.id}
                onClick={() => navigate(`/learn?exam_id=${exam.id}&subject=${encodeURIComponent(subject)}`)}
                style={{
                  background: 'var(--bg2)', border: '1px solid var(--border)',
                  borderRadius: 'var(--radius)', padding: '14px 20px',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  color: 'var(--text)', transition: 'all 0.15s',
                }}
                onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--accent)'}
                onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--border)'}
              >
                <div>
                  <span style={{ fontWeight: 600 }}>{examDateLabel(exam)}</span>
                  <span style={{ color: 'var(--text2)', marginLeft: 10, fontSize: 13 }}>
                    {[exam.grade, exam.region, exam.is_official === false ? '예상문제' : null, exam.question_count ? `${exam.question_count}문제` : null].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <span style={{ color: 'var(--accent)', fontSize: 18 }}>→</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function LearnSolve({ examId, subject }) {
  const navigate = useNavigate()
  const [questions, setQuestions] = useState(null)
  const [current, setCurrent] = useState(0)
  const [selected, setSelected] = useState(null)
  const [done, setDone] = useState(false)
  const [concepts, setConcepts] = useState({}) // question_id → { status: 'loading'|'done'|'error', data?, error? }
  const [showExplanation, setShowExplanation] = useState(false)
  const [score, setScore] = useState({ solved: 0, correct: 0 })
  const [sessionId, setSessionId] = useState(null)

  const sessionRef = useRef({ id: null, start: 0, solved: 0, correct: 0, ended: false })
  const answeredAtRef = useRef(0)

  const endSession = useCallback(() => {
    const s = sessionRef.current
    if (!s.id || s.ended) return
    s.ended = true
    axios.put(`${API}/sessions/${s.id}/end`, {
      correct_count: s.correct,
      skipped_count: 0,
      duration: Math.round((Date.now() - s.start) / 1000),
      total_count: s.solved,
    }).catch(e => console.error(e))
  }, [])

  // 회차 문제 불러오기 + 세션 시작
  useEffect(() => {
    sessionRef.current = { id: null, start: Date.now(), solved: 0, correct: 0, ended: false }
    axios.get(`${API}/questions`, { params: { exam_id: examId } })
      .then(r => setQuestions([...r.data].sort((a, b) => a.number - b.number)))
      .catch(e => { console.error(e); setQuestions([]) })
    axios.post(`${API}/sessions`, { mode: 'learn', subject: subject || null, exam_id: parseInt(examId), total_count: 0 })
      .then(r => { sessionRef.current.id = r.data.session_id; setSessionId(r.data.session_id) })
      .catch(e => console.error(e))
    return () => endSession()
  }, [examId, subject, endSession])

  const q = questions && !done ? questions[current] : null

  const conceptReqRef = useRef({}) // question_id → 'loading'|'done' (StrictMode 이중 호출에도 요청 1번)
  const fetchConcept = useCallback((qid) => {
    const st = conceptReqRef.current[qid]
    if (st === 'loading' || st === 'done') return
    conceptReqRef.current[qid] = 'loading'
    setConcepts(p => ({ ...p, [qid]: { status: 'loading' } }))
    axios.get(`${API}/concepts/${qid}`)
      .then(r => {
        conceptReqRef.current[qid] = 'done'
        setConcepts(p => ({ ...p, [qid]: { status: 'done', data: r.data } }))
      })
      .catch(e => {
        conceptReqRef.current[qid] = 'error'
        setConcepts(p => ({
          ...p, [qid]: { status: 'error', error: e.response?.data?.detail || '개념 정리를 불러오지 못했어요' },
        }))
      })
  }, [])

  // 문제가 뜨면 개념 정리를 미리 요청
  useEffect(() => {
    if (!q) return
    answeredAtRef.current = Date.now()
    fetchConcept(q.id)
  }, [q?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelect = (num) => {
    if (selected != null || !q) return
    setSelected(num)
    const isCorrect = !!q.choices.find(c => c.number === num)?.is_correct
    const s = sessionRef.current
    s.solved += 1
    if (isCorrect) s.correct += 1
    setScore({ solved: s.solved, correct: s.correct })
    axios.post(`${API}/solve`, {
      question_id: q.id,
      selected_choice: num,
      time_taken: Math.round((Date.now() - answeredAtRef.current) / 1000),
      session_id: s.id,
    }).catch(e => console.error(e))
  }

  const handleNext = () => {
    if (selected == null) return
    setSelected(null)
    setShowExplanation(false)
    if (current + 1 >= questions.length) {
      setDone(true)
      endSession()
    } else {
      setCurrent(c => c + 1)
    }
    window.scrollTo(0, 0)
  }

  const handleStop = () => {
    const id = sessionRef.current.id
    const solved = sessionRef.current.solved
    endSession()
    navigate(id && solved > 0 ? `/session/${id}` : '/learn')
  }

  // 키보드: 숫자 선택, Enter 다음
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
      if (/^[1-9]$/.test(e.key) && q && selected == null) {
        const n = parseInt(e.key)
        if (q.choices.some(c => c.number === n)) handleSelect(n)
      } else if (e.key === 'Enter' && selected != null) {
        handleNext()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const answered = selected != null
  const isCorrect = answered && !!q?.choices.find(c => c.number === selected)?.is_correct
  const concept = q ? concepts[q.id] : null
  const first = questions?.[0]

  return (
    <div>
      {/* 헤더 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700 }}>🧠 개념 학습</h1>
          <div style={{ fontSize: 13, color: 'var(--text2)', marginTop: 4 }}>
            {first ? `${first.subject} · ${examDateLabel(first)}` : subject}
            {questions?.length > 0 && ` · ${Math.min(current + 1, questions.length)}/${questions.length}`}
            {` · 정답 ${score.correct}/${score.solved}`}
          </div>
        </div>
        {!done && (
          <button onClick={handleStop} style={{
            background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 8,
            padding: '8px 14px', color: 'var(--text2)', fontSize: 13,
          }}>그만하기</button>
        )}
      </div>

      {questions === null && <div style={{ color: 'var(--text2)', padding: 40, textAlign: 'center' }}>문제를 불러오는 중…</div>}
      {questions?.length === 0 && <div style={{ color: 'var(--text2)', padding: 40, textAlign: 'center' }}>이 회차에 문제가 없어요</div>}

      {done && (
        <div style={{
          background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
          padding: 28, textAlign: 'center',
        }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>🎉</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>회차 끝!</div>
          <div style={{ color: 'var(--text2)', marginBottom: 20 }}>{score.solved}문제 중 {score.correct}문제 정답</div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            {sessionId && (
              <button onClick={() => navigate(`/session/${sessionId}`)} style={{
                background: 'var(--accent)', color: 'white', border: 'none', borderRadius: 8,
                padding: '10px 18px', fontWeight: 600,
              }}>풀이 리뷰</button>
            )}
            <button onClick={() => navigate('/learn')} style={{
              background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 8,
              padding: '10px 18px', color: 'var(--text)',
            }}>다른 회차 고르기</button>
          </div>
        </div>
      )}

      {q && (
        <>
          {/* 문제 */}
          <div style={{
            background: 'var(--bg2)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius)', padding: '24px', marginBottom: 16,
          }}>
            <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 12 }}>
              Q{q.number}
            </div>
            <div style={{ fontSize: 15, lineHeight: 1.8 }}>
              <QuestionText text={q.question_text} />
            </div>
            {q.question_image && (
              <img src={q.question_image} alt="문제 이미지" style={{
                maxWidth: '100%', borderRadius: 8, border: '1px solid var(--border)', display: 'block', marginTop: 16,
              }} />
            )}
          </div>

          {/* 선지 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            {q.choices.map(c => {
              let bg = 'var(--bg2)', border = 'var(--border)', color = 'var(--text)'
              if (answered) {
                if (c.is_correct) { bg = 'rgba(74,222,128,0.1)'; border = 'var(--correct)'; color = 'var(--correct)' }
                else if (c.number === selected) { bg = 'rgba(248,113,113,0.1)'; border = 'var(--wrong)'; color = 'var(--wrong)' }
              }
              return (
                <button key={c.id} onClick={() => handleSelect(c.number)} style={{
                  background: bg, border: `1px solid ${border}`, borderRadius: 8,
                  padding: '14px 18px', textAlign: 'left', color, fontSize: 14, lineHeight: 1.6,
                  display: 'flex', gap: 8, cursor: answered ? 'default' : 'pointer',
                }}>
                  <span style={{ fontFamily: 'JetBrains Mono', opacity: 0.6, flexShrink: 0 }}>{c.number}.</span>
                  <span style={{ flex: 1 }}>{c.text}</span>
                </button>
              )
            })}
          </div>

          {answered && (
            <>
              <div style={{
                padding: '12px 18px', borderRadius: 8, marginBottom: 16, fontWeight: 600,
                background: isCorrect ? 'rgba(74,222,128,0.1)' : 'rgba(248,113,113,0.1)',
                border: `1px solid ${isCorrect ? 'var(--correct)' : 'var(--wrong)'}`,
                color: isCorrect ? 'var(--correct)' : 'var(--wrong)',
              }}>
                {isCorrect ? '✓ 정답! 맞힌 문제도 개념을 한 번 짚고 가요' : '✗ 오답 — 아래 개념부터 정리해요'}
              </div>

              <ConceptPanel concept={concept} onRetry={() => fetchConcept(q.id)} />

              {q.explanation && (
                <div style={{ marginBottom: 16 }}>
                  <button onClick={() => setShowExplanation(p => !p)} style={{
                    background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 8,
                    padding: '10px 16px', color: 'var(--text2)', fontSize: 13,
                  }}>{showExplanation ? '▲ 해설 닫기' : '▼ 원래 해설 보기'}</button>
                  {showExplanation && (
                    <div style={{
                      marginTop: 10, background: 'var(--bg2)', border: '1px solid var(--border)',
                      borderRadius: 8, padding: 18, fontSize: 14, lineHeight: 1.8,
                    }}>
                      <QuestionText text={q.explanation} />
                    </div>
                  )}
                </div>
              )}

              <button onClick={handleNext} style={{
                width: '100%', background: 'var(--accent)', color: 'white', border: 'none',
                borderRadius: 'var(--radius)', padding: '14px 20px', fontWeight: 700, fontSize: 15,
                marginBottom: 40,
              }}>{current + 1 >= questions.length ? '결과 보기 →' : '다음 문제 →'}</button>
            </>
          )}

          {!answered && (
            <div className="kb-hint" style={{ fontSize: 11, color: 'var(--text2)', opacity: 0.6 }}>
              1~{q.choices.length} 선택 · Enter 다음 문제
            </div>
          )}
        </>
      )}
    </div>
  )
}

function ConceptPanel({ concept, onRetry }) {
  const box = {
    background: 'var(--bg2)', border: '1px solid var(--border)',
    borderRadius: 'var(--radius)', padding: '18px 20px', marginBottom: 16,
  }
  if (!concept || concept.status === 'loading') {
    return <div style={{ ...box, color: 'var(--text2)', fontSize: 14 }}>📚 이 문제의 개념을 정리하는 중…</div>
  }
  if (concept.status === 'error') {
    return (
      <div style={{ ...box, color: 'var(--text2)', fontSize: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <span>{concept.error}</span>
        <button onClick={onRetry} style={{
          background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 6,
          padding: '6px 12px', color: 'var(--text2)', fontSize: 12, flexShrink: 0,
        }}>다시 시도</button>
      </div>
    )
  }
  const { concepts = [], takeaway } = concept.data
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text2)', marginBottom: 10 }}>📚 이 문제에 나온 개념</div>
      {takeaway && (
        <div style={{
          ...box, marginBottom: 10, borderColor: 'var(--accent)',
          background: 'rgba(99,102,241,0.08)', fontSize: 14, fontWeight: 600, lineHeight: 1.6,
        }}>💡 {takeaway}</div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {concepts.map((c, i) => (
          <div key={i} style={{ ...box, marginBottom: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <span style={{ fontWeight: 700, fontSize: 15 }}>{c.name}</span>
              {c.choice_refs?.length > 0 && (
                <span style={{
                  fontSize: 11, color: 'var(--text2)', background: 'var(--bg3)',
                  padding: '1px 8px', borderRadius: 5,
                }}>선지 {c.choice_refs.join('·')}</span>
              )}
            </div>
            {c.summary && <div style={{ fontSize: 14, lineHeight: 1.7, marginBottom: 8 }}>{c.summary}</div>}
            {c.points?.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.8, color: 'var(--text)' }}>
                {c.points.map((p, j) => <li key={j}>{p}</li>)}
              </ul>
            )}
            {c.trap && (
              <div style={{
                marginTop: 8, fontSize: 13, lineHeight: 1.6, color: 'var(--scrap)',
                background: 'rgba(250,204,21,0.08)', borderRadius: 6, padding: '6px 10px',
              }}>⚠️ {c.trap}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
