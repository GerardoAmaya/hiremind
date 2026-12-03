# Imagen base de la app del candidato. El código se monta en /app (solo lectura) al ejecutar;
# esta imagen solo fija la versión de Node y el usuario sin privilegios.
FROM node:26.13.1-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
ENV HOME=/tmp \
  NO_COLOR=1 \
  CI=1 \
  npm_config_update_notifier=false \
  npm_config_fund=false \
  npm_config_audit=false
WORKDIR /app
USER 1000:1000
CMD ["npm", "start"]
