// Sentry's phone SDK starts a timer as it loads, which keeps Jest from exiting, and tests send it nothing anyway: a
// stand-in for what src/kit/sentry.ts calls
const { jest } = require("@jest/globals");

jest.mock("@sentry/react-native", () => ({
  init: jest.fn(),
  captureException: jest.fn(),
  captureFeedback: jest.fn(),
  getClient: () => undefined,
  getGlobalScope: () => ({ addEventProcessor: jest.fn() }),
  setUser: jest.fn(),
  breadcrumbsIntegration: () => ({}),
  nativeCrash: jest.fn(),
}));
