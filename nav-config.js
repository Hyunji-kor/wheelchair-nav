// 막힘 신고 공유 설정. 비워 두면 신고는 각 휴대폰에만 저장된다.
// 공유하려면 sql/nav_reports.sql을 Supabase에서 실행한 뒤, 아래 둘 중 하나를 한다.
//   1) 여기에 프로젝트 주소와 공개 키(sb_publishable_...)를 적어 올린다. 공개 키는 페이지를 연 누구나 볼 수 있다.
//   2) 비워 두고 팀에만 설정 링크를 공유한다: https://hyunji-kor.github.io/wheelchair-nav/#url=<주소>&key=<공개 키>
//      한 번 열면 그 휴대폰에 저장된다. 비밀 키(sb_secret_)는 절대 넣지 않는다(화면이 거부한다).
window.NAV_CONFIG = {url: "", key: ""};
