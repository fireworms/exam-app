import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import axios from '../axios'
import API from '../api'
import QuestionText from '../components/QuestionText'
import ExamNavigator from '../components/ExamNavigator'
import { speak, useSpeaking } from '../tts'
import { usePermissions } from '../permissions'
import { isAdminUnlocked } from '../adminToken'

export default function Quiz() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { loaded: permLoaded, isGuest, can } = usePermissions()

  const mode = searchParams.get('mode') || 'all'
  const examId = searchParams.get('exam_id')
  const subject = searchParams.get('subject')
  const deeplinkYear = searchParams.get('year')
  const deeplinkExamType = searchParams.get('examType')
  const deeplinkQuestionNo = searchParams.get('questionNo')
  const examIds = searchParams.get('exam_ids')
  const examSubjectsParam = searchParams.get('subjects')
  const examSelectionsParam = searchParams.get('selections') || ''
  const startIndex = parseInt(searchParams.get('q') || '0')
  const timeLimitParam = parseInt(searchParams.get('time_limit') || '0') // 분 단위, 0=무제한
  const isExamMode = timeLimitParam > 0

  const [questions, setQuestions] = useState([])
  const [current, setCurrent] = useState(startIndex)
  const [selected, setSelected] = useState(null)
  const [result, setResult] = useState(null)
  const [answers, setAnswers] = useState({}) // examMode: question_id → selected_choice
  const [showExplanation, setShowExplanation] = useState(false)
  const [scraps, setScraps] = useState(new Set())
  const [loading, setLoading] = useState(true)
  const [done, setDone] = useState(false)
  const [examResults, setExamResults] = useState([]) // examMode 채점 결과
  const [score, setScore] = useState({ correct: 0, total: 0 })
  const [imageUrls, setImageUrls] = useState({})
  const [sessionId, setSessionId] = useState(null)
  const [sessionStart, setSessionStart] = useState(null)
  const [skippedCount, setSkippedCount] = useState(0)
  const [skippedIds, setSkippedIds] = useState([]) // 건너뛴 문제 ID 목록
  const [showNav, setShowNav] = useState(false) // 시험 모드 문제 네비게이터
  const [elapsed, setElapsed] = useState(0)
  const [timerActive, setTimerActive] = useState(false)
  // 시험 모드: 남은 시간(초)
  const [timeLeft, setTimeLeft] = useState(timeLimitParam * 60)
  const timerRef = React.useRef(null)
  const totalAnswerTimeRef = React.useRef(0)
  const correctCountRef = React.useRef(0) // stale closure 방지
  // 시험 모드 자동 제출(시간 만료)은 오래된 클로저에서 불리므로 ref로 최신값 유지
  const answersRef = React.useRef({})
  const sessionIdRef = React.useRef(null)
  const timeLeftRef = React.useRef(timeLimitParam * 60)
  const speaking = useSpeaking()
  // 단어장 모드
  const [vocabMode, setVocabMode] = useState(false)
  const [vocabFloating, setVocabFloating] = useState(null) // { text, x, y }
  const [vocabModal, setVocabModal] = useState(null) // 분석 결과
  const [vocabLoading, setVocabLoading] = useState(false)
  const [vocabSaved, setVocabSaved] = useState(false)
  const [vocabLoadingStep, setVocabLoadingStep] = useState(0)
  const vocabAreaRef = useRef(null)

  const VOCAB_LOADING_MSGS = [
    { icon: '🔍', text: '단어 분석 중...' },
    { icon: '📚', text: '시험에 나올 뜻 찾는 중...' },
    { icon: '✍️', text: '예문 만드는 중...' },
    { icon: '🔗', text: '동의어 수배 중...' },
    { icon: '🌱', text: '원형 추적 중...' },
  ]

  useEffect(() => {
    if (!vocabLoading) { setVocabLoadingStep(0); return }
    const id = setInterval(() => setVocabLoadingStep(s => (s + 1) % VOCAB_LOADING_MSGS.length), 900)
    return () => clearInterval(id)
  }, [vocabLoading])

  useEffect(() => {
    loadQuestions()
  }, [])

  // 문제별 타이머 (일반 모드)
  useEffect(() => {
    if (isExamMode) return
    if (timerActive) {
      timerRef.current = setInterval(() => setElapsed(prev => prev + 1), 1000)
    } else {
      clearInterval(timerRef.current)
    }
    return () => clearInterval(timerRef.current)
  }, [timerActive, isExamMode])

  // 시험 모드 카운트다운
  useEffect(() => {
    if (!isExamMode || !timerActive) return
    timerRef.current = setInterval(() => {
      setTimeLeft(prev => {
        const next = prev <= 1 ? 0 : prev - 1
        timeLeftRef.current = next
        if (prev <= 1) {
          clearInterval(timerRef.current)
          submitExam()
        }
        return next
      })
    }, 1000)
    return () => clearInterval(timerRef.current)
  }, [timerActive, isExamMode])

  useEffect(() => {
    if (!loading) window.scrollTo(0, 0)
  }, [loading])

  // 키보드 단축키
  useEffect(() => {
    const handler = (e) => {
      // 텍스트 입력 중이면 무시
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
      if (done || loading) return

      const q = questions[current]
      if (!q) return

      if (['1', '2', '3', '4', '5'].includes(e.key)) {
        const num = parseInt(e.key)
        const choice = q.choices.find(c => c.number === num)
        if (choice) {
          if (isExamMode) {
            handleExamSelect(num)
          } else if (!result) {
            handleSelect(num)
          }
        }
      }

      if ((e.key === 'Enter' || e.key === ' ') && !isExamMode) {
        e.preventDefault()
        if (result) {
          handleNext()
        } else if (!result) {
          handleNext(true) // 건너뛰기
        }
      }

      if (e.key === 'ArrowRight' && isExamMode) {
        handleExamNext()
      }
      if (e.key === 'ArrowLeft' && isExamMode) {
        handleExamPrev()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [questions, current, result, done, loading, isExamMode, answers])

  // 편집 후 돌아왔을 때 복원
  useEffect(() => {
    if (startIndex > 0 && questions.length > 0) {
      setCurrent(Math.min(startIndex, questions.length - 1))
    }
  }, [questions.length])

  // 스크랩 별표 표시용 — 화면을 막지 않게 백그라운드로 ID만 가져온다
  const scrapsAllowed = can('scraps')
  useEffect(() => { if (scrapsAllowed) loadScrapIds() }, [scrapsAllowed])  // 권한 로드 후 1회
  const loadScrapIds = () => {
    axios.get(`${API}/scraps/ids`)
      .then(r => setScraps(new Set(r.data)))
      .catch(e => console.error(e))
  }

  const loadQuestions = async () => {
    setLoading(true)
    try {
      const savedKey = sessionStorage.getItem('quiz_key')
      const currentKey = `${mode}_${examId}_${subject}_${examIds}_${examSubjectsParam}_${examSelectionsParam}`
      const savedQuestions = sessionStorage.getItem('quiz_questions')
      if (startIndex > 0 && savedKey === currentKey && savedQuestions) {
        const parsed = JSON.parse(savedQuestions)
        setQuestions(parsed)
        const imageMap = {}
        parsed.forEach(q => { imageMap[q.id] = q.question_image || null })
        setImageUrls(imageMap)
        setLoading(false)
        return
      }

      // 딥링크: 학습자료 앱에서 특정 문제로 직접 이동
      const skippedMode = searchParams.get('skipped_ids')
      let res
      if (deeplinkYear && deeplinkExamType && deeplinkQuestionNo && subject) {
        const q = await axios.get(`${API}/questions/deeplink`, {
          params: { year: deeplinkYear, exam_type: deeplinkExamType, question_no: deeplinkQuestionNo, subject }
        })
        res = { data: [q.data] }
      } else if (skippedMode) {
        res = await axios.get(`${API}/questions/by_ids`, { params: { ids: skippedMode } })
      } else if (examSubjectsParam) {
        res = await axios.get(`${API}/questions/exam-mode`, {
          params: { subjects: examSubjectsParam, selections: examSelectionsParam || undefined }
        })
      } else if (examId) {
        res = await axios.get(`${API}/questions`, { params: { exam_id: examId } })
      } else {
        res = await axios.get(`${API}/questions/random`, {
          params: { count: 20, source: mode, subject: subject || undefined, exam_ids: examIds || undefined }
        })
      }
      setQuestions(res.data)
      sessionStorage.setItem('quiz_questions', JSON.stringify(res.data))
      sessionStorage.setItem('quiz_key', currentKey)

      const imageMap = {}
      res.data.forEach(q => { imageMap[q.id] = q.question_image || null })
      setImageUrls(imageMap)
      startSession(res.data) // 세션 생성을 기다리지 않고 바로 문제 표시
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  const startSession = async (qs) => {
    const now = Date.now()
    setSessionStart(now)
    setElapsed(0)
    setTimerActive(true)
    totalAnswerTimeRef.current = 0
    correctCountRef.current = 0
    answersRef.current = {}
    sessionIdRef.current = null
    timeLeftRef.current = timeLimitParam * 60
    try {
      const res = await axios.post(`${API}/sessions`, {
        mode, subject: subject || null,
        exam_id: examId ? parseInt(examId) : null,
        total_count: qs.length,
      })
      sessionIdRef.current = res.data.session_id
      setSessionId(res.data.session_id)
    } catch (e) { console.error(e) }
  }

  // ── 일반 모드 ──────────────────────────────────────

  const handleSelect = (choiceNum) => {
    if (result) return
    const timeTaken = elapsed
    setSelected(choiceNum)
    setTimerActive(false)

    const q = questions[current]
    const is_correct = !!(q.choices.find(c => c.number === choiceNum)?.is_correct)
    setResult({ is_correct, qid: q.id })
    if (is_correct) {
      correctCountRef.current += 1
      setScore(prev => ({ correct: prev.correct + 1, total: prev.total + 1 }))
    } else {
      setScore(prev => ({ ...prev, total: prev.total + 1 }))
    }

    totalAnswerTimeRef.current += timeTaken
    axios.post(`${API}/solve`, {
      question_id: q.id,
      selected_choice: choiceNum,
      time_taken: timeTaken,
      session_id: sessionId,
    }).then(res => {
      // 누적 오답 횟수 도착 — 아직 같은 문제를 보고 있을 때만 배너에 반영
      const wc = res.data.wrong_count
      if (wc) setResult(prev => (prev && prev.qid === q.id ? { ...prev, wrong_count: wc } : prev))
    }).catch(e => console.error(e))
  }

  const handleNext = (skipped = false) => {
    if (skipped) {
      setSkippedCount(prev => prev + 1)
      setSkippedIds(prev => [...prev, questions[current].id])
    }
    setElapsed(0)
    setTimerActive(true)
    if (current + 1 >= questions.length) {
      setTimerActive(false)
      setDone(true)
      endSession()
    } else {
      setCurrent(prev => prev + 1)
      setSelected(null)
      setResult(null)
      setShowExplanation(false)
      window.scrollTo(0, 0)
    }
  }

  // ── 시험 모드 ──────────────────────────────────────

  const handleExamSelect = (choiceNum) => {
    answersRef.current = { ...answersRef.current, [questions[current].id]: choiceNum }
    setAnswers(answersRef.current)
    setSelected(choiceNum)
  }

  const handleExamNext = () => {
    if (current + 1 < questions.length) {
      setCurrent(prev => prev + 1)
      setSelected(answers[questions[current + 1]?.id] ?? null)
      window.scrollTo(0, 0)
    }
  }

  const handleExamPrev = () => {
    if (current > 0) {
      setCurrent(prev => prev - 1)
      setSelected(answers[questions[current - 1]?.id] ?? null)
      window.scrollTo(0, 0)
    }
  }

  const goToQuestion = (idx) => {
    setCurrent(idx)
    setSelected(answers[questions[idx]?.id] ?? null)
    window.scrollTo(0, 0)
  }

  // 미답변 확인 후 제출 (시험 모드)
  const handleSubmitClick = () => {
    const unanswered = questions.length - Object.keys(answersRef.current).length
    if (unanswered > 0 &&
        !window.confirm(`아직 답하지 않은 문제가 ${unanswered}개 있어요.\n그래도 제출할까요?`)) {
      return
    }
    submitExam()
  }

  const submitExam = () => {
    setTimerActive(false)
    const currentAnswers = answersRef.current
    const currentSessionId = sessionIdRef.current
    // 클라이언트 즉시 채점 — 결과를 바로 표시하고 기록 저장은 백그라운드 배치 전송
    let correct = 0
    const results = []
    const batchAnswers = []
    for (const q of questions) {
      const selectedChoice = currentAnswers[q.id] ?? null
      const is_correct = selectedChoice != null
        ? !!(q.choices.find(c => c.number === selectedChoice)?.is_correct)
        : null
      if (is_correct) correct++
      results.push({ question: q, selectedChoice, is_correct })
      if (selectedChoice != null) batchAnswers.push({ question_id: q.id, selected_choice: selectedChoice })
    }
    correctCountRef.current = correct
    setExamResults(results)
    setScore({ correct, total: questions.length })
    setDone(true)

    const skipped = questions.length - batchAnswers.length
    const duration = timeLimitParam * 60 - timeLeftRef.current
    axios.post(`${API}/solve/batch`, { answers: batchAnswers, session_id: currentSessionId })
      .then(res => {
        // 누적 오답 횟수 머지 — 리뷰 화면에 "N회 틀림" 표시용
        const wcMap = {}
        res.data.results.forEach(r => { if (r.wrong_count) wcMap[r.question_id] = r.wrong_count })
        if (Object.keys(wcMap).length) {
          setExamResults(prev => prev.map(it =>
            wcMap[it.question.id] ? { ...it, wrong_count: wcMap[it.question.id] } : it
          ))
        }
      })
      .catch(e => console.error(e))
    if (currentSessionId) {
      axios.put(`${API}/sessions/${currentSessionId}/end`, {
        correct_count: correct,
        skipped_count: skipped,
        duration,
      }).catch(e => console.error(e))
    }
  }

  // 시험 직후 리뷰 — 방금 채점한 데이터를 state로 넘겨 fetch 없이 즉시 표시
  const goExamReview = () => {
    if (!sessionId) return
    navigate(`/session/${sessionId}`, {
      state: {
        review: {
          session: {
            id: sessionId,
            mode: 'exam',
            subject: subject || null,
            total_count: questions.length,
            correct_count: score.correct,
            skipped_count: questions.length - examResults.filter(r => r.selectedChoice != null).length,
            duration: timeLimitParam * 60 - timeLeft,
            started_at: sessionStart ? new Date(sessionStart).toISOString() : null,
          },
          items: examResults.map(r => ({
            question: r.question,
            selected_choice: r.selectedChoice,
            is_correct: r.is_correct,
            wrong_count: r.wrong_count || 0,
          })),
        },
      },
    })
  }

  // ── 공통 ──────────────────────────────────────────

  const endSession = async () => {
    if (!sessionId || !sessionStart) return
    try {
      await axios.put(`${API}/sessions/${sessionId}/end`, {
        correct_count: correctCountRef.current,
        skipped_count: skippedCount,
        duration: totalAnswerTimeRef.current,
      })
    } catch (e) { console.error(e) }
  }

  const toggleScrap = async () => {
    const qid = questions[current].id
    if (scraps.has(qid)) {
      await axios.delete(`${API}/scraps/${qid}`)
      setScraps(prev => { const s = new Set(prev); s.delete(qid); return s })
    } else {
      await axios.post(`${API}/scraps/${qid}`, { memo: '' })
      setScraps(prev => new Set([...prev, qid]))
    }
  }

  // ── 단어장 ─────────────────────────────────────────

  const handleVocabMouseUp = (e) => {
    if (!vocabMode) return
    const sel = window.getSelection()
    const text = sel?.toString().trim()
    if (!text || text.length < 1) {
      setVocabFloating(null)
      return
    }
    const rect = vocabAreaRef.current?.getBoundingClientRect()
    const x = e.clientX - (rect?.left || 0)
    const y = e.clientY - (rect?.top || 0)
    setVocabFloating({ text, x, y })
  }

  const handleVocabRegister = async () => {
    if (!vocabFloating) return
    setVocabLoading(true)
    setVocabModal(null)
    try {
      const res = await axios.post(`${API}/vocab/analyze`, { text: vocabFloating.text })
      setVocabModal(res.data)
    } catch (e) {
      alert(e.response?.data?.detail || '분석 실패')
    }
    setVocabLoading(false)
    setVocabFloating(null)
  }

  const handleVocabSave = async () => {
    if (!vocabModal) return
    try {
      await axios.post(`${API}/vocab`, vocabModal)
      new BroadcastChannel('vocab_update').postMessage('added')
      setVocabSaved(true)
      setTimeout(() => { setVocabModal(null); setVocabSaved(false) }, 1200)
    } catch (e) {
      alert(e.response?.data?.detail || '저장 실패')
    }
  }

  // ── 렌더 ──────────────────────────────────────────

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh', color: 'var(--text2)' }}>
      문제 불러오는 중...
    </div>
  )

  if (questions.length === 0) return (
    <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--text2)' }}>
      <div style={{ fontSize: 40, marginBottom: 16 }}>📭</div>
      <div style={{ fontSize: 18, marginBottom: 8 }}>문제가 없어요</div>
      <button onClick={() => navigate('/')} style={{
        marginTop: 16, background: 'var(--accent)', color: 'white',
        padding: '10px 24px', borderRadius: 8, fontSize: 14,
      }}>홈으로</button>
    </div>
  )

  // 완료 화면
  if (done) {
    const accuracy = score.total > 0 ? Math.round(score.correct / score.total * 100) : 0
    return (
      <div style={{ textAlign: 'center', padding: '60px 0' }}>
        <div style={{ fontSize: 48, marginBottom: 16 }}>{accuracy >= 70 ? '🎉' : accuracy >= 50 ? '🙂' : '😅'}</div>
        <h2 style={{ fontSize: 24, marginBottom: 8 }}>완료!</h2>
        <div style={{ fontSize: 40, fontWeight: 700, color: 'var(--accent)', fontFamily: 'JetBrains Mono', margin: '16px 0' }}>
          {score.correct} / {score.total}
        </div>
        <p style={{ color: 'var(--text2)', marginBottom: 32 }}>
          정답률 {accuracy}%
          {skippedCount > 0 && !isExamMode && <span style={{ marginLeft: 12, fontSize: 14 }}>({skippedCount}문제 건너뜀)</span>}
        </p>

        {/* 시험 모드: O/X 그리드 — 상세는 리뷰 화면에서 */}
        {isExamMode && examResults.length > 0 && (
          <div style={{
            display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center',
            maxWidth: 480, margin: '0 auto 32px',
          }}>
            {examResults.map(({ question: q, is_correct }, i) => (
              <div key={q.id} title={`${q.subject} Q${q.number}`} style={{
                width: 34, height: 34, borderRadius: 6,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 12, fontWeight: 700, fontFamily: 'JetBrains Mono',
                background: is_correct ? 'rgba(74,222,128,0.12)' : is_correct === false ? 'rgba(248,113,113,0.12)' : 'var(--bg3)',
                border: `1px solid ${is_correct ? 'var(--correct)' : is_correct === false ? 'var(--wrong)' : 'var(--border)'}`,
                color: is_correct ? 'var(--correct)' : is_correct === false ? 'var(--wrong)' : 'var(--text2)',
              }}>
                {i + 1}
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          {isExamMode && sessionId && (
            <button onClick={goExamReview} style={{
              background: 'var(--accent)', color: 'white', padding: '12px 24px',
              borderRadius: 8, fontWeight: 600,
            }}>
              상세 리뷰 →
            </button>
          )}
          <button onClick={() => {
            setCurrent(0); setSelected(null); setResult(null)
            setShowExplanation(false); setDone(false)
            setScore({ correct: 0, total: 0 })
            setSkippedIds([]); setSkippedCount(0)
            setAnswers({}); setExamResults([])
            setTimeLeft(timeLimitParam * 60)
            loadQuestions()
          }} style={{ background: 'var(--accent)', color: 'white', padding: '12px 24px', borderRadius: 8 }}>
            다시 풀기
          </button>
          {/* 건너뛴 문제 이어풀기 */}
          {skippedIds.length > 0 && !isExamMode && (
            <button onClick={() => navigate(`/quiz?mode=all&skipped_ids=${skippedIds.join(',')}`)}
              style={{ background: 'var(--bg3)', color: 'var(--text)', padding: '12px 24px', borderRadius: 8, border: '1px solid var(--border)' }}>
              건너뛴 {skippedIds.length}문제 풀기 →
            </button>
          )}
          <button onClick={() => navigate('/')}
            style={{ background: 'var(--bg3)', color: 'var(--text)', padding: '12px 24px', borderRadius: 8, border: '1px solid var(--border)' }}>
            홈으로
          </button>
        </div>
      </div>
    )
  }

  const q = questions[current]
  const isScraped = scraps.has(q.id)
  const imageUrl = imageUrls[q.id]
  const returnUrl = encodeURIComponent(
    `/quiz?mode=${mode}${examId ? `&exam_id=${examId}` : ''}${subject ? `&subject=${encodeURIComponent(subject)}` : ''}${examIds ? `&exam_ids=${encodeURIComponent(examIds)}` : ''}&q=${current}`
  )

  // 시험 모드 카운트다운 표시
  const formatTimeLeft = (s) => {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${m}:${String(sec).padStart(2, '0')}`
  }

  const answeredCount = Object.keys(answers).length

  return (
    <div>
      {/* 헤더 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontFamily: 'JetBrains Mono', color: 'var(--accent)', fontWeight: 600 }}>
            {current + 1}
          </span>
          <span style={{ color: 'var(--text2)' }}>/ {questions.length}</span>
          <div style={{ height: 4, width: 'clamp(44px, 16vw, 120px)', background: 'var(--bg3)', borderRadius: 2, overflow: 'hidden' }}>
            <div style={{
              height: '100%',
              width: `${(isExamMode ? answeredCount : (current + 1)) / questions.length * 100}%`,
              background: 'var(--accent)', transition: 'width 0.3s'
            }} />
          </div>
          {isExamMode && (
            <span style={{ fontSize: 12, color: 'var(--text2)' }}>
              {answeredCount}/{questions.length} 답변
            </span>
          )}
        </div>

        {/* 타이머 */}
        {isExamMode ? (
          <span style={{
            fontFamily: 'JetBrains Mono', fontSize: 15, fontWeight: 700,
            color: timeLeft <= 60 ? 'var(--wrong)' : timeLeft <= 300 ? 'var(--scrap)' : 'var(--text2)',
            minWidth: 50, textAlign: 'center',
          }}>
            ⏱ {formatTimeLeft(timeLeft)}
          </span>
        ) : (
          <span style={{
            fontFamily: 'JetBrains Mono', fontSize: 13,
            color: elapsed >= 60 ? 'var(--wrong)' : 'var(--text2)',
            minWidth: 36, textAlign: 'center',
          }}>
            {Math.floor(elapsed / 60) > 0
              ? `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
              : `${elapsed}s`}
          </span>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          {isExamMode && (
            <button onClick={() => setShowNav(p => !p)} style={{
              background: showNav ? 'var(--accent)' : 'var(--bg3)',
              color: showNav ? 'white' : 'var(--text2)',
              padding: '6px 12px', borderRadius: 6, fontSize: 13,
              border: '1px solid var(--border)', transition: 'all 0.15s',
            }}>
              📋 문제
            </button>
          )}
          {!isExamMode && permLoaded && !isGuest && isAdminUnlocked() && (
            <button onClick={() => navigate(`/edit/${q.id}?return=${returnUrl}`)}
              style={{ background: 'var(--bg3)', color: 'var(--text2)', padding: '6px 12px', borderRadius: 6, fontSize: 13, border: '1px solid var(--border)' }}>
              ✏️ 편집
            </button>
          )}
          {can('scraps') && <button onClick={toggleScrap} style={{
            background: isScraped ? 'var(--scrap)' : 'var(--bg3)',
            color: isScraped ? '#000' : 'var(--text2)',
            padding: '6px 14px', borderRadius: 6, fontSize: 13,
            border: '1px solid var(--border)', transition: 'all 0.15s'
          }}>
            {isScraped ? '★' : '☆'}
          </button>}
          {can('report') && <button onClick={async () => {
            await axios.post(`${API}/reports/${q.id}`)
            alert('신고했어요.')
          }} style={{ background: 'var(--bg3)', color: 'var(--text2)', padding: '6px 10px', borderRadius: 6, fontSize: 13, border: '1px solid var(--border)' }}
            title="문제 오류 신고">
            🚩
          </button>}
        </div>
      </div>

      {/* 시험 모드 문제 네비게이터 */}
      {isExamMode && showNav && (
        <ExamNavigator
          questions={questions}
          answers={answers}
          current={current}
          onJump={(idx) => { goToQuestion(idx); setShowNav(false) }}
          onSubmit={handleSubmitClick}
        />
      )}

      {/* 키보드 힌트 — 터치 기기에서는 CSS로 숨김 */}
      {!isExamMode && (
        <div className="kb-hint" style={{ fontSize: 11, color: 'var(--text2)', marginBottom: 12, opacity: 0.6 }}>
          1~{q.choices.length} 선택 · Enter 다음/건너뛰기
        </div>
      )}
      {isExamMode && (
        <div className="kb-hint" style={{ fontSize: 11, color: 'var(--text2)', marginBottom: 12, opacity: 0.6 }}>
          1~{q.choices.length} 선택 · ←→ 이동
        </div>
      )}

      {/* 문제 + 선지 — 단어장 드래그 영역 */}
      <div ref={vocabAreaRef} style={{ position: 'relative' }} onMouseUp={handleVocabMouseUp}>

      {/* 문제 */}
      <div style={{
        background: 'var(--bg2)', border: `1px solid ${vocabMode ? 'var(--accent)' : 'var(--border)'}`,
        borderRadius: 'var(--radius)', padding: '24px', marginBottom: 20,
        userSelect: vocabMode ? 'text' : undefined,
      }}>
        <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 12 }}>
          {q.subject} · {q.year}년 {q.month}월
        </div>
        <div style={{ fontSize: 15, lineHeight: 1.8 }}>
          <strong>Q{q.number}.</strong> <QuestionText text={q.question_text} />
          <button onClick={() => speak(q.question_text)} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: 14, padding: '0 4px', color: 'var(--text2)', verticalAlign: 'middle',
          }}>{speaking === q.question_text ? '🟥' : '🔊'}</button>
        </div>
        {imageUrl && (
          <div style={{ marginTop: 16 }}>
            <img src={imageUrl} alt="문제 이미지"
              style={{ maxWidth: '100%', borderRadius: 8, border: '1px solid var(--border)', display: 'block' }} />
          </div>
        )}
      </div>

      {/* 선지 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20, userSelect: vocabMode ? 'text' : undefined }}>
        {q.choices.map(choice => {
          let bg = 'var(--bg2)', border = 'var(--border)', color = 'var(--text)'
          if (!isExamMode && result) {
            if (choice.is_correct) { bg = 'rgba(74,222,128,0.1)'; border = 'var(--correct)'; color = 'var(--correct)' }
            else if (choice.number === selected && !choice.is_correct) { bg = 'rgba(248,113,113,0.1)'; border = 'var(--wrong)'; color = 'var(--wrong)' }
          } else if (selected === choice.number || answers[q.id] === choice.number) {
            border = 'var(--accent)'; color = 'var(--accent)'
          }
          return (
            <button key={choice.id}
              onClick={() => isExamMode ? handleExamSelect(choice.number) : handleSelect(choice.number)}
              style={{
                background: bg, border: `1px solid ${border}`, borderRadius: 8,
                padding: '14px 18px', textAlign: 'left', color, fontSize: 14,
                transition: 'all 0.15s', lineHeight: 1.6,
                display: 'flex', alignItems: 'center', gap: 8,
              }}>
              <span style={{ fontFamily: 'JetBrains Mono', opacity: 0.6, flexShrink: 0 }}>
                {choice.number}.
              </span>
              <span style={{ flex: 1 }}>{choice.text}</span>
              <span onClick={e => { e.stopPropagation(); speak(choice.text) }} style={{
                fontSize: 13, opacity: 0.5, flexShrink: 0, padding: '0 2px',
                cursor: 'pointer', userSelect: 'none',
              }}>{speaking === choice.text ? '🟥' : '🔊'}</span>
            </button>
          )
        })}
      </div>

      {/* 드래그 후 단어장 등록 플로팅 버튼 */}
      {vocabMode && vocabFloating && (
        <div style={{
          position: 'absolute', left: vocabFloating.x, top: vocabFloating.y - 44,
          zIndex: 200, display: 'flex', gap: 6,
        }}>
          <button
            onMouseDown={e => e.preventDefault()}
            onClick={handleVocabRegister}
            style={{
              background: 'var(--accent)', color: 'white',
              padding: '6px 14px', borderRadius: 8, fontSize: 13, fontWeight: 600,
              border: 'none', cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
              whiteSpace: 'nowrap',
            }}
          >
            📖 단어장 등록
          </button>
          <button
            onMouseDown={e => e.preventDefault()}
            onClick={() => setVocabFloating(null)}
            style={{
              background: 'var(--bg3)', color: 'var(--text2)',
              padding: '6px 10px', borderRadius: 8, fontSize: 13,
              border: '1px solid var(--border)', cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
            }}
          >✕</button>
        </div>
      )}
      </div>{/* end vocabAreaRef */}

      {/* 결과 & 해설 (일반 모드) */}
      {!isExamMode && result && (
        <div style={{ marginBottom: 20 }}>
          <div style={{
            padding: '12px 18px', borderRadius: 8, marginBottom: 12,
            background: result.is_correct ? 'rgba(74,222,128,0.1)' : 'rgba(248,113,113,0.1)',
            border: `1px solid ${result.is_correct ? 'var(--correct)' : 'var(--wrong)'}`,
            color: result.is_correct ? 'var(--correct)' : 'var(--wrong)',
            fontWeight: 600,
          }}>
            {result.is_correct ? '✓ 정답!' : '✗ 오답'}
            {!result.is_correct && result.wrong_count >= 2 && (
              <span style={{ marginLeft: 10, fontSize: 13, fontWeight: 700 }}>
                🔁 이 문제 {result.wrong_count}번째 틀렸어요
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <button onClick={() => setShowExplanation(p => !p)} style={{
              background: 'var(--bg3)', border: '1px solid var(--border)',
              borderRadius: 8, padding: '10px 16px', color: 'var(--text2)', fontSize: 13,
            }}>
              {showExplanation ? '▲ 해설 닫기' : '▼ 해설 보기'}
            </button>
            {can('vocab_analyze') && <button
              onClick={() => { setVocabMode(p => !p); setVocabFloating(null) }}
              style={{
                background: vocabMode ? 'rgba(99,102,241,0.12)' : 'var(--bg3)',
                border: `1px solid ${vocabMode ? 'var(--accent)' : 'var(--border)'}`,
                borderRadius: 8, padding: '10px 16px',
                color: vocabMode ? 'var(--accent)' : 'var(--text2)', fontSize: 13,
              }}
            >
              📖 {vocabMode ? '단어장 모드 ON' : '단어장 모드'}
            </button>}
            {vocabMode && (
              <span style={{ fontSize: 12, color: 'var(--accent)', alignSelf: 'center' }}>
                ← 텍스트를 드래그하세요
              </span>
            )}
          </div>
          {showExplanation && (
            <div style={{
              background: 'var(--bg2)', border: '1px solid var(--border)',
              borderRadius: 8, padding: '18px', fontSize: 14, lineHeight: 1.8,
              color: 'var(--text)',
            }}>
              <QuestionText text={q.explanation} />
            </div>
          )}
        </div>
      )}

      {/* 단어장 분석 로딩 */}
      {vocabLoading && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
        }}>
          <div style={{
            background: 'var(--bg2)', borderRadius: 12, padding: '32px 40px',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, minWidth: 200,
          }}>
            <div style={{ fontSize: 32 }}>{VOCAB_LOADING_MSGS[vocabLoadingStep].icon}</div>
            <div style={{ color: 'var(--text2)', fontSize: 14, transition: 'opacity 0.3s' }}>
              {VOCAB_LOADING_MSGS[vocabLoadingStep].text}
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              {VOCAB_LOADING_MSGS.map((_, i) => (
                <div key={i} style={{
                  width: 6, height: 6, borderRadius: '50%',
                  background: i === vocabLoadingStep ? 'var(--accent)' : 'var(--border)',
                  transition: 'background 0.3s',
                }} />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 단어장 분석 모달 */}
      {vocabModal && !vocabLoading && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 1000, padding: '20px',
        }}
          onClick={e => { if (e.target === e.currentTarget) { setVocabModal(null); setVocabSaved(false) } }}
        >
          <div style={{
            background: 'var(--bg2)', borderRadius: 12, padding: '28px',
            maxWidth: 480, width: '100%', border: '1px solid var(--border)',
            display: 'flex', flexDirection: 'column', gap: 16,
          }}>
            {vocabSaved ? (
              <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--correct)', fontSize: 18, fontWeight: 700 }}>
                ✓ 단어장에 저장됐어요
              </div>
            ) : (
              <>
                {/* 단어 헤더 */}
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 22, fontWeight: 700, fontFamily: 'JetBrains Mono' }}>{vocabModal.word}</span>
                  {vocabModal.pos && (
                    <span style={{ fontSize: 13, color: 'var(--accent)', background: 'rgba(99,102,241,0.1)', padding: '2px 8px', borderRadius: 5 }}>
                      {vocabModal.pos}
                    </span>
                  )}
                  {vocabModal.type === 'phrase' && (
                    <span style={{ fontSize: 12, color: 'var(--text2)', background: 'var(--bg3)', padding: '2px 7px', borderRadius: 5 }}>숙어</span>
                  )}
                  {vocabModal.exam_freq > 0 && (
                    <span style={{ fontSize: 12, color: '#ca8a04', background: 'rgba(234,179,8,0.1)', padding: '2px 7px', borderRadius: 5 }}>기출 {vocabModal.exam_freq}회</span>
                  )}
                </div>

                {/* 해석 */}
                <div style={{ fontSize: 16, color: 'var(--text)' }}>{vocabModal.meaning}</div>

                {/* 예문 */}
                {vocabModal.example && (
                  <div style={{ background: 'var(--bg3)', borderRadius: 8, padding: '12px 14px' }}>
                    <div style={{ fontSize: 14, fontStyle: 'italic', lineHeight: 1.7 }}>{vocabModal.example}</div>
                    {vocabModal.example_translation && (
                      <div style={{ fontSize: 13, color: 'var(--text2)', marginTop: 6 }}>{vocabModal.example_translation}</div>
                    )}
                  </div>
                )}

                {/* 동의어 */}
                {vocabModal.synonyms && vocabModal.synonyms.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text2)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>동의어</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {vocabModal.synonyms.map((s, i) => (
                        <span key={i} style={{
                          fontSize: 13, fontFamily: 'JetBrains Mono',
                          background: 'var(--bg3)', border: '1px solid var(--border)',
                          padding: '3px 10px', borderRadius: 6,
                        }}>{s}</span>
                      ))}
                    </div>
                  </div>
                )}

                {/* 원형 카드 */}
                {vocabModal.root_data && (
                  <div style={{ background: 'var(--bg3)', borderRadius: 8, padding: '12px 14px', borderLeft: '3px solid var(--accent)' }}>
                    <div style={{ fontSize: 11, color: 'var(--accent)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>원형 — 함께 저장</div>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
                      <span style={{ fontFamily: 'JetBrains Mono', fontWeight: 700, fontSize: 16 }}>{vocabModal.root_data.word}</span>
                      {vocabModal.root_data.pos && (
                        <span style={{ fontSize: 12, color: 'var(--accent)', background: 'rgba(99,102,241,0.1)', padding: '1px 6px', borderRadius: 4 }}>{vocabModal.root_data.pos}</span>
                      )}
                    </div>
                    <div style={{ fontSize: 14, color: 'var(--text)', marginBottom: vocabModal.root_data.example ? 6 : 0 }}>{vocabModal.root_data.meaning}</div>
                    {vocabModal.root_data.example && (
                      <>
                        <div style={{ fontSize: 13, fontStyle: 'italic', color: 'var(--text2)', lineHeight: 1.6 }}>{vocabModal.root_data.example}</div>
                        {vocabModal.root_data.example_translation && (
                          <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 3 }}>{vocabModal.root_data.example_translation}</div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* 버튼 */}
                <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                  <button onClick={handleVocabSave} style={{
                    flex: 1, background: 'var(--accent)', color: 'white',
                    padding: '12px', borderRadius: 8, fontSize: 14, fontWeight: 600, border: 'none',
                  }}>
                    단어장에 저장
                  </button>
                  <button onClick={() => { setVocabModal(null); setVocabSaved(false) }} style={{
                    padding: '12px 18px', borderRadius: 8, fontSize: 14,
                    background: 'var(--bg3)', border: '1px solid var(--border)', color: 'var(--text2)',
                  }}>
                    취소
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 시험 모드 이동 버튼 */}
      {isExamMode && (
        <div style={{ display: 'flex', gap: 8 }}>
          {current > 0 && (
            <button onClick={handleExamPrev} style={{
              flex: 1, background: 'var(--bg3)', color: 'var(--text)',
              padding: '14px', borderRadius: 8, fontSize: 14, border: '1px solid var(--border)',
            }}>
              ← 이전
            </button>
          )}
          {current + 1 < questions.length ? (
            <button onClick={handleExamNext} style={{
              flex: 1, background: 'var(--accent)', color: 'white',
              padding: '14px', borderRadius: 8, fontSize: 15, fontWeight: 600,
            }}>
              다음 →
            </button>
          ) : (
            <button onClick={handleSubmitClick} style={{
              flex: 1,
              background: answeredCount === questions.length ? 'var(--correct)' : 'var(--accent)',
              color: 'white', padding: '14px', borderRadius: 8, fontSize: 15, fontWeight: 600,
            }}>
              {answeredCount < questions.length
                ? `제출 (${questions.length - answeredCount}문제 미답변)`
                : '제출 →'}
            </button>
          )}
        </div>
      )}

      {/* 일반 모드 버튼 */}
      {!isExamMode && !result && (
        <button onClick={() => handleNext(true)} style={{
          width: '100%', background: 'transparent', color: 'var(--text2)',
          padding: '12px', borderRadius: 8, fontSize: 14,
          border: '1px dashed var(--border)', cursor: 'pointer', marginTop: 8,
        }}>
          건너뛰기 →
        </button>
      )}
      {!isExamMode && result && (
        <button onClick={() => handleNext()} style={{
          width: '100%', background: 'var(--accent)', color: 'white',
          padding: '14px', borderRadius: 8, fontSize: 15, fontWeight: 600,
          transition: 'opacity 0.15s',
        }}
          onMouseEnter={e => e.currentTarget.style.opacity = '0.85'}
          onMouseLeave={e => e.currentTarget.style.opacity = '1'}
        >
          {current + 1 >= questions.length ? '결과 보기' : '다음 문제 →'}
        </button>
      )}
    </div>
  )
}
