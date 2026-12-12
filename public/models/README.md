# Recognition model

Drop the trained model here:

| File | Purpose |
|------|---------|
| `base-cnn-v1.onnx` | Character CNN. Input `float32 [1, 1, 64, 64]` in 0–1 (white ink on black, as rendered by `src/workers/preprocessing.ts`). Output: one score per class (logits or softmax probabilities — both are handled). |
| `labels.json` | JSON array of strings; `labels[i]` is the character for output class `i`. Must match the model's output order and length. |

`labels.json` currently lists the 62 EMNIST ByClass characters (A–Z, a–z, 0–9). Replace it together with the model.

Without `base-cnn-v1.onnx`, development builds run a clearly-flagged **demo** classifier and production builds report that the model is missing. A model is only cached by the app after it passes validation (non-empty, not an HTML error page).
