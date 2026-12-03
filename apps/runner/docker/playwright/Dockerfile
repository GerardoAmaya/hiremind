# Imagen de tests ocultos FULLSTACK: Playwright oficial (Chromium incluido) + @playwright/test fijado.
# La versión de la imagen y la de @playwright/test deben coincidir (los navegadores van ligados).
# Build:  docker build -t hiremind-runner-playwright:1.65.2 apps/runner/docker/playwright
FROM mcr.microsoft.com/playwright:v1.65.2-noble

ENV CI=1 \
    NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    HOME=/tmp

WORKDIR /runner

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts \
 && npm cache clean --force \
 && mkdir -p /runner/tests /results \
 && chown pwuser:pwuser /results

COPY playwright.config.ts ./

# Usuario sin privilegios que trae la imagen oficial.
USER pwuser

# Los tests ocultos se montan en /runner/tests (solo lectura); /runner/node_modules resuelve
# `@playwright/test` desde ahí. El informe JSON queda en /results/report.json.
ENTRYPOINT ["node", "/runner/node_modules/@playwright/test/cli.js", "test", "--config", "/runner/playwright.config.ts"]
