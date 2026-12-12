/**
 * AirScribe AI — useInference Hook
 * Starts the preprocessing worker + ONNX runtime and exposes a CharacterPipeline
 * (stroke → character → word) wired to them.
 *
 * §4.4: "React state is only updated on discrete events: word completion, gesture detection, error"
 * §5.4: "Main thread receives only the final Float32Array(4096)"
 */

import { useEffect, useMemo, useRef } from 'react';
import * as Comlink from 'comlink';
import { useSessionStore } from '../../../store/sessionStore';
import { useModelStore } from '../../../store/modelStore';
import { recognitionService } from '../../recognition/services/RecognitionService';
import type { PreprocessingAPI } from '../../../workers/preprocessing.worker';
import { CharacterPipeline, type PipelineDeps } from '../CharacterPipeline';

interface UseInferenceOptions {
  /** Called when a word is committed (the page is "turned"), e.g. to clear the ink. */
  onWordCommitted?: () => void;
}

/** Placeholder until the effect attaches the real dependencies. */
const UNATTACHED: PipelineDeps = {
  preprocess: () => Promise.reject(new Error('Pipeline not attached')),
  predict: () =>
    Promise.resolve({ text: null, confidence: 0, alternatives: [], modelId: '', latencyMs: 0, error: 'NOT_READY' }),
  isReady: () => false,
};

export function useInference({ onWordCommitted }: UseInferenceOptions = {}) {
  const remoteRef = useRef<Comlink.Remote<PreprocessingAPI> | null>(null);
  const onWordCommittedRef = useRef(onWordCommitted);

  useEffect(() => {
    onWordCommittedRef.current = onWordCommitted;
  }, [onWordCommitted]);

  // Dependencies are attached in an effect below: the closures read refs, which must not
  // happen while rendering.
  const pipeline = useMemo(() => new CharacterPipeline(UNATTACHED), []);

  useEffect(() => {
    pipeline.setDeps({
      preprocess: (strokes) => {
        const remote = remoteRef.current;
        if (!remote) return Promise.reject(new Error('Preprocessing worker not ready'));
        return remote.preprocessCharacter(Comlink.transfer(strokes, strokes.map((s) => s.buffer)));
      },
      predict: (tensor) => {
        const { inferenceMode, activeModelId } = useModelStore.getState();
        return recognitionService.predict(tensor, inferenceMode, activeModelId);
      },
      isReady: () => recognitionService.isReady(),
      onWordCommitted: () => onWordCommittedRef.current?.(),
    });
  }, [pipeline]);

  // Start the worker and ONNX runtime. The recogniser is an app-lifetime singleton with an
  // idempotent initialize(), so StrictMode's mount → unmount → mount cannot dispose it.
  useEffect(() => {
    let cancelled = false;
    const model = useModelStore.getState();
    const session = useSessionStore.getState();

    const worker = new Worker(new URL('../../../workers/preprocessing.worker.ts', import.meta.url), {
      type: 'module',
    });
    remoteRef.current = Comlink.wrap<PreprocessingAPI>(worker);
    model.setLoadingProgress(30);

    void (async () => {
      try {
        model.setLoadingProgress(50);
        const result = await recognitionService.initialize();
        if (cancelled) return;
        model.setLoadingProgress(90);

        if (!result.ok) {
          model.setModelError(result.error);
          model.setModelReady(false);
          session.showToast(`Recognition unavailable: ${result.error}`, 'error');
          return;
        }

        const provider = recognitionService.getExecutionProvider();
        if (provider === 'webgpu' || provider === 'wasm' || provider === 'mock') {
          model.setExecutionProvider(provider);
        }
        if (recognitionService.isDemo()) {
          // Be honest in the UI: this is not a trained model
          model.setModelError('Demo mode — no trained model installed (see public/models/README.md)');
          session.showToast('Demo mode: no trained model installed', 'info');
        } else {
          model.setModelError(null);
        }
        model.setModelReady(true);
        model.setLoadingProgress(100);
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : 'Inference init failed';
        model.setModelError(message);
        session.showToast(`Model error: ${message}`, 'error');
      }
    })();

    return () => {
      cancelled = true;
      worker.terminate();
      remoteRef.current = null;
    };
  }, []);

  useEffect(() => {
    pipeline.activate();
    return () => pipeline.dispose();
  }, [pipeline]);

  return pipeline;
}
