-- 법령 챗봇 이용 횟수(2026-12-05) — "몇 번 쓰였는가"만 센다. 질문 내용·회원표지·접속 주소는 넣지 않는다.
-- radsafety 앱의 관리자 「사용 현황」이 이 합계를 읽어 앱 집계 옆에 보여 준다.
--   event : view_ask(질문 화면 열람) · ask(질문) · view_upcoming(개정 예정) · view_amended(최근 개정)
--   who   : member(앱 회원 입장권) · guest(로그인 없이 열리는 화면의 방문자) · admin(관리자 기기·접근 코드)
-- 실행 위치: Supabase 프로젝트 radsafety-lawbot-dev (챗봇 DB). 여러 번 실행해도 안전하다.

create table if not exists lawbot_usage_daily (
    day   date not null,
    event text not null,
    who   text not null,
    count integer not null default 0,
    primary key (day, event, who)
);

alter table lawbot_usage_daily enable row level security;   -- 정책 없음 = anon·authenticated 접근 0
revoke all on lawbot_usage_daily from anon, authenticated;
grant select, insert, update on lawbot_usage_daily to service_role;

create or replace function lawbot_usage_bump(p_event text, p_who text)
returns void
language sql
as $$
    insert into lawbot_usage_daily (day, event, who, count)
    values ((now() at time zone 'Asia/Seoul')::date, p_event, p_who, 1)
    on conflict (day, event, who) do update set count = lawbot_usage_daily.count + 1;
$$;

revoke all on function lawbot_usage_bump(text, text) from public, anon, authenticated;
grant execute on function lawbot_usage_bump(text, text) to service_role;
