"""기능별 권한 — 게스트(Supabase 익명 로그인)/회원 역할별로 기능을 켜고 끈다.

- 기능 목록·기본값은 코드(FEATURES), 관리자가 바꾼 값만 DB `exam_permissions`에 저장.
  테이블이 없거나 조회 실패면 기본값으로 동작 (sql/exam_permissions.sql).
- 문제 풀기·설정은 항상 허용(앱의 기본), 관리 기능은 항상 관리자 전용(admin_auth.admin_only) — 토글 대상 아님.
- 서버리스 인스턴스마다 30초 캐시라 변경 반영에 최대 30초 걸린다.
"""
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from auth import get_token_payload
from db import get_supabase, db_exec
from admin_auth import admin_only

# key: (라벨, 게스트 기본, 회원 기본)
FEATURES = {
    "wrong_notes":   ("오답노트", True, True),
    "scraps":        ("스크랩", True, True),
    "stats":         ("통계·풀이 기록", True, True),
    "vocab":         ("단어장", True, True),
    "vocab_analyze": ("단어 AI 분석 (Gemini 비용)", False, True),
    "report":        ("문제 신고", False, True),
    "concepts_ai":   ("개념 학습 AI 정리 (Gemini 비용)", False, True),
}
ROLES = ("guest", "member")
_CACHE_TTL = 30
_cache = {"at": 0.0, "data": None}


def _defaults() -> dict:
    return {k: {"guest": g, "member": m} for k, (_, g, m) in FEATURES.items()}


def load_permissions(force: bool = False) -> dict:
    """{feature: {"guest": bool, "member": bool}}"""
    if not force and _cache["data"] and time.time() - _cache["at"] < _CACHE_TTL:
        return _cache["data"]
    data = _defaults()
    try:
        rows = db_exec(get_supabase().table("exam_permissions").select("feature, guest, member")).data
        for r in rows:
            if r["feature"] in data:
                data[r["feature"]] = {"guest": bool(r["guest"]), "member": bool(r["member"])}
    except Exception:
        pass  # 테이블 미생성 등 — 기본값
    _cache.update(at=time.time(), data=data)
    return data


def role_of(payload: dict) -> str:
    return "guest" if payload.get("is_anonymous") else "member"


def require_feature(feature: str):
    """Depends(require_feature("scraps")) → 허용이면 user_id, 아니면 403."""
    def dep(payload: dict = Depends(get_token_payload)) -> str:
        role = role_of(payload)
        if not load_permissions()[feature][role]:
            msg = "회원가입 후 이용할 수 있어요" if role == "guest" else "현재 사용할 수 없는 기능이에요"
            raise HTTPException(status_code=403, detail=msg)
        return payload["sub"]
    return dep


def member_only(payload: dict = Depends(get_token_payload)) -> str:
    """관리 기능 — 게스트는 항상 거부."""
    if role_of(payload) == "guest":
        raise HTTPException(status_code=403, detail="회원 전용 기능이에요")
    return payload["sub"]


router = APIRouter()


@router.get("/permissions")
def my_permissions(payload: dict = Depends(get_token_payload)):
    role = role_of(payload)
    return {"role": role, "features": {k: v[role] for k, v in load_permissions().items()}}


@router.get("/admin/permissions")
def list_permissions(user_id: str = Depends(admin_only)):
    perms = load_permissions(force=True)
    return [{"key": k, "label": FEATURES[k][0], **perms[k]} for k in FEATURES]


class PermissionUpdate(BaseModel):
    feature: str
    guest: bool
    member: bool


@router.put("/admin/permissions")
def update_permissions(items: list[PermissionUpdate], user_id: str = Depends(admin_only)):
    rows = [i.model_dump() for i in items if i.feature in FEATURES]
    if not rows:
        raise HTTPException(status_code=400, detail="변경할 기능이 없어요")
    try:
        db_exec(get_supabase().table("exam_permissions").upsert(rows, on_conflict="feature"))
    except Exception:
        raise HTTPException(status_code=503, detail="권한 테이블이 없어요 — sql/exam_permissions.sql을 먼저 실행해주세요")
    return list_permissions(user_id)
