// Lint for the phone app: npm run lint. Expo's rules for React Native and TypeScript.
const { defineConfig } = require("eslint/config");
const expo = require("eslint-config-expo/flat");

// A screen reads only the part of the store it shows (useKit in src/kit/store.ts): the whole state, or a new object or
// list made from it, redraws the screen with every download's progress, which once froze the app
const pick = "CallExpression[callee.name='useKit'] > ArrowFunctionExpression";
const store = {
  files: ["src/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-syntax": [
      "error",
      {
        selector: `${pick}[body.type='Identifier']`,
        message: "Take the part of the state the screen shows, not all of it: the whole state redraws it every second.",
      },
      {
        selector: `${pick}[body.type=/^(ObjectExpression|ArrayExpression)$/]`,
        message: "Take each part with a useKit of its own: a new object or list each time redraws forever.",
      },
    ],
  },
};

module.exports = defineConfig([expo, store, { ignores: ["dist/", ".expo/", "ios/", "android/", ".claude/"] }]);
