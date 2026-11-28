"""Embeddings locales con fastembed (ONNX, CPU). Gratis y sin APIs externas.

Modelo por defecto: paraphrase-multilingual-MiniLM-L12-v2 (384 dimensiones,
buen rendimiento en espanol). Los vectores se guardan en PostgreSQL (pgvector).
"""
from __future__ import annotations

import logging
import os
import threading

from .config import settings

log = logging.getLogger(__name__)
_model = None
_lock = threading.Lock()


def _get_model():
    global _model
    if _model is None:
        with _lock:
            if _model is None:
                from fastembed import TextEmbedding

                log.info("Cargando modelo de embeddings %s ...", settings.embedding_model)
                os.makedirs(settings.embedding_cache_dir, exist_ok=True)
                try:
                    _model = TextEmbedding(
                        model_name=settings.embedding_model,
                        cache_dir=settings.embedding_cache_dir,
                    )
                except Exception as exc:
                    raise RuntimeError(f"{exc} Causa: {_diagnose()}") from exc
                log.info("Modelo de embeddings listo")
    return _model


def _diagnose() -> str:
    """Intenta bajar un archivo chico del modelo para mostrar el error real."""
    try:
        from huggingface_hub import hf_hub_download

        hf_hub_download(
            "qdrant/paraphrase-multilingual-MiniLM-L12-v2-onnx-Q",
            "config.json",
            cache_dir=settings.embedding_cache_dir,
        )
        return "la descarga de prueba funciona; revisar espacio en disco o tiempo de descarga"
    except Exception as exc:  # noqa: BLE001
        return f"{exc.__class__.__name__}: {str(exc)[:300]}"


def embed_texts(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    model = _get_model()
    vectors = [v.tolist() for v in model.embed(texts, batch_size=32)]
    if vectors and len(vectors[0]) != settings.embedding_dim:
        raise RuntimeError(
            f"El modelo devuelve {len(vectors[0])} dimensiones y la tabla espera {settings.embedding_dim}"
        )
    return vectors


def embed_query(text: str) -> list[float]:
    return embed_texts([text])[0]


def warmup() -> None:
    try:
        embed_query("prueba")
    except Exception:  # noqa: BLE001
        log.exception("No se pudo precargar el modelo de embeddings")
