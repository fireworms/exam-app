-- 기능별 권한 (게스트/회원). 기능 목록·기본값은 backend/permissions.py FEATURES,
-- 여기엔 관리자가 바꾼 값만 저장된다. 행이 없으면 코드 기본값.
create table if not exists exam_permissions (
  feature    text primary key,
  guest      boolean not null,
  member     boolean not null,
  updated_at timestamptz default now()
);

alter table exam_permissions enable row level security;
-- 정책 없음 → anon/authenticated 거부, 서비스 롤(백엔드)만 접근.
