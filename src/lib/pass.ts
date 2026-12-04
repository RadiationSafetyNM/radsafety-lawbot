// 회원 입장권(2026-12-02) — radsafety 앱이 승인된 회원에게 발급하고, 여기서 확인한다.
// 두 프로젝트가 같은 비밀값(LAWBOT_PASS_SECRET)을 갖고 HMAC 서명으로 주고받는다. DB 를 공유하지 않는다.
//   입장권(앱 → 챗봇, 주소에 실려 온다):  <만료초>.<회원표지>.<서명>   수명 2분, 서명 머리말 'pass'
//   세션(챗봇 쿠키):                      <만료초>.<회원표지>.<서명>   수명 7일, 서명 머리말 'sess'
// 회원표지 = 앱이 회원 번호를 비밀값으로 섞은 해시 앞 16자. 아이디·소속 등은 넘어오지 않는다.
// 세션이 7일인 이유: 앱에서 승인이 취소된 회원이 그보다 오래 쓰지 못하게 한다(다시 들어오려면 앱 카드를 누른다).
import { createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE_M = 'lawbot_member';
export const SESSION_SEC = 60 * 60 * 24 * 7;

const secret = () =>
    process.env.LAWBOT_PASS_SECRET ?? (import.meta.env as Record<string, string | undefined>).LAWBOT_PASS_SECRET ?? '';
const sign = (kind: 'pass' | 'sess', body: string) =>
    createHmac('sha256', secret()).update(`${kind}:${body}`).digest('hex');
const now = () => Math.floor(Date.now() / 1000);

function read(kind: 'pass' | 'sess', token: string | undefined | null): string | null {
    if (!token || secret().length < 16) return null;   // 비밀값이 없으면 회원 경로는 닫힌다
    const m = /^(\d{10})\.([0-9a-f]{16})\.([0-9a-f]{64})$/.exec(token);
    if (!m) return null;
    const a = Buffer.from(m[3]), b = Buffer.from(sign(kind, `${m[1]}.${m[2]}`));
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return Number(m[1]) >= now() ? m[2] : null;
}

/** 입장권이 왜 안 맞는지 — 안내 문구를 가르기 위한 것(비밀값이나 서명은 드러내지 않는다).
 *  expired: 서명은 맞는데 2분이 지났다(다시 누르면 된다) · mismatch: 서명이 안 맞는다(두 프로젝트의 비밀값이 다르다 — 운영자 조치)
 *  closed: 이쪽에 비밀값이 없다 · malformed: 모양이 다르다 */
export function passProblem(token: string | undefined | null): 'expired' | 'mismatch' | 'closed' | 'malformed' {
    if (secret().length < 16) return 'closed';
    const m = /^(\d{10})\.([0-9a-f]{16})\.([0-9a-f]{64})$/.exec(token ?? '');
    if (!m) return 'malformed';
    const a = Buffer.from(m[3]), b = Buffer.from(sign('pass', `${m[1]}.${m[2]}`));
    return a.length === b.length && timingSafeEqual(a, b) ? 'expired' : 'mismatch';
}

/** 앱이 준 입장권을 확인한다. 맞으면 회원표지, 아니면 null. */
export const passMember = (token: string | undefined | null) => read('pass', token);
/** 세션 쿠키를 확인한다. 맞으면 회원표지, 아니면 null. */
export const sessionMember = (cookie: string | undefined | null) => read('sess', cookie);
/** 회원표지로 세션 쿠키 값을 만든다. */
export function sessionFor(member: string): string {
    const body = `${now() + SESSION_SEC}.${member}`;
    return `${body}.${sign('sess', body)}`;
}
