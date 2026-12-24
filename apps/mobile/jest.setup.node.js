jest.mock('./src/components/MotionPressable', () => ({
  __esModule: true,
  default: require('react-native').Pressable,
}));
jest.mock('./src/components/MotionView', () => {
  const React = require('react');
  const { View } = require('react-native');
  const Scope = ({ children }) => children;
  return {
    __esModule: true,
    MotionView: ({ enter, exit, layout, ...props }) => React.createElement(View, props),
    MotionFill: ({ fraction, style }) => React.createElement(View, { style: [style, { width: `${fraction * 100}%` }] }),
    SkipInitialEntering: Scope,
    AllowInitialEntering: Scope,
  };
});

require('./test/pinnedLocale.cjs');
