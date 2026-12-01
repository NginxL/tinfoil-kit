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

// The menu's drawer without its animation and gestures: the menu shows while it's open or a column, and while it's
// open, the screen beside it closes it
jest.mock("react-native-drawer-layout", () => {
  const { createElement: h } = require("react");
  const { Pressable, View } = require("react-native");
  return {
    Drawer: ({ open, onClose, drawerType, renderDrawerContent, overlayAccessibilityLabel, children }) =>
      h(
        View,
        { style: { flex: 1 } },
        children,
        open || drawerType === "permanent" ? renderDrawerContent() : null,
        open && drawerType !== "permanent"
          ? h(Pressable, {
              accessibilityRole: "button",
              accessibilityLabel: overlayAccessibilityLabel,
              onPress: onClose,
            })
          : null,
      ),
  };
});
