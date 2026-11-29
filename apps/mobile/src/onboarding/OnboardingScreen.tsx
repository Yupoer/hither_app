import React, { useCallback, useState } from 'react';
import type { ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../state/PreferencesContext';
import { nextStep, prevStep } from './flow';
import { writeOnboardingCompleted } from './sync';
import type { OnboardingAnswers, StepId, StepProps } from './types';
import { selectionTick } from '../utils/haptics';
import { logEvent } from '../utils/activityLog';

import IntroStep from './steps/IntroStep';
import PermissionsStep from './steps/PermissionsStep';
import ThemeStep from './steps/ThemeStep';
import RoleStep from './steps/RoleStep';
import L1PurposeStep from './steps/L1PurposeStep';
import L2DaysStep from './steps/L2DaysStep';
import L3DepartureStep from './steps/L3DepartureStep';
import { F1Step, F2Step, F3Step } from './steps/QuizStep';
import MascotStep from './steps/MascotStep';
import F4PrefsStep from './steps/F4PrefsStep';
import C1WhyStep from './steps/C1WhyStep';
import C2CompanionsStep from './steps/C2CompanionsStep';
import C3WantedStep from './steps/C3WantedStep';
import CelebrationStep from './steps/CelebrationStep';
import { MotionView, SkipInitialEntering } from '../components/MotionView';

/**
 * step id -> component. This is the whole UI surface: to reskin Onboarding,
 * swap the components imported above (and the files under steps/) without
 * touching flow.ts / content.ts / this container's state logic.
 */
const STEP_RENDERERS: Record<StepId, ComponentType<StepProps>> = {
  intro: IntroStep,
  permissions: PermissionsStep,
  theme: ThemeStep,
  role: RoleStep,
  L1_purpose: L1PurposeStep,
  L2_days: L2DaysStep,
  L3_departure: L3DepartureStep,
  F1: F1Step,
  F2: F2Step,
  F3: F3Step,
  mascot: MascotStep,
  F4_prefs: F4PrefsStep,
  C1_why: C1WhyStep,
  C2_companions: C2CompanionsStep,
  C3_wanted: C3WantedStep,
  celebration: CelebrationStep,
};

export default function OnboardingScreen({ onDone }: { onDone: () => void }) {
  const { colors } = useTheme();
  const [{ step, direction }, setPosition] = useState<{ step: StepId; direction: 'forward' | 'back' }>({ step: 'intro', direction: 'forward' });
  const [answers, setAnswers] = useState<OnboardingAnswers>({});

  const finish = useCallback((finalAnswers: OnboardingAnswers) => {
    void writeOnboardingCompleted(finalAnswers);
    logEvent('onboarding_complete', { role: finalAnswers.role, mascot: finalAnswers.mascot });
    onDone();
  }, [onDone]);

  const handleAnswer = useCallback(
    (patch: Partial<OnboardingAnswers>) => {
      const merged = { ...answers, ...patch };
      setAnswers(merged);
      const next = nextStep(step, merged);
      if (next === 'done') {
        finish(merged);
        return;
      }
      logEvent('onboarding_step', { from: step, to: next });
      selectionTick();
      setPosition({ step: next, direction: 'forward' });
    },
    [answers, step, finish],
  );

  const handleBack = useCallback(() => {
    setPosition((current) => ({ step: prevStep(current.step, answers), direction: 'back' }));
  }, [answers]);

  const handleSkip = useCallback(() => {
    logEvent('onboarding_skip', { atStep: step });
    void writeOnboardingCompleted(answers);
    onDone();
  }, [answers, step, onDone]);

  const Step = STEP_RENDERERS[step];
  return (
    <View style={[styles.stage, { backgroundColor: colors.background }]}>
      <SkipInitialEntering>
        <MotionView
          key={step}
          enter={direction}
          exit="fade"
          style={StyleSheet.absoluteFill}
        >
          <Step answers={answers} onAnswer={handleAnswer} onSkip={handleSkip} onBack={handleBack} />
        </MotionView>
      </SkipInitialEntering>
    </View>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1 } });
