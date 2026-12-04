# Imagen de producción del gateway de voz. Se construye desde la raíz del monorepo:
#   docker build -f apps/voice/Dockerfile .
FROM node:26-slim AS build
WORKDIR /repo
# Node 25+ ya no trae corepack: se instala fijado para respetar packageManager del package.json.
RUN npm install -g corepack@0.36.0 && corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@hiremind/voice
# Empaqueta voice con solo sus dependencias de producción (paquetes del workspace incluidos).
RUN pnpm --filter @hiremind/voice deploy --prod --legacy /out

FROM node:26-slim AS runtime
ENV NODE_ENV=production
# ffmpeg codifica la grabación de la ronda (PCM -> Ogg Opus). Se instala como root, antes de USER.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Usuario sin privilegios.
USER node
COPY --from=build --chown=node:node /out ./
EXPOSE 8080
CMD ["node", "dist/main.js"]
