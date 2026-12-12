/**
 * AirScribe AI — Named Constants
 * §4.2: "No magic numbers. All numeric constants defined in constants.ts with JSDoc explaining the rationale."
 * §4.3: src/constants.ts
 */

// ─── MediaPipe Configuration (§5.1) ─────────────────────────────────────────

/** Max hands to detect. Single-hand use case reduces compute. §5.1 */
export const MAX_NUM_HANDS = 1;

/** Full model complexity for cursive detection accuracy. §5.1 */
export const MODEL_COMPLEXITY = 1;

/** Balanced detection confidence — avoids false positives. §5.1 */
export const MIN_DETECTION_CONFIDENCE = 0.75;

/** Slightly lower than detection; allows recovery from brief occlusion. §5.1 */
export const MIN_TRACKING_CONFIDENCE = 0.65;

// ─── Gesture Thresholds (§5.3) ──────────────────────────────────────────────

/** Drawing gesture confidence threshold (0–1 extension score). §5.3 */
export const DRAW_GESTURE_THRESHOLD = 0.5;

/**
 * A finger counts as extended when its tip is at least this many times farther from the
 * wrist than its PIP joint. Ratio-based, so it is independent of hand size and rotation.
 */
export const FINGER_EXTENSION_RATIO = 1.2;

/** Extra ratio (above 1.0) at which the draw-gesture extension score saturates at 1. §5.3 */
export const DRAW_EXTENSION_SPAN = 0.4;

/** Thumb counts as extended when tip→index-MCP distance exceeds this fraction of palm size. */
/** A finger counts as curled below this wrist→tip / wrist→PIP ratio (real curled fingers seen from the front sit around 0.9–1.1). */
export const FINGER_CURL_RATIO = 1.15;

export const THUMB_EXTENSION_RATIO = 0.7;

/** Consecutive frames a gesture must be seen before it starts (debounce). */
export const GESTURE_ENTER_FRAMES = 3;

/** Consecutive frames a gesture must be missing before it ends (hysteresis). */
export const GESTURE_EXIT_FRAMES = 3;

/** Draw gesture needs more tolerance to brief tracking glitches mid-stroke. */
export const DRAW_EXIT_FRAMES = 8;

/** Minimum ms between two firings of the same discrete gesture action. */
export const GESTURE_COOLDOWN_MS = 800;

/** Palm clear gesture hold time in ms to prevent accidental clears. §5.3 */
export const PALM_CLEAR_HOLD_MS = 400;

/** A fist must be held this long to pause/resume — closing the hand after a stroke must not pause. */
export const FIST_PAUSE_HOLD_MS = 1000;

/** |z| of the unit palm normal above which the palm is considered facing the camera. §5.3 */
export const PALM_NORMAL_Z_THRESHOLD = 0.5;

// ─── Stroke Processing (§5.4, §5.5) ─────────────────────────────────────────

/** Initial stroke buffer capacity in points; the buffer grows by doubling. §4.4 */
export const STROKE_BUFFER_SIZE = 512;

/** Outlier rejection: points > N standard deviations from rolling mean velocity. §5.4 */
export const OUTLIER_STD_DEVS = 3;

/** Rolling window (in kept steps) used to estimate mean/std velocity for outlier rejection. §5.4 */
export const OUTLIER_WINDOW = 15;

/** Ramer-Douglas-Peucker epsilon for temporal downsampling. §5.4 */
export const RDP_EPSILON = 0.005;

/** Maximum points per stroke after downsampling. §5.4 */
export const MAX_POINTS_PER_STROKE = 100;

/** Catmull-Rom spline tension parameter. §5.4 */
export const CATMULL_ROM_TENSION = 0.5;

/** Interpolated samples per segment when smoothing with Catmull-Rom. §5.4 */
export const CATMULL_ROM_STEPS = 10;

/** CNN input grid size in pixels. §5.4 */
export const CNN_INPUT_SIZE = 64;

/** Padding on each side of the 64×64 grid. §5.4 */
export const CNN_INPUT_PADDING = 4;

/** Minimum viable stroke threshold — strokes below this are noise. §5.5 */
export const MIN_STROKE_POINTS = 10;

/** Occlusion buffer hold time in ms before auto-completing stroke when the hand is lost. §5.5 */
export const OCCLUSION_BUFFER_MS = 800;

/** Delay in ms before a deliberate pen-up (hand still tracked) completes the stroke. */
export const STROKE_END_MS = 250;

/** Pause in ms after the last stroke before the buffered strokes are recognised as one character. */
export const CHAR_PAUSE_MS = 500;

/** Pause in ms after the last character before the pending characters are committed as a word. */
export const WORD_PAUSE_MS = 1500;

/** A new stroke starting this fraction of the current glyph width to the right begins a new character. */
export const CHAR_GAP_RATIO = 0.25;

/** Hard cap on points in one stroke; the stroke is split beyond it. */
export const MAX_STROKE_POINTS = 4096;

/** Total float values in preprocessed tensor (64×64). §5.4 */
export const TENSOR_SIZE = 4096;

// ─── Recognition & Confidence (§6.1, §6.3) ──────────────────────────────────

/** Identifier of the bundled base model (file: public/models/<id>.onnx). §6.4 */
export const DEFAULT_MODEL_ID = 'base-cnn-v1';

/** High confidence threshold — predictions above this are accepted as-is. §3.3 */
export const HIGH_CONFIDENCE_THRESHOLD = 0.92;

/** Low confidence threshold — below this triggers NLP + correction UI. §6.3, §3.3 */
export const MIN_CONFIDENCE = 0.85;

// ─── Self-Learning (§6.5) ───────────────────────────────────────────────────

/** Minimum pending feedback samples to trigger training. §6.5 */
export const TRAIN_SAMPLE_THRESHOLD = 50;

/** Minimum hours since last training before allowing retrain. §6.5 */
export const TRAIN_COOLDOWN_HOURS = 1;

/** Fraction of feedback samples held out (deterministically, by stroke id) for validation. §6.4 */
export const HOLDOUT_FRACTION = 0.2;

/** Minimum held-out samples needed for a meaningful validation. §6.4 */
export const MIN_HOLDOUT_SAMPLES = 5;

/** Regression delta threshold — model rejected if accuracy drops more than this. §6.4 */
export const REGRESSION_THRESHOLD = -0.01;

/** Canary traffic percentage for new model. §6.4 */
export const CANARY_TRAFFIC_PERCENT = 0.10;

/** Canary observation period in hours. §6.4 */
export const CANARY_PERIOD_HOURS = 24;

/** Model validation dataset size. §6.4 */
export const VALIDATION_SET_SIZE = 1000;

/** Maximum days to retain rolled-back models. §6.4 */
export const MODEL_RETENTION_DAYS = 30;

// ─── API (§7.1) ─────────────────────────────────────────────────────────────

/** API base URL. §7.1 */
export const API_BASE_URL = 'https://api.airscribe.ai/v1';

/** Rate limit for /predict endpoint. §7.1 */
export const PREDICT_RATE_LIMIT = 60; // per minute

/** Rate limit for /train endpoint. §7.1 */
export const TRAIN_RATE_LIMIT = 5; // per hour

/** Predict timeout in ms. §7.1 */
export const PREDICT_TIMEOUT_MS = 5000;

/** Train timeout in ms. §7.1 */
export const TRAIN_TIMEOUT_MS = 120_000;

// ─── Retry Configuration (§8.2) ─────────────────────────────────────────────

/** Maximum retry attempts for inference. §8.2 */
export const MAX_RETRY_ATTEMPTS = 3;

/** Base delay for exponential backoff in ms. §8.2 */
export const RETRY_BASE_DELAY_MS = 100;

// ─── Performance (§11.1) ────────────────────────────────────────────────────

/** Target end-to-end latency in ms. §1.3 */
export const TARGET_E2E_LATENCY_MS = 150;

/** Target minimum FPS. §1.3 */
export const TARGET_MIN_FPS = 28;

/** Target character recognition accuracy. §1.3 */
export const TARGET_CHAR_ACCURACY = 0.92;

/** Target gesture recognition accuracy. §1.3 */
export const TARGET_GESTURE_ACCURACY = 0.95;

/** Maximum acceptable memory growth over 10 minutes in bytes. §1.3 */
export const MAX_MEMORY_GROWTH_10MIN = 50 * 1024 * 1024; // 50MB

// ─── NLP (§6.3) ─────────────────────────────────────────────────────────────

/** Maximum edit distance for SymSpell spell correction. §6.3 */
export const SYMSPELL_MAX_DISTANCE = 2;

/** Number of autocomplete suggestions shown. §6.3 */
export const SUGGESTION_COUNT = 3;

/** Context window for trigram model (previous N tokens). §6.3 */
export const TRIGRAM_CONTEXT_WINDOW = 2;

// ─── Data Retention (§9.1) ──────────────────────────────────────────────────

/** Auto-purge completed strokes older than N days. §4.5 */
export const STROKE_RETENTION_DAYS = 30;

/** Auto-purge feedback data older than N days. §9.1 */
export const FEEDBACK_RETENTION_DAYS = 90;

// ─── UI (§2.7, §3.2) ───────────────────────────────────────────────────────

/** Minimum touch target size in pixels. §2.7 */
export const MIN_TOUCH_TARGET_PX = 44;

/** Control chrome height in pixels. §3.1 */
export const CHROME_HEIGHT_PX = 48;

/** Sentry session replay max buffer in seconds. §4.5 */
export const SENTRY_REPLAY_BUFFER_S = 60;

/** Beam search width for CRNN decoding. §6.1 */
export const BEAM_SEARCH_WIDTH = 5;

// ─── Calibration (§3.2) ─────────────────────────────────────────────────────

/** Reference characters for calibration — selected for stroke diversity. §3.2 Step 2 */
export const CALIBRATION_CHARS = ['A', 'e', 'S', 'w', '3'] as const;

/** Number of calibration steps. §3.2 */
export const CALIBRATION_STEPS = 3;

/** Default sensitivity value (0-1 range). §3.2 */
export const DEFAULT_SENSITIVITY = 0.5;

/** Minimum strokes required during calibration test word. §3.2 Step 3 */
export const CALIBRATION_MIN_STROKES = 3;

