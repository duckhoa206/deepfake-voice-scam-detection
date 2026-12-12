FROM python:3.11-slim

WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HOST=0.0.0.0 \
    PORT=8000 \
    MAX_CONCURRENCY=1 \
    PREWARM_MODELS=1 \
    OMP_NUM_THREADS=2 \
    MKL_NUM_THREADS=2 \
    HF_HUB_OFFLINE=1

COPY backend/requirements.txt backend/requirements.txt
RUN python -m pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
        "torch==2.8.0+cpu" "torchvision==0.23.0+cpu" \
    && python -m pip install --no-cache-dir -r backend/requirements.txt \
        "Pillow==12.0.0" "transformers==4.55.4" "timm==1.0.19" \
        "numpy==2.2.6" "scipy==1.15.3" "huggingface_hub==0.36.2"

COPY backend/server.py backend/server.py
COPY backend/api/ backend/api/
COPY backend/src/ backend/src/
COPY models/voice-checkpoints.json models/voice-checkpoints.json
COPY models/checkpoints/ models/checkpoints/

USER 65534:65534
EXPOSE 8000
CMD ["python", "backend/server.py"]
