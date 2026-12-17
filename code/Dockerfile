# ClawBot : serveur de l'agent + interface web, en une image.
# Construction depuis code/ : docker compose build (ou docker build -t clawbot .)

# --- 1. interface React construite par Vite (glibc : vite et typescript 7 livrent des binaires natifs)
FROM node:22-slim AS ui
WORKDIR /ui
COPY ui/package.json ./
RUN npm install --no-audit --no-fund
COPY ui/ ./
RUN npm run build

# --- 2. agent Python
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    IQ_HOST=0.0.0.0 \
    IQ_PORT=8100 \
    IQ_RUNS_DIR=/data/runs \
    IQ_CALIBRATION_FILE=/data/calibration.json \
    IQ_CONFIG=/data/config.json
WORKDIR /app

# OpenCV sans interface graphique : pas de libGL à installer
COPY requirements.txt ./
RUN grep -v '^opencv-python' requirements.txt > /tmp/req.txt \
 && pip install -r /tmp/req.txt "opencv-python-headless>=4.10"

COPY clawbot/ clawbot/
COPY --from=ui /ui/dist ui/dist
# calibration de référence, copiée dans le volume au premier démarrage (une recalibration la remplace)
COPY calibration.json calibration.default.json
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN useradd --create-home --uid 1000 clawbot \
 && mkdir -p /data/runs && chown -R clawbot /data \
 && chmod +x /usr/local/bin/docker-entrypoint.sh
USER clawbot
VOLUME /data

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD python -c "import os,urllib.request; h=os.environ['IQ_HOST']; h='127.0.0.1' if h=='0.0.0.0' else h; urllib.request.urlopen(f'http://{h}:{os.environ[\"IQ_PORT\"]}/health', timeout=4)"

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["serve"]
