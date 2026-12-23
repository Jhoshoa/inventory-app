#!/bin/sh
set -e

# Migra hasta la última versión; si la base es más nueva que este código (vuelta atrás
# de imagen), avisa y arranca igual en vez de reiniciarse sin parar.
python -m scripts.migrate_on_start

exec gunicorn src.main:app \
    --worker-class uvicorn.workers.UvicornWorker \
    --workers "${WORKERS:-4}" \
    --bind "0.0.0.0:${PORT:-8001}" \
    --timeout 120 \
    --graceful-timeout 30 \
    --keep-alive 5 \
    --max-requests 1000 \
    --max-requests-jitter 100 \
    --access-logfile "-" \
    --error-logfile "-" \
    --log-level "${LOG_LEVEL:-info}"
