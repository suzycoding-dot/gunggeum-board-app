# 궁금해요 게시판 (안드로이드 앱)

https://gunggeumhaeyo-board.netlify.app 게시판을 앱으로 여는 안드로이드 앱입니다.

- Claude 계정 없이 닉네임만으로 사용
- 15분마다 새 질문/댓글을 확인해 앱 아이콘에 NEW 표시(알림 배지)
- 질문(4장까지)과 댓글(2장까지)에 사진 올리기 — 갤러리에서 고르거나 카메라로 찍기
- 설치 파일: Releases 의 `gunggeum-board.apk`

## 웹 게시판 (web/)

- `web/public` — 화면(HTML/CSS/JS), `web/netlify/functions/api.mjs` — 서버(API)
- Netlify가 이 저장소에서 자동 배포합니다. 관리자 비밀번호는 Netlify 환경 변수 `ADMIN_PASSWORD`.
