# Dockerfile hemat biaya (CPU-only PyTorch, scale-to-zero)
# Cocok untuk Hugging Face Spaces (port 7860) maupun Google Cloud Run ($PORT).
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    VEKTORIS_CHECKPOINT_PATH=/app/ml/checkpoints/v0.1.0/model.pt

WORKDIR /app

# Install PyTorch CPU-only (jauh lebih ringan & hemat daripada image CUDA)
COPY ml/requirements-inference.txt /app/ml/requirements-inference.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir -r /app/ml/requirements-inference.txt

# Salin modul model & server FastAPI (beserta model.pt yang sudah di-training)
COPY ml /app/ml

EXPOSE 7860

CMD ["sh", "-c", "uvicorn ml.inference.app:app --host 0.0.0.0 --port ${PORT:-7860}"]
