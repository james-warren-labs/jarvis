/**
 * Public-facing product branding.
 *
 * The assistant is presented to users as `jarvis-2.0-mini`. The engine behind
 * it is whatever Gemini model the server resolved (see `primaryModel()`), and
 * that raw id stays in `/api/status` as `model` for debugging — it is just no
 * longer what the UI shows.
 */
export const MODEL_LABEL = "jarvis-2.0-mini";
