FROM node:22-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# Verify the actual runtime FFmpeg binary and bounded production encoder
# on synthetic fixtures before Render can start this image.
COPY src/video-policy.ts ./src/video-policy.ts
COPY tests/video-policy.test.mjs ./tests/video-policy.test.mjs
RUN node --experimental-strip-types --test tests/video-policy.test.mjs \
  && rm -rf src tests

ENV PORT=8080
USER node
EXPOSE 8080
CMD ["node", "dist/processor.js"]
