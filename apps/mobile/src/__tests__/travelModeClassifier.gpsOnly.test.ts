import { defineTravelModeVariant } from './fixtures/travelModeClassifierSuite';

defineTravelModeVariant({ label: 'GPS only', motionActivity: false, every: 1 }, true);
