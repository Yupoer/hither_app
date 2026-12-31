const fs = require('node:fs');
const path = require('node:path');
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const glassComponents = require('./eslint-glass-components');

const noReactEffects = {
  meta: {
    type: 'problem',
    schema: [{ type: 'object', properties: { allowMountEffect: { type: 'boolean' } }, additionalProperties: false }],
    messages: { forbidden: 'React {{name}} is forbidden here. Use a domain resource with useMountEffect.' },
  },
  create(context) {
    const source = context.sourceCode;
    const forbidden = (name) => name === 'useLayoutEffect' ||
      (name === 'useEffect' && !context.options[0]?.allowMountEffect);
    const key = (node) => node?.type === 'Identifier' ? node.name :
      node?.type === 'Literal' ? node.value :
        node?.type === 'TemplateLiteral' && node.expressions.length === 0 ? node.quasis[0].value.cooked : undefined;
    const staticKey = (node, computed) => !computed || node.type !== 'Identifier' ? key(node) : undefined;
    const report = (node, name) => {
      if (forbidden(name)) context.report({ node, messageId: 'forbidden', data: { name } });
    };
    const select = (root, name) => root === 'react' ?
      (name === 'default' ? 'react' : name) : undefined;
    const patternPath = (pattern, name, path = []) => {
      if (pattern.type === 'AssignmentPattern') return patternPath(pattern.left, name, path);
      if (pattern.type === 'Identifier') return pattern.name === name ? path : undefined;
      if (pattern.type !== 'ObjectPattern') return undefined;
      for (const property of pattern.properties) {
        if (property.type !== 'Property') continue;
        const nameKey = staticKey(property.key, property.computed);
        if (nameKey === undefined) continue;
        const found = patternPath(property.value, name, [...path, nameKey]);
        if (found) return found;
      }
      return undefined;
    };
    const resolve = (node, seen = new Set()) => {
      if (!node) return undefined;
      if (['ChainExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression',
        'TSTypeAssertion'].includes(node.type)) return resolve(node.expression, seen);
      if (node.type === 'TSExternalModuleReference') return node.expression.value === 'react' ? 'react' : undefined;
      if (node.type === 'TSQualifiedName') return select(resolve(node.left, seen), key(node.right));
      if (node.type === 'MemberExpression') return select(resolve(node.object, seen), staticKey(node.property, node.computed));
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier' &&
          node.callee.name === 'require' && node.arguments[0]?.value === 'react') {
        let scope = source.getScope(node);
        while (scope) {
          const variable = scope.set.get('require');
          if (variable?.defs.length) return undefined;
          scope = scope.upper;
        }
        return 'react';
      }
      if (node.type !== 'Identifier') return undefined;
      let scope = source.getScope(node);
      while (scope && !scope.set.has(node.name)) scope = scope.upper;
      const variable = scope?.set.get(node.name);
      if (!variable || seen.has(variable)) return undefined;
      const nextSeen = new Set([...seen, variable]);
      for (const def of variable.defs) {
        if (def.type === 'ImportBinding' &&
            def.parent.importKind !== 'type' && def.node.importKind !== 'type') {
          if (def.parent.type === 'TSImportEqualsDeclaration') {
            return resolve(def.parent.moduleReference, nextSeen);
          }
          if (def.parent.type === 'ImportDeclaration' && def.parent.source.value === 'react') {
            return def.node.type === 'ImportSpecifier' ? select('react', key(def.node.imported)) : 'react';
          }
        }
        if (def.type === 'Variable') {
          const path = patternPath(def.node.id, node.name);
          if (path) return path.reduce(select, resolve(def.node.init, nextSeen));
        }
      }
      return undefined;
    };
    const checkPattern = (node, root) => {
      if (node.type === 'AssignmentPattern') return checkPattern(node.left, root);
      if (node.type !== 'ObjectPattern') return;
      for (const property of node.properties) {
        if (property.type !== 'Property') continue;
        const value = select(root, staticKey(property.key, property.computed));
        report(property, value);
        checkPattern(property.value, value);
      }
    };
    return {
      ImportDeclaration(node) {
        if (node.source.value !== 'react' || node.importKind === 'type') return;
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportSpecifier' && specifier.importKind !== 'type') report(specifier, key(specifier.imported));
        }
      },
      TSImportEqualsDeclaration(node) {
        if (node.importKind !== 'type') report(node, resolve(node.moduleReference));
      },
      MemberExpression(node) { report(node, resolve(node)); },
      VariableDeclarator(node) { checkPattern(node.id, resolve(node.init)); },
      ExportNamedDeclaration(node) {
        if (node.source?.value !== 'react' || node.exportKind === 'type') return;
        for (const specifier of node.specifiers) {
          if (specifier.exportKind !== 'type') {
            const name = key(specifier.local);
            report(specifier, name === 'default' ? 'useLayoutEffect' : name);
          }
        }
      },
      ExportAllDeclaration(node) {
        if (node.source.value === 'react' && node.exportKind !== 'type') report(node, 'useLayoutEffect');
      },
    };
  },
};

const GLASS_COMPONENTS = glassComponents(path.join(__dirname, 'src'));

const noFadingGlass = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      forbidden: 'iOS 26 glass under an ancestor that fades up from opacity 0 stays see-through. Move the glass out of the faded element and fade only its content, or slide the element instead.',
    },
  },
  create(context) {
    const source = context.sourceCode;
    const definitions = (node) => {
      let scope = source.getScope(node);
      while (scope && !scope.set.has(node.name)) scope = scope.upper;
      return scope?.set.get(node.name)?.defs.filter(def => def.type === 'Variable' || def.type === 'FunctionName')
        .map(def => def.type === 'Variable' ? def.node.init : def.node.body).filter(Boolean) ?? [];
    };
    const some = (node, match, seen = new Set()) => {
      if (!node || seen.has(node)) return false;
      seen.add(node);
      if (match(node)) return true;
      if ((node.type === 'JSXIdentifier' || node.type === 'Identifier') && definitions(node).some(def => some(def, match, seen))) return true;
      return (source.visitorKeys[node.type] ?? []).some(key => [node[key]].flat().some(child => child && some(child, match, seen)));
    };
    const isGlass = (node) => node.type === 'JSXIdentifier' && GLASS_COMPONENTS.has(node.name);
    const fadesOpacity = (node) => node.type === 'CallExpression' && node.callee.name === 'useAnimatedStyle' &&
      some(node.arguments[0], child => child.type === 'Property' && child.key.name === 'opacity' && child.value.type !== 'Literal');
    const fades = (attribute) => {
      if (attribute.type !== 'JSXAttribute') return false;
      if (attribute.name.name === 'enter' || attribute.name.name === 'entering') return !some(attribute.value, node =>
        node.type === 'Identifier' && /^(Slide|Zoom)In/.test(node.name));
      if (attribute.name.name === 'animationType') return attribute.value.value === 'fade';
      return attribute.name.name === 'style' && some(attribute.value, fadesOpacity);
    };
    return {
      JSXElement(node) {
        if (node.openingElement.attributes.some(fades) && node.children.some(child => some(child, isGlass))) {
          context.report({ node: node.openingElement, messageId: 'forbidden' });
        }
      },
    };
  },
};

const squareShadow = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { forbidden: 'A boxShadow without borderRadius draws a rectangle behind rounded content. Give the style the radius of what it holds.' },
  },
  create(context) {
    return {
      "CallExpression[callee.object.name='StyleSheet'][callee.property.name='create'] > ObjectExpression > Property > ObjectExpression"(node) {
        const has = name => node.properties.some(property => property.type === 'Property' && property.key.name === name);
        if (has('boxShadow') && !has('borderRadius')) context.report({ node, messageId: 'forbidden' });
      },
    };
  },
};

const noDoubleAssertion = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      forbidden: 'Double type assertions (e.g. `as unknown as T` or `as any as T`) bypass type safety. Validate the value with a type guard instead.',
    },
  },
  create(context) {
    const unwrap = (node) => {
      let current = node;
      while (current && (current.type === 'TSNonNullExpression' || current.type === 'ChainExpression')) {
        current = current.expression;
      }
      return current;
    };
    const check = (node) => {
      const inner = unwrap(node.expression);
      if (inner && (inner.type === 'TSAsExpression' || inner.type === 'TSTypeAssertion')) {
        context.report({ node, messageId: 'forbidden' });
      }
    };
    return {
      TSAsExpression: check,
      TSTypeAssertion: check,
    };
  },
};

const noUnvalidatedJsonParse = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      forbidden: 'JSON.parse returns `any`. Use parseStoredJson / parseStoredJsonWith (src/utils/storedJson.ts) or assign to an explicit `: unknown` binding before validating.',
    },
  },
  create(context) {
    const isUnknownType = (typeNode) => typeNode?.type === 'TSUnknownKeyword';
    const isSafeParse = (node) => {
      const parent = node.parent;
      if (!parent) return false;
      if (parent.type === 'TSAsExpression' && isUnknownType(parent.typeAnnotation)) {
        const grand = parent.parent;
        return !grand || (grand.type !== 'TSAsExpression' && grand.type !== 'TSTypeAssertion');
      }
      if (parent.type === 'VariableDeclarator' && parent.id?.typeAnnotation?.typeAnnotation) {
        return isUnknownType(parent.id.typeAnnotation.typeAnnotation);
      }
      if (parent.type === 'ConditionalExpression') {
        const grand = parent.parent;
        if (grand?.type === 'VariableDeclarator' && grand.id?.typeAnnotation?.typeAnnotation) {
          return isUnknownType(grand.id.typeAnnotation.typeAnnotation);
        }
      }
      return false;
    };
    return {
      "CallExpression[callee.object.name='JSON'][callee.property.name='parse']"(node) {
        if (!isSafeParse(node)) {
          context.report({ node, messageId: 'forbidden' });
        }
      },
    };
  },
};

const LEGACY_REACT_COMPILER_EXCEPTIONS = {
  'react-hooks/refs': [
    'src/components/AmicroButton.tsx',
    'src/components/BottomSheet.tsx',
    'src/components/DestinationReorderList.tsx',
    'src/components/DestinationSearch.tsx',
    'src/components/GroupMap.tsx',
    'src/components/OtaUpdateToast.tsx',
    'src/components/OverlaySheet.tsx',
    'src/components/useMemberMarkerMotion.ts',
    'src/screens/MapScreen.tsx',
    'src/screens/MapScreen/components/AddPlaceConfirmCard.tsx',
    'src/screens/MapScreen/components/SettingsChildSheet.ios.tsx',
    'src/screens/MapScreen/components/SettingsSheetPanel.tsx',
    'src/screens/MapScreen/components/StorePane.tsx',
    'src/screens/MapScreen/hooks/useCarouselSelection.ts',
    'src/screens/MapScreen/hooks/useCoordinationRequests.ts',
    'src/screens/MapScreen/hooks/useDeviceLocation.ts',
    'src/screens/MapScreen/hooks/useGatherCardExpansion.ts',
    'src/screens/MapScreen/hooks/useGatheringCompletion.ts',
    'src/screens/MapScreen/hooks/useGatheringWorkflow.ts',
    'src/screens/MapScreen/hooks/useGroupRole.ts',
    'src/screens/MapScreen/hooks/useJourneyNavigation.ts',
    'src/screens/MapScreen/hooks/usePendingPlaceEntrance.ts',
    'src/screens/MapScreen/hooks/usePersonalProgressSurfaces.ts',
    'src/screens/MapScreen/hooks/useRouteDraft.ts',
    'src/screens/MapScreen/hooks/useStoreEntitlements.ts',
    'src/screens/MapScreen/hooks/useStragglerReporting.ts',
    'src/screens/MapScreen/hooks/useVisitHistory.ts',
    'src/state/SessionContext.tsx',
    'src/state/useForegroundReconcile.ts',
    'src/state/useGroupNotifications.ts',
    'src/state/useGroupState.ts',
    'src/state/useJoinedGroups.ts',
    'src/state/useLiveActivity.ts',
    'src/state/useNavigationSession.ts',
    'src/state/useOrganizerExceptions.ts',
    'src/state/useStragglerAlerts.ts',
    'src/state/useSubgroupInvites.ts',
  ],
  'react-hooks/set-state-in-effect': [
    'App.tsx',
  ],
  'react-hooks/immutability': [
    'src/components/AmicroButton.tsx',
    'src/components/BottomSheet.tsx',
    'src/components/DestinationReorderList.tsx',
    'src/components/DestinationSearch.tsx',
    'src/components/GroupMap.tsx',
    'src/components/MetalforgeBackground.tsx',
    'src/components/MetalforgeStarfield.tsx',
    'src/components/OverflowMarquee.tsx',
    'src/components/OverlaySheet.tsx',
    'src/components/useMemberMarkerMotion.ts',
    'src/components/WaveLoading.tsx',
    'src/onboarding/steps/CelebrationStep.tsx',
    'src/onboarding/steps/IntroStep.tsx',
    'src/onboarding/steps/MascotStep.tsx',
    'src/onboarding/steps/PrimaryButton.tsx',
    'src/onboarding/steps/StepShell.tsx',
    'src/onboarding/steps/ThemeStep.tsx',
    'src/screens/MapScreen.tsx',
    'src/screens/MapScreen/components/Segmented.tsx',
    'src/screens/MapScreen/components/SettingsSheetPanel.tsx',
    'src/screens/MapScreen/hooks/useDeviceLocation.ts',
    'src/screens/MapScreen/hooks/useMapKitRoutes.ts',
    'src/screens/MapScreen/hooks/useMemberPresence.ts',
    'src/screens/MapScreen/hooks/usePendingPlaceEntrance.ts',
    'src/screens/MapScreen/MapScreenChromeResources.tsx',
    'src/screens/RoleSelectScreen.tsx',
    'src/state/useForegroundReconcile.ts',
    'src/state/useGroupState.ts',
    'src/state/useJoinedGroups.ts',
    'src/state/useNavigationSession.ts',
  ],
  'react-hooks/purity': [
    'src/components/AccountSheet.tsx',
    'src/components/GroupMap.tsx',
    'src/screens/LoginScreen.tsx',
    'src/screens/MapScreen.tsx',
    'src/screens/MapScreen/hooks/useMeetTimeEditor.ts',
    'src/screens/MapScreen/hooks/usePersonalProgressSurfaces.ts',
    'src/state/useLiveActivity.ts',
  ],
  'react-hooks/preserve-manual-memoization': [
    'src/screens/MapScreen.tsx',
    'src/state/useOrganizerExceptions.ts',
  ],
  'react-hooks/static-components': [
    'src/components/NativeGlassButton.tsx',
    'src/components/ReactNativeSheetHeaderAction.tsx',
  ],
  'expo/no-dynamic-env-var': [
    'src/premiumCatalog.ts',
  ],
};

// Frozen legacy ratchet allowlists: new code must not introduce `any`,
// double assertions, or unvalidated `JSON.parse`. Shrink these lists over time.
const LEGACY_TYPE_SAFETY_EXCEPTIONS = {
  '@typescript-eslint/no-explicit-any': [
    'src/api/authenticatedTransport.ts',
    'src/api/instrumentedSupabase.ts',
    'src/api/services/GroupService.ts',
    'src/components/DestinationReorderList.tsx',
    'src/components/GroupMap.tsx',
    'src/screens/MapScreen/components/FlockRow.tsx',
    'src/screens/MapScreen/components/MeetTimeChip.tsx',
    'src/screens/MapScreen/components/ProfileOverlay.tsx',
    'src/screens/MapScreen/components/RefreshLocationsButton.tsx',
    'src/screens/MapScreen/components/SettingsOverlay.tsx',
    'src/screens/MapScreen/components/SubgroupSection.tsx',
    'src/utils/styleScaling.ts',
  ],
  'hither/no-double-assertion': [
    'src/components/BottomSheet.tsx',
    'src/state/coreDataStore.ts',
    'src/state/coreOperationOutbox.ts',
    'src/state/performance.ts',
    'src/utils/activityLog.ts',
    'src/utils/destinationEmojiColor.ts',
  ],
  'hither/no-unvalidated-json-parse': [
    'src/auth/callbacks.ts',
    'src/featureTour/addPlaceTour.ts',
    'src/featureTour/routeReorderTour.tsx',
    'src/featureTour/storage.ts',
    'src/onboarding/sync.ts',
    'src/screens/MapScreen/MapScreenResources.tsx',
    'src/screens/MapScreen/components/StorePane.tsx',
    'src/screens/MapScreen/hooks/useMemberInbox.tsx',
    'src/services/premiumProjectionCache.ts',
    'src/utils/crashClass.ts',
    'src/utils/liveActivityTokenGate.ts',
    'src/utils/notificationActions.ts',
  ],
};

for (const [rule, files] of Object.entries({ ...LEGACY_REACT_COMPILER_EXCEPTIONS, ...LEGACY_TYPE_SAFETY_EXCEPTIONS })) {
  for (const file of files) {
    if (/[*?{[]/.test(file)) throw new Error(`${rule} exception must name a file, not a glob: ${file}`);
    if (!fs.existsSync(path.join(__dirname, file))) throw new Error(`${rule} exception names a missing file: ${file}`);
  }
}

const NAVIGATION_GRADE_ACCURACY =
  "MemberExpression[property.name=/^(Highest|BestForNavigation)$/]";

const RESTRICTED_SYNTAX = [
  { selector: `${NAVIGATION_GRADE_ACCURACY}[object.name=/Accuracy$/]`, message: 'Location accuracy is capped at High (see docs/product-decision-log.md).' },
  { selector: `${NAVIGATION_GRADE_ACCURACY}[object.property.name=/Accuracy$/]`, message: 'Location accuracy is capped at High (see docs/product-decision-log.md).' },
  { selector: "JSXOpeningElement[name.name=/View$/]:not([name.name=/^NativeD6/]) > JSXAttribute[name.name='testID'][value.value=/^d6-native-/]", message: 'The native pane keeps moving a removed slot, and React Native reuses a plain View elsewhere. Use NativeD6SlotView.' },
];

const ONE_GLASS = 'Glass backgrounds share one material (see docs/product-decision-log.md). Use SwiftUIGlassSurface, or D6NativeSurface for a pane that resizes under a finger.';
const GLASS_BACKGROUNDS = [
  { selector: "JSXOpeningElement[name.name='GlassView']", message: ONE_GLASS },
  { selector: "JSXOpeningElement[name.property.name='GlassView']", message: ONE_GLASS },
  { selector: "JSXOpeningElement[name.name='NativeD6SurfaceView']", message: ONE_GLASS },
  { selector: "CallExpression[callee.name='glassEffect']:not(:has(Property[key.name='interactive'][value.value=true]))", message: ONE_GLASS },
  { selector: "CallExpression[callee.name='glassEffect'] Property[key.name='tint']", message: ONE_GLASS },
];

const ONE_AUTH_EXIT = 'Provider sign-in goes through src/auth/identityProviders.ts, whose types require the nonce that the ID token was issued for.';
const ONE_GOOGLE_EXIT = 'Native Google sign-in goes through src/state/googleSignIn.ts, whose types require a hashed OIDC nonce.';
const PROVIDER_AUTH_CALL = '/^(linkIdentity|signInWithIdToken|signInWithOAuth|signInAsync)$/';
const PROVIDER_AUTH = [
  { selector: `MemberExpression[property.name=${PROVIDER_AUTH_CALL}]`, message: ONE_AUTH_EXIT },
  { selector: `MemberExpression[property.value=${PROVIDER_AUTH_CALL}]`, message: ONE_AUTH_EXIT },
  { selector: `ObjectPattern > Property[key.name=${PROVIDER_AUTH_CALL}]`, message: ONE_AUTH_EXIT },
  { selector: "ImportDeclaration[source.value='expo-apple-authentication'] > ImportSpecifier[imported.name='signInAsync']", message: ONE_AUTH_EXIT },
];
const GOOGLE_NATIVE_REQUIRE = [
  { selector: "CallExpression[callee.name='require'][arguments.0.value='@react-native-google-signin/google-signin']", message: ONE_GOOGLE_EXIT },
];
const GENERIC_AUTH_COPY = [
  { selector: "Literal[value='login.authUnavailable']", message: 'Map the failure with authErrorKey (src/auth/errorCodes.ts) so a known auth code keeps its own message.' },
];
const UNCHECKED_TRANSLATION = "This cast hides a missing translation. Type the source as TranslationKey, or narrow it with isTranslationKey.";
const TRANSLATION_CASTS = [
  { selector: "TSAsExpression[typeAnnotation.typeName.name='TranslationKey']", message: UNCHECKED_TRANSLATION },
  { selector: "CallExpression[callee.name='t'] > TSAsExpression.arguments:first-child:not([typeAnnotation.typeName.name='const'])", message: UNCHECKED_TRANSLATION },
];
const APP_SYNTAX = [...RESTRICTED_SYNTAX, ...TRANSLATION_CASTS];
const RESTRICTED_IMPORTS_PATHS = [
  { name: 'expo-glass-effect', importNames: ['GlassView'], message: ONE_GLASS },
  { name: '@react-native-google-signin/google-signin', message: ONE_GOOGLE_EXIT },
];
const RESTRICTED_IMPORTS_PATTERNS = [{
  group: ['**/googleMapsProxy'],
  message: 'Map search and routes go through src/native/maps.ts.',
}];

module.exports = defineConfig([
  expoConfig,
  {
    files: ['**/*.cjs'],
    languageOptions: { globals: { __dirname: 'readonly' } },
  },
  {
    ignores: ['ios/**', 'android/**', 'coverage/**', '**/__tests__/**', '**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  ...Object.entries(LEGACY_REACT_COMPILER_EXCEPTIONS).map(([rule, files]) => ({
    files,
    rules: { [rule]: 'off' },
  })),
  {
    files: ['src/**/*.{js,jsx,ts,tsx}'],
    plugins: {
      hither: {
        rules: {
          'no-react-effects': noReactEffects,
          'no-fading-glass': noFadingGlass,
          'no-square-shadow': squareShadow,
          'no-double-assertion': noDoubleAssertion,
          'no-unvalidated-json-parse': noUnvalidatedJsonParse,
        },
      },
    },
    rules: {
      'hither/no-react-effects': 'error',
      'hither/no-fading-glass': 'error',
      'hither/no-square-shadow': 'error',
    },
  },
  {
    files: ['App.tsx', 'index.ts'],
    plugins: {
      hither: {
        rules: {
          'no-fading-glass': noFadingGlass,
          'no-double-assertion': noDoubleAssertion,
          'no-unvalidated-json-parse': noUnvalidatedJsonParse,
        },
      },
    },
    rules: { 'hither/no-fading-glass': 'error' },
  },
  {
    files: ['src/**/*.{js,jsx,ts,tsx}', 'App.tsx', 'index.ts'],
    ignores: ['src/__tests__/**'],
    rules: {
      'no-warning-comments': ['error', { terms: ['todo', 'fixme'], location: 'anywhere' }],
      '@typescript-eslint/ban-ts-comment': ['error', {
        'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': true,
      }],
      '@typescript-eslint/no-explicit-any': 'error',
      'hither/no-double-assertion': 'error',
      'hither/no-unvalidated-json-parse': 'error',
      'no-restricted-syntax': ['error', ...APP_SYNTAX, ...GLASS_BACKGROUNDS, ...PROVIDER_AUTH, ...GOOGLE_NATIVE_REQUIRE, ...GENERIC_AUTH_COPY],
      'no-restricted-imports': ['error', { paths: RESTRICTED_IMPORTS_PATHS, patterns: RESTRICTED_IMPORTS_PATTERNS }],
    },
  },
  ...Object.entries(LEGACY_TYPE_SAFETY_EXCEPTIONS).map(([rule, files]) => ({
    files,
    rules: { [rule]: 'off' },
  })),
  {
    files: ['src/components/SwiftUIGlassSurface.tsx', 'src/components/SwiftUIGlassSurface.ios.tsx', 'src/screens/MapScreen/components/D6NativeSurface.tsx'],
    rules: { 'no-restricted-syntax': ['error', ...APP_SYNTAX, ...PROVIDER_AUTH, ...GOOGLE_NATIVE_REQUIRE, ...GENERIC_AUTH_COPY] },
  },
  {
    files: ['src/auth/identityProviders.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...APP_SYNTAX, ...GLASS_BACKGROUNDS, ...GOOGLE_NATIVE_REQUIRE, ...GENERIC_AUTH_COPY],
    },
  },
  {
    files: ['src/state/googleSignIn.ios.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...APP_SYNTAX, ...GLASS_BACKGROUNDS, ...PROVIDER_AUTH, ...GENERIC_AUTH_COPY],
      'no-restricted-imports': ['error', {
        paths: RESTRICTED_IMPORTS_PATHS.filter(entry => entry.name !== '@react-native-google-signin/google-signin'),
        patterns: RESTRICTED_IMPORTS_PATTERNS,
      }],
    },
  },
  {
    files: ['src/auth/errorCodes.ts', 'src/i18n/locales/*.ts'],
    rules: { 'no-restricted-syntax': ['error', ...APP_SYNTAX, ...GLASS_BACKGROUNDS, ...PROVIDER_AUTH, ...GOOGLE_NATIVE_REQUIRE] },
  },
  {
    files: ['src/native/maps.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['src/hooks/useMountEffect.ts'],
    rules: { 'hither/no-react-effects': ['error', { allowMountEffect: true }] },
  },
]);
