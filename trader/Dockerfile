FROM node:22-alpine
WORKDIR /app
COPY trader/package.json trader/package-lock.json ./trader/
WORKDIR /app/trader
RUN npm ci
WORKDIR /app
COPY src/lib/pair-signal.ts src/lib/pair-signal.ts
COPY data/soxl.json data/tqqq.json data/
COPY trader/*.ts trader/
WORKDIR /app/trader
CMD ["npx", "tsx", "run.ts"]
