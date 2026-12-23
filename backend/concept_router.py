"""개념 학습 모드 — 문제별 개념 정리.

- GET /api/concepts/{question_id}: 저장된 정리가 있으면 그대로, 없으면 Gemini로 만들어 저장 후 반환.
  미리 1300여 문제를 다 만들지 않고 실제로 푼 문제만 만든다 (비용·시간 절약, 두 번째부터 즉시).
- 생성은 Gemini 비용이 들어 기능 권한 `concepts_ai`로 막는다(게스트 기본 X). 저장된 정리 읽기는 누구나.
- 캐시 테이블(sql/exam_question_concepts.sql)이 아직 없어도 생성·반환은 되고 저장만 건너뛴다.
- DELETE /api/concepts/{question_id}: 관리자 — 문제 편집 후 다시 만들게 할 때.
"""
import os
import json

from fastapi import APIRouter, HTTPException, Depends
from google import genai
from dotenv import load_dotenv

from db import get_supabase, db_exec
from auth import get_token_payload
from permissions import load_permissions, role_of
from admin_auth import admin_only

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

router = APIRouter(prefix="/concepts", tags=["concepts"])

CONCEPT_MODEL = os.getenv("CONCEPT_MODEL", "gemini-3.1-flash-lite")
_TABLE = "exam_question_concepts"
_gemini_client = None


def _get_gemini():
    global _gemini_client
    if _gemini_client is None:
        _gemini_client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
    return _gemini_client


PROMPT = """당신은 공무원·자격증 시험 강사입니다. 아래 기출 문제를 푼 수험생에게, 이 문제를 풀려면 알아야 하는 개념을 정리해 주세요.
수험생이 맞혔든 틀렸든 같은 정리를 봅니다. 찍어서 맞힌 경우도 걸러지도록, 정답 선지뿐 아니라 오답 선지에 나온 개념도 다룹니다.

과목: {subject}
문제: {question}
선지:
{choices}
정답: {answer}번
해설: {explanation}

규칙:
- 개념은 2~5개. 문제·선지에 실제로 나온 것만. 시험에 다시 나올 만한 순서로.
- name: 개념 이름 (짧게)
- summary: 한두 문장 핵심 정의
- points: 외울 포인트 2~4개 (짧은 문장, 숫자·조건·예외 위주)
- trap: 이 문제나 비슷한 문제에서 헷갈리게 내는 방식 한 줄. 없으면 null
- choice_refs: 이 개념이 나온 선지 번호 배열 (문제 본문에만 나오면 빈 배열)
- takeaway: 이 문제 전체에서 가져갈 한 줄
- 영어 문제는 문법·어휘·독해 포인트를 개념으로 잡고, 핵심 어휘는 뜻을 함께 적기
- 해설과 어긋나는 내용 금지. 확실하지 않은 사실은 쓰지 않기
- 한국어로, 짧게

JSON으로만 응답 (다른 설명 없이):
{{
  "concepts": [
    {{"name": "...", "summary": "...", "points": ["...", "..."], "trap": "..." , "choice_refs": [1, 3]}}
  ],
  "takeaway": "..."
}}"""


def _load_question(sb, question_id: int) -> dict:
    res = db_exec(sb.table("exam_questions").select(
        "id, question_text, explanation, exam_exams!inner(subject), exam_choices(number, text, is_correct)"
    ).eq("id", question_id))
    if not res.data:
        raise HTTPException(status_code=404, detail="문제를 찾을 수 없어요")
    return res.data[0]


def _build_prompt(q: dict) -> str:
    choices = sorted(q.get("exam_choices") or [], key=lambda c: c["number"])
    answer = ",".join(str(c["number"]) for c in choices if c.get("is_correct")) or "?"
    return PROMPT.format(
        subject=(q.get("exam_exams") or {}).get("subject") or "",
        question=q.get("question_text") or "",
        choices="\n".join(f"{c['number']}. {c['text']}" for c in choices),
        answer=answer,
        explanation=q.get("explanation") or "(없음)",
    )


def _parse(raw: str) -> dict:
    raw = (raw or "").strip()
    if raw.startswith("```"):
        raw = raw.split("\n", 1)[1]
        raw = raw.rsplit("```", 1)[0]
    data = json.loads(raw)
    concepts = []
    for c in data.get("concepts") or []:
        if not isinstance(c, dict) or not c.get("name"):
            continue
        concepts.append({
            "name": str(c["name"]),
            "summary": str(c.get("summary") or ""),
            "points": [str(p) for p in (c.get("points") or []) if p],
            "trap": (str(c["trap"]) if c.get("trap") else None),
            "choice_refs": [int(n) for n in (c.get("choice_refs") or []) if str(n).isdigit()],
        })
    if not concepts:
        raise ValueError("개념이 비어 있음")
    return {"concepts": concepts, "takeaway": str(data.get("takeaway") or "")}


def _generate(q: dict) -> dict:
    prompt = _build_prompt(q)
    last_err = None
    for _ in range(2):  # JSON이 깨지면 한 번 더
        try:
            resp = _get_gemini().models.generate_content(model=CONCEPT_MODEL, contents=prompt)
            return _parse(resp.text)
        except (ValueError, json.JSONDecodeError) as e:
            last_err = e
    raise HTTPException(status_code=502, detail=f"개념 정리를 만들지 못했어요 ({last_err})")


def _cached(sb, question_id: int):
    try:
        res = db_exec(sb.table(_TABLE).select("content").eq("question_id", question_id))
        return res.data[0]["content"] if res.data else None
    except Exception as e:
        print(f"[concepts] cache read skipped: {e}")  # 테이블 미생성 등
        return None


@router.get("/{question_id}")
def get_concepts(question_id: int, payload: dict = Depends(get_token_payload)):
    sb = get_supabase()
    cached = _cached(sb, question_id)
    if cached:
        return {"question_id": question_id, "cached": True, **cached}

    role = role_of(payload)
    if not load_permissions()["concepts_ai"][role]:
        msg = "회원가입 후 개념 정리를 볼 수 있어요" if role == "guest" else "지금은 개념 정리를 만들 수 없어요"
        raise HTTPException(status_code=403, detail=msg)

    content = _generate(_load_question(sb, question_id))
    try:
        db_exec(sb.table(_TABLE).upsert(
            {"question_id": question_id, "content": content, "model": CONCEPT_MODEL},
            on_conflict="question_id",
        ))
    except Exception as e:
        print(f"[concepts] cache write skipped: {e}")
    return {"question_id": question_id, "cached": False, **content}


@router.delete("/{question_id}")
def reset_concepts(question_id: int, user_id: str = Depends(admin_only)):
    try:
        db_exec(get_supabase().table(_TABLE).delete().eq("question_id", question_id))
    except Exception:
        raise HTTPException(status_code=503, detail="개념 테이블이 없어요 — sql/exam_question_concepts.sql을 먼저 실행해주세요")
    return {"success": True}
