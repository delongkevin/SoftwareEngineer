FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MMO_HOST=0.0.0.0 \
    PORT=8055 \
    MMO_DATA_DIR=/data \
    ALLOW_PUBLIC_BENCH=0

WORKDIR /app

COPY server/ ./server/
COPY client/ ./client/

RUN useradd -m -u 10001 maplewood \
    && mkdir -p /data \
    && chown -R maplewood:maplewood /app /data

USER maplewood

EXPOSE 8055

VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD python3 -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", \"8055\")}/healthz', timeout=3)" || exit 1

CMD ["python3", "server/server.py"]
