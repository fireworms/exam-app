"""관리자 비밀번호 + 관리자 토큰.

- 비번은 exam_admin 테이블에 sha256 해시로 1행 저장(서비스키만 접근, RLS deny).
  프론트 번들에 평문이 박히지 않도록 서버에서만 검증한다.
- /api/admin/verify 성공 시 서명 토큰을 발급 → 프론트가 `X-Admin-Token` 헤더로 보낸다.
  `admin_only` 의존성이 이 토큰을 검사하므로 관리자 화면 잠금이 UX가 아니라 실제 차단이 된다.
- 토큰 = user_id.만료.HMAC — 서명에 현재 비번 해시를 섞어서 비번을 바꾸면 기존 토큰이 전부 무효.
"""
import hashlib
import hmac
import os
import time

from fastapi import Depends, Header, HTTPException

from db import get_supabase, db_exec
from auth import get_token_payload

TOKEN_TTL = 12 * 3600


def hash_pw(pw: str) -> str:
    return hashlib.sha256(pw.encode()).hexdigest()


def admin_hash(sb=None) -> str:
    """저장된 관리자 비번 해시. 행이 없으면 env ADMIN_PW_INIT로 최초 시드.
    조회 실패나 미설정 시 기본값으로 열어주지 않고 503."""
    sb = sb or get_supabase()
    try:
        res = db_exec(sb.table("exam_admin").select("password_hash").eq("id", 1))
    except Exception:
        raise HTTPException(status_code=503, detail="관리자 비밀번호를 확인할 수 없어요")
    if res.data:
        return res.data[0]["password_hash"]
    init = os.getenv("ADMIN_PW_INIT")
    if not init:
        raise HTTPException(status_code=503, detail="관리자 비밀번호가 설정되지 않았어요")
    h = hash_pw(init)
    db_exec(sb.table("exam_admin").insert({"id": 1, "password_hash": h}))
    return h


def _sign(user_id: str, exp: int, pw_hash: str) -> str:
    key = (os.environ["SUPABASE_SERVICE_KEY"] + pw_hash).encode()
    return hmac.new(key, f"{user_id}.{exp}".encode(), hashlib.sha256).hexdigest()


def issue_token(user_id: str, pw_hash: str) -> str:
    exp = int(time.time()) + TOKEN_TTL
    return f"{user_id}.{exp}.{_sign(user_id, exp, pw_hash)}"


def admin_only(payload: dict = Depends(get_token_payload),
               x_admin_token: str = Header(None)) -> str:
    """회원 + 관리자 비번 인증(토큰) 필요. 토큰은 발급받은 유저 본인 것만 유효."""
    if payload.get("is_anonymous"):
        raise HTTPException(status_code=403, detail="회원 전용 기능이에요")
    user_id = payload["sub"]
    denied = HTTPException(status_code=403, detail="관리자 인증이 필요해요 — 관리자 페이지를 다시 잠금 해제해주세요")
    try:
        uid, exp, sig = (x_admin_token or "").split(".")
        exp = int(exp)
    except ValueError:
        raise denied
    if uid != user_id or exp < time.time():
        raise denied
    if not hmac.compare_digest(sig, _sign(uid, exp, admin_hash())):
        raise denied
    return user_id
