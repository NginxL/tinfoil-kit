// The tests run the app's code as the phone does, through the React Compiler, so a screen that shows a stale value
// because the compiler kept its first render fails here too. jest-expo leaves the compiler out.
const preset = require("jest-expo/jest-preset");

const [babelJest, options] = preset.transform["\\.[jt]sx?$"];

module.exports = {
  preset: "jest-expo",
  transform: { "\\.[jt]sx?$": [babelJest, { ...options, caller: { ...options.caller, supportsReactCompiler: true } }] },
  setupFiles: ["<rootDir>/jest.setup.js"], // after jest-expo's own
};
