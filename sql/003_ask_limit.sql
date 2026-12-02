-- 질문 횟수 제한 — 하루 한도 (2026-12-02).
--
-- 왜: 질문 한 번에 생성 호출이 1~3회 나간다(약 20~35원). 접근 코드만 통과하면 무제한이라
--     한 곳이 몰아 쓰거나 자동 호출이 붙으면 월 지출 한도(₩10,000)를 며칠 만에 비운다.
-- 규칙(숫자는 서버 코드 src/lib/limit.ts 가 넘긴다 — 환경값으로 바꿀 수 있다):
--   · 접속 주소 하나가 하루 p_ip_max 번을 넘으면 그 주소를 막는다
--   · 전체가 하루 p_all_max 번을 넘으면 모두를 막는다
--   하루 = 한국 시간 0시~24시.
-- 개인정보: IP 원문·질문 내용은 적지 않는다. sha256(소금 + IP) 앞 16자와 시각만.
-- 기록은 90일 뒤 지운다(일별 사용량을 돌아볼 수 있게 그때까지는 둔다).
--
-- 적용: Supabase SQL Editor 에서 1회 실행.

create table if not exists lawbot_ask_log (
    id  bigserial primary key,
    who text        not null,                 -- sha256(소금+IP) 앞 16자
    at  timestamptz not null default now()
);
create index if not exists lawbot_ask_log_at on lawbot_ask_log (at);
create index if not exists lawbot_ask_log_who_at on lawbot_ask_log (who, at);

alter table lawbot_ask_log enable row level security;   -- 정책 없음 = anon·authenticated 접근 0
revoke all on lawbot_ask_log from anon, authenticated;
grant select, insert, delete on lawbot_ask_log to service_role;
grant usage on sequence lawbot_ask_log_id_seq to service_role;

-- 질문 한 번을 "쓴다": 한도 안이면 적고 ok, 넘었으면 적지 않고 ip / all.
-- 세는 것과 적는 것을 한 번에 한다(동시에 들어온 요청이 한도를 함께 넘지 않게 잠근다).
create or replace function lawbot_ask_take(p_who text, p_ip_max int, p_all_max int)
returns table (state text, mine int, total int)
language plpgsql
as $$
declare
    d0 timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
    m int;
    t int;
begin
    perform pg_advisory_xact_lock(hashtext('lawbot_ask_take'));
    delete from lawbot_ask_log where at < now() - interval '90 days';
    select count(*) filter (where who = p_who), count(*) into m, t from lawbot_ask_log where at >= d0;
    if t >= p_all_max then
        return query select 'all'::text, m, t;
    elsif m >= p_ip_max then
        return query select 'ip'::text, m, t;
    else
        insert into lawbot_ask_log (who) values (p_who);
        return query select 'ok'::text, m + 1, t + 1;
    end if;
end;
$$;

revoke all on function lawbot_ask_take(text, int, int) from public, anon, authenticated;
grant execute on function lawbot_ask_take(text, int, int) to service_role;
