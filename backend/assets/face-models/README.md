# Yuz tanish modellari

- `yunet.onnx` — YuNet (yuzni topish, 5 ta nuqta), MIT litsenziyasi (Shiqi Yu), OpenCV Zoo: `face_detection_yunet_2023mar`. Loyihada bor.
- `w600k_r50.onnx` — ArcFace R50 (InsightFace `buffalo_l`, 512 o‘lchamli yuz izi). **Loyihada YO‘Q** (174 MB, repoga qo‘shilmaydi) —
  serverda qo‘lda yuklanadi. **Litsenziya: faqat notijorat tadqiqot**; tijoriy foydalanishdan oldin InsightFace bilan kelishuv kerak.

Yuklash (server):

```
cd backend/assets/face-models
curl -L -o w600k_r50.onnx https://huggingface.co/public-data/insightface/resolve/main/models/buffalo_l/w600k_r50.onnx
```

Fayl bo‘lmasa yuz tanish `ERROR` natijasi bilan to‘xtaydi (logda «Model fayli topilmadi»). Ishlatilishi: `scripts/face-worker.cjs`.
