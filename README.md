# 신호기 생존대 (4인 협동 생존 디펜스)

## 실행
1. Node.js 18 이상 설치 (npm install 필요 없음)
2. 이 폴더에서 `node server/index.js`
3. PC는 http://localhost:3000, 같은 와이파이의 휴대폰은 터미널에 나온 주소로 접속
4. 혼자 테스트: 탭 2개에서 방 만들기 / 코드 입장
- 디버그 배속(방장만): `DEBUG=1 node server/index.js` (PowerShell: `$env:DEBUG=1; node server/index.js`)

## 배포: 화면은 GitHub Pages, 서버는 별도
1. GitHub에 새 저장소를 만들고 이 폴더의 **내용물**을 main 브랜치에 올림 (.github 폴더 포함)
2. 서버 호스팅(예: Render의 Web Service)에 같은 저장소 연결
   - Build Command: `npm install` / Start Command: `npm start`
   - 환경 변수 `ALLOWED_ORIGINS` = `https://내아이디.github.io` (저장소 경로는 빼고)
   - 배포 후 `https://서버주소/health` 가 ok인지 확인
3. 저장소 Settings > Secrets and variables > Actions > **Variables** 에 `WS_URL` = `wss://서버주소/ws`
4. Settings > Pages > Source를 **GitHub Actions**로 선택
5. Actions 탭에서 배포 워크플로 실행 (서버 주소를 바꾸면 다시 실행)

- WS_URL은 빌드 때 공개 파일에 들어감. 비밀번호나 키는 넣지 말 것
- `DEBUG`는 배포 서버에 설정하지 말 것
- Render 무료 서버는 15분간 통신이 없으면 잠들고 깨는 데 약 1분. 방은 메모리에 있어 서버가 재시작되면 사라짐
- 서버는 1대로 운영 (여러 대면 방이 나뉨)

## 구조
    shared/data.js   10 스테이지, 직업, 레시피, 웨이브, 몬스터 (밸런스 수정은 여기)
    server/index.js  방, 로비, 재접속, 메시지 검증
    server/game.js   권위 게임 루프 (채집, 납품, 낮밤, 몬스터)
    server/ws.js     최소 WebSocket
    scripts/build.js Pages용 dist/ 생성 (WS_URL 주입)
    .github/         Pages 자동 배포
    public/          로비, 렌더링, PC/모바일 입력

## 동기화
서버 20Hz 판정, 10Hz 스냅샷. 클라이언트는 이동 입력과 행동 의도만 전송.
| 방향 | 이벤트 |
|---|---|
| C→S 로비 | create{name}, join{code,name}, resume{code,token}, job{job}, ready{ready}, stage{stage}, dup{allow}, start, leave |
| C→S 게임 | input{x,y}, act{ang}, interact{on}, slot{i}, craft{id}, eat, again, ping{at}, debug{speed} |
| S→C | welcome, lobby, start(맵), snap, inv(본인만), ev(node/toast), over, pong, err, gone |

## 20분 시간 배분
Day 1~5 각각 낮 150초 + 밤 90초 = 1200초.
이후 납품이 끝났으면 탈출 60초, 미완료면 최대 180초 추가(넘기면 패배). 그래서 최대 약 23분.

## 규칙
- 인벤토리는 개인, 신호기 창고는 팀 공용이며 인출 불가, 필요량만 납품됨
- 끊기면 캐릭터는 무적 대기, 같은 탭을 새로고침하면 복귀. 전원 끊기면 일시정지, 2분 뒤 방 삭제
- 다운 30초 안에 동료가 '납품/구조'를 누르고 있으면 구조, 아니면 신호기에서 부활(자원 절반 손실)

## 지연/부하
- 내 이동은 클라이언트 예측 후 서버 위치로 보정, 남은 객체는 보간
- 메시지 초당 60개 제한, 느린 연결은 끊고 재접속
- 다음 최적화 후보: 스냅샷을 변경분만/바이너리로 전송

## 조작
PC: WASD/방향키, 마우스 클릭 채집·공격(Space 자동 조준), 1~6 핫바, E 납품/구조, F 먹기, C 제작
모바일: 왼쪽 조이스틱, 오른쪽 버튼
