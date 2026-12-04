# Imagen de producción de la API. Se construye desde la raíz del monorepo:
#   docker build -f apps/api/Dockerfile .
FROM node:26-slim AS build
WORKDIR /repo
# Node 25+ ya no trae corepack: se instala fijado para respetar packageManager del package.json.
RUN npm install -g corepack@0.36.0 && corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@hiremind/api
# Empaqueta la API con solo sus dependencias de producción (paquetes del workspace incluidos).
RUN pnpm --filter @hiremind/api deploy --prod --legacy /out

FROM node:26-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Usuario sin privilegios.
USER node
COPY --from=build --chown=node:node /out ./
EXPOSE 8080
CMD ["node", "dist/main.js"]
