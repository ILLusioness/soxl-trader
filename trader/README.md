# TQQQ·SOXL 7% 교체 자동매매

평소 TQQQ를 보유하고, SOXL의 최근 63거래일 수익률이 TQQQ보다 7%포인트 이상 높으면 SOXL로 바꿉니다. 반대가 되면 TQQQ로 돌아옵니다. 신호는 백테스트와 같은 `decideHold`에 교체 폭 7%포인트를 넣어 계산합니다.

메리츠증권 Open API는 모의계좌가 없습니다. 키에 묶인 계좌가 실계좌입니다. 그래서 기본값은 주문을 보내지 않고 텔레그램으로 신호만 알립니다.

## 로컬에서 신호만 보기

```bash
cd trader
npm install
npm test
npm run trade
```

키가 없으면 저장소의 과거 시세로 오늘 신호만 계산합니다.

텔레그램 명령은 `/start`, `/status`(상태), `/next`(다음 점검), `/report`(거래 보고), `/last`(다시 보기), `/seed 10000`(시드 수정), `/orders on|off`(주문 켜기·끄기)입니다. 봇 답장에는 같은 명령의 화면 아래 버튼이 붙습니다. 시드 버튼은 금액만 안내하고, `시드 수정 10000`처럼 숫자를 받아야 저장합니다. 명령은 켜 둔 `serve`가 받고, 시드와 주문 스위치는 상태 파일에 저장합니다. 일일 작업은 그 파일을 다음 실행에서 읽습니다. 주문 기본값은 꺼져 있고, 조회 전용입니다.

## 메리츠·텔레그램 준비

1. [메리츠 Open API 포털](https://openapi.imeritz.com/intro)에서 계좌를 선택하고 App Key, App Secret을 발급합니다. 해외주식 주문 권한이 있어야 합니다.
2. `MERITZ_MAC_ADDRESS`에 12자리 대문자 16진수를 고정합니다. 예: `A1B2C3D4E5F6`.
3. 텔레그램에서 `@BotFather`로 봇을 만들고 토큰을 받습니다. 봇에게 메시지를 보낸 뒤 `https://api.telegram.org/bot<토큰>/getUpdates`에서 `chat.id`를 확인합니다.
4. `env.example`을 `trader/.env`로 복사한 뒤 빈칸에 넣습니다. 이 파일은 git에 올라가지 않습니다. 채팅에도 붙이지 않습니다.

실주문 전에 `MERITZ_READ_ONLY=1`, `ORDERS=0`으로 며칠 신호를 확인합니다. 켤 때는 두 값을 `MERITZ_READ_ONLY=0`, `ORDERS=1`로 함께 바꿉니다.

## 주문 방식

뉴욕 시간 15:40–15:58, 평일에만 장마감 시장가(MOC)를 냅니다. 그 밖의 시각에는 보고만 합니다.

미국주식 매도 대금이 같은 날 매수 가능금액에 바로 잡히지 않을 수 있습니다. 교체일에는 가진 종목을 먼저 팔고, 달러가 이미 있을 때만 목표 종목을 삽니다. 달러가 없으면 다음 실행에서 매수합니다. 백테스트의 같은 날 즉시 교체보다 하루 늦을 수 있습니다. 수량은 정수만 내고, 달러의 2%는 남겨 둡니다.

TQQQ와 SOXL은 나스닥 코드 `0537`로 주문합니다.

## GCP

서울 리전 예시입니다. 프로젝트와 버킷 이름은 본인 것으로 바꿉니다.

저장소 루트에서 이미지를 만듭니다. 웹 앱용 Dockerfile이 루트에 없으므로 `-f trader/Dockerfile`을 지정합니다.

```bash
gcloud artifacts repositories create switch --repository-format docker --location asia-northeast3
gcloud builds submit --tag asia-northeast3-docker.pkg.dev/PROJECT/switch/soxl-switch -f trader/Dockerfile .

gcloud run jobs deploy soxl-switch \
  --image asia-northeast3-docker.pkg.dev/PROJECT/switch/soxl-switch \
  --region asia-northeast3 \
  --set-env-vars MERITZ_READ_ONLY=1,ORDERS=0,STATE_GCS_URI=gs://BUCKET/switch-state.json,MERITZ_MAC_ADDRESS=A1B2C3D4E5F6 \
  --set-secrets MERITZ_APP_KEY=meritz-app-key:latest,MERITZ_APP_SECRET=meritz-app-secret:latest,TELEGRAM_BOT_TOKEN=telegram-bot-token:latest,TELEGRAM_CHAT_ID=telegram-chat-id:latest

gcloud scheduler jobs create http soxl-switch-close \
  --location asia-northeast3 \
  --schedule "40 15 * * 1-5" \
  --time-zone "America/New_York" \
  --uri "https://run.googleapis.com/v2/projects/PROJECT/locations/asia-northeast3/jobs/soxl-switch:run" \
  --http-method POST \
  --oauth-service-account-email JOB_RUNNER@PROJECT.iam.gserviceaccount.com
```

상태 파일을 두는 버킷에는 이 작업의 서비스 계정에 읽기·쓰기 권한이 필요합니다. 첫 배포는 조회 전용으로 두고, 텔레그램에 신호가 도착하는 것을 확인한 다음 실주문을 켭니다.

평일 한 번 도는 Job은 텔레그램 명령을 기다리지 않습니다. 같은 이미지로 Job을 다시 배포한 뒤, 명령을 받는 서비스만 `serve`로 켜 둡니다. `STATE_GCS_URI`는 Job과 같아야 합니다.

```bash
gcloud builds submit --tag asia-northeast3-docker.pkg.dev/PROJECT/switch/soxl-switch -f trader/Dockerfile .

gcloud run jobs update soxl-switch \
  --region asia-northeast3 \
  --image asia-northeast3-docker.pkg.dev/PROJECT/switch/soxl-switch

gcloud run deploy soxl-listen \
  --image asia-northeast3-docker.pkg.dev/PROJECT/switch/soxl-switch \
  --region asia-northeast3 \
  --min-instances=1 \
  --max-instances=1 \
  --no-cpu-throttling \
  --command=npx \
  --args=tsx,run.ts,serve \
  --set-env-vars=MERITZ_READ_ONLY=1,ORDERS=0,STATE_GCS_URI=gs://BUCKET/switch-state.json \
  --set-secrets=TELEGRAM_BOT_TOKEN=telegram-bot-token:latest,TELEGRAM_CHAT_ID=telegram-chat-id:latest
```
