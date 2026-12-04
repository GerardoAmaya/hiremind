# Runtime python3.12 de los repos propios de empresa (F4.6). El código se monta en /app y el HOME
# persistente (dependencias de usuario de pip en ~/.local) en /home/hiremind al ejecutar; esta
# imagen solo fija la versión de Python (3.12.16, slim trixie) y el usuario sin privilegios.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
ENV HOME=/home/hiremind \
  PATH=/home/hiremind/.local/bin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  PYTHONDONTWRITEBYTECODE=1 \
  PYTHONUNBUFFERED=1 \
  PIP_DISABLE_PIP_VERSION_CHECK=1 \
  PIP_NO_INPUT=1 \
  PIP_PROGRESS_BAR=off \
  PIP_ROOT_USER_ACTION=ignore \
  CI=1
# Sin permiso sobre site-packages, pip instala solo en ~/.local (el HOME montado).
RUN mkdir -p /home/hiremind /app && chown 1000:1000 /home/hiremind /app
WORKDIR /app
USER 1000:1000
CMD ["sh"]
