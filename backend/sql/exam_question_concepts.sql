-- 개념 학습 모드 — 문제별 개념 정리 캐시 (backend/concept_router.py).
-- 첫 조회 때 Gemini로 만들어 저장하고, 다음부터는 저장된 걸 그대로 쓴다.
-- 문제를 편집하면 해당 행을 지워 다시 만들게 한다 (DELETE /api/concepts/{id}, 관리자).
create table if not exists exam_question_concepts (
  question_id bigint primary key references exam_questions(id) on delete cascade,
  content     jsonb not null,          -- {"concepts":[{name, summary, points[], trap}], "takeaway": "..."}
  model       text,
  created_at  timestamptz default now()
);

alter table exam_question_concepts enable row level security;
-- 정책 없음 → anon/authenticated 거부, 서비스 롤(백엔드)만 접근.
