import { expect, jest, test } from "@jest/globals";
import { render, screen, userEvent, waitFor } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

import { Terms } from "./terms";

jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));

const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);

test("the terms: not medical advice, it can be wrong, no warranty, and where the privacy page is", async () => {
  const user = userEvent.setup();
  await render(<Terms />);
  for (const heading of ["What it is", "Not medical advice", "It can be wrong", "No warranty", "Privacy", "Contact"])
    expect(screen.getByRole("header", { name: heading })).toBeOnTheScreen();
  expect(screen.getByText(/is not a medical device and does not diagnose, treat, cure, or prevent/)).toBeOnTheScreen();
  await user.press(screen.getByText("tinfoilkit.com/privacy"));
  expect(open).toHaveBeenLastCalledWith("https://tinfoilkit.com/privacy");
  await user.press(screen.getByText("hello@tudorcityventures.com"));
  expect(open).toHaveBeenLastCalledWith("mailto:hello@tudorcityventures.com");
});

test("a link nothing on the phone takes says where it goes instead", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  open.mockRejectedValue(new Error("Unable to open URL"));
  try {
    const user = userEvent.setup();
    await render(<Terms />);
    await user.press(screen.getByText("tinfoilkit.com/privacy"));
    await waitFor(() =>
      expect(alert).toHaveBeenLastCalledWith("The page didn't open", "It's at tinfoilkit.com/privacy."),
    );
    await user.press(screen.getByText("hello@tudorcityventures.com"));
    await waitFor(() =>
      expect(alert).toHaveBeenLastCalledWith(
        "No email app opened",
        "Write to hello@tudorcityventures.com from any email app.",
      ),
    );
  } finally {
    open.mockResolvedValue(undefined);
    alert.mockRestore();
  }
});
