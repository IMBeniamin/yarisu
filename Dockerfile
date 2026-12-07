FROM python:3.12-slim

LABEL org.opencontainers.image.source="https://github.com/IMBeniamin/yarisu"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    YARISU_HOST=0.0.0.0 \
    YARISU_PORT=8080 \
    YARISU_DB_PATH=/data/yarisu.sqlite3

WORKDIR /app
COPY . /app/
RUN python -m unittest && mkdir -p /data && chown 10001:10001 /data
USER 10001:10001

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=2).close()"]
CMD ["python", "server.py"]
