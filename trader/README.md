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

텔레그램 명령은 `/start`, `/status`(상태), `/next`(다음 점검), `/report`(거래 보고), `/last`(다시 보기), `/seed 10000`(시드 수정), `/orders on|off`(주문 켜기·끄기), `/update`(업데이트)입니다. **상태**는 TQQQ·SOXL 63일 수익률, 계좌 보유, 목표 종목·예정 주문, 시드 매수예산을 조회합니다. 봇 답장에는 같은 명령의 화면 아래 버튼이 붙습니다. **업데이트**는 VM 저장소에서 `git pull --ff-only` 한 뒤 프로세스를 종료하고, systemd가 다시 켭니다. 명령은 켜 둔 `serve`가 받고, 시드와 주문 스위치는 상태 파일에 저장합니다. 일일 작업은 cron이 같은 파일을 읽습니다. 주문 기본값은 꺼져 있고, 조회 전용입니다.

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

## GCP VM에서 돌리기 (권장)

이미 켜 둔 Compute Engine VM에 올립니다. Cloud Run처럼 이미지를 다시 구울 필요 없이, GitHub에 push한 뒤 텔레그램 **업데이트**로 `git pull`하면 됩니다.

### 1. VM에 코드 받기

SSH로 VM에 접속한 뒤 (경로는 본인 홈에 맞게):

```bash
sudo apt-get update
sudo apt-get install -y git
# Node 22가 없으면 설치합니다.
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

cd ~
git clone https://github.com/ILLusioness/soxl-trader.git
cd soxl-trader/trader
npm ci
cp env.example .env
nano .env   # TELEGRAM_*, MERITZ_*, STATE_PATH 등 채움
```

비공개 저장소면 GitHub Deploy Key 또는 `gh auth` / PAT로 clone합니다. VM에서 `git pull`이 비밀번호 없이 되어야 텔레그램 업데이트가 됩니다.

상태 파일은 로컬이면 `STATE_PATH=./state.json`, GCS를 쓰면 `STATE_GCS_URI=gs://BUCKET/switch-state.json`과 VM 서비스 계정 읽기·쓰기 권한이 필요합니다.

### 2. 텔레그램 리스너 (systemd)

[`soxl-listen.service`](soxl-listen.service)의 `USER`와 경로를 본인 계정으로 고친 뒤:

```bash
sudo cp ~/soxl-trader/trader/soxl-listen.service /etc/systemd/system/soxl-listen.service
sudo nano /etc/systemd/system/soxl-listen.service
sudo systemctl daemon-reload
sudo systemctl enable --now soxl-listen
sudo systemctl status soxl-listen
```

`Restart=always`라서 텔레그램 **업데이트**가 프로세스를 종료하면 수 초 안에 다시 뜹니다.

### 3. 일일 점검 (cron)

뉴욕 평일 15:40에 한 번 `trade`를 돌립니다.

```bash
crontab -e
```

예 (VM 타임존이 UTC일 때, 서머타임에 따라 20:40 UTC ≈ 뉴욕 15:40 EDT):

```cron
40 20 * * 1-5 cd /home/USER/soxl-trader/trader && /usr/bin/npx tsx run.ts >> /home/USER/soxl-trader/trader/cron.log 2>&1
```

더 정확히 하려면 cron 앞에 `TZ=America/New_York`를 쓰거나, systemd timer를 씁니다.

```cron
TZ=America/New_York
40 15 * * 1-5 cd /home/USER/soxl-trader/trader && /usr/bin/npx tsx run.ts >> /home/USER/soxl-trader/trader/cron.log 2>&1
```

`STATE_PATH` / `STATE_GCS_URI`는 listen과 같아야 시드·주문 스위치가 이어집니다.

### 4. 텔레그램에서 코드 갱신

1. PC에서 `main`에 push  
2. 텔레그램 **업데이트** (또는 `/update`)  
3. 봇이 `git pull` 결과를 보낸 뒤 재시작  
4. `/start`로 새 코드 확인  

의존성(`package.json`)이 바뀌면 VM에서 한 번 `cd trader && npm ci`를 실행합니다.

### 5. Cloud Run은 쓰지 않아도 됨

예전에 쓰던 `soxl-trader-listen` Cloud Run·Cloud Build는 꺼 두어도 됩니다. 같은 텔레그램 봇 토큰을 **동시에** Cloud Run과 VM에서 쓰면 `getUpdates`가 꼬입니다. VM만 쓰려면 Cloud Run listen을 중지하거나 삭제하세요.
