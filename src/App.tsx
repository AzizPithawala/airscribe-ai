/**
 * AirScribe AI — Main Application
 * §3.1: Three-Zone Responsive Layout
 * Zone A — Workspace (dark, camera + canvas)
 * Zone B — Output Panel (light, recognised text)
 * Zone C — Control Chrome (48px fixed top)
 *
 * Phase 2: CalibrationWizard + inference pipeline integration
 */

import { useEffect, useRef, useCallback } from 'react';
import { Workspace } from './features/workspace/components/Workspace';
import { SessionTimeline } from './features/workspace/components/SessionTimeline';
import { CorrectionDrawer } from './features/workspace/components/CorrectionDrawer';
import { CalibrationWizard } from './features/calibration/components/CalibrationWizard';
import { shouldShowCalibration } from './features/calibration/hooks/useCalibration';
import { ChromeBar } from './shared/components/ChromeBar';
import { Toast } from './shared/components/Toast';
import { useSessionStore } from './store/sessionStore';
import { initTheme } from './store/settingsStore';
import { useTraining } from './features/training/hooks/useTraining';
import { purgeOldData } from './shared/db';

export default function App() {
  const outputPanelOpen = useSessionStore((s) => s.outputPanelOpen);
  const cameraReady = useSessionStore((s) => s.cameraReady);
  const setUIState = useSessionStore((s) => s.setUIState);
  const calibrationOpen = useSessionStore((s) => s.calibrationOpen);
  const openCalibration = useSessionStore((s) => s.openCalibration);
  const closeCalibration = useSessionStore((s) => s.closeCalibration);

  // First-launch calibration is offered once per page load (§3.2)
  const firstLaunchHandled = useRef(false);

  // §6.5: Self-learning pipeline — consent-gated, runs in background
  useTraining();

  // Initialize theme on mount (§3.5) and purge expired local data (§4.5, §9.1)
  useEffect(() => {
    initTheme();
    purgeOldData().catch((err) => console.warn('AirScribe: data purge failed', err));
  }, []);

  // Set initial UI state
  useEffect(() => {
    if (!cameraReady) {
      setUIState('no-camera');
    }
  }, [cameraReady, setUIState]);

  // §3.2: Show calibration wizard on first launch, once the camera works
  useEffect(() => {
    if (cameraReady && !firstLaunchHandled.current) {
      firstLaunchHandled.current = true;
      if (shouldShowCalibration()) openCalibration();
    }
  }, [cameraReady, openCalibration]);

  const handleCalibrationComplete = useCallback(() => {
    closeCalibration();
  }, [closeCalibration]);

  return (
    <div className="app-layout" id="app-root">
      {/* Zone C: Control Chrome — 48px fixed top (§3.1) */}
      <ChromeBar />

      {/* Main content: Zone A + Zone B */}
      <main className="zone-main">
        {/* Zone A: Workspace */}
        <Workspace />

        {/* Zone B: Output Panel (§3.1) */}
        <aside
          className={`zone-output ${outputPanelOpen ? 'zone-output--open' : ''}`}
          id="output-panel"
          role="complementary"
          aria-label="Recognised text output"
        >
          <SessionTimeline />
        </aside>
      </main>

      {/* Correction Drawer (§3.2) */}
      <CorrectionDrawer />

      {/* Toast notifications */}
      <Toast />

      {/* CalibrationWizard (§3.2: shown on first launch) */}
      {calibrationOpen && (
        <CalibrationWizard
          onComplete={handleCalibrationComplete}
          cameraReady={cameraReady}
        />
      )}
    </div>
  );
}
