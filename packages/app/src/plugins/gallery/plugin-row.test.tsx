// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { PluginRow } from "./plugin-row";

afterEach(cleanup);

it("keeps the gallery action and the details button independent", () => {
  const open = vi.fn();
  const install = vi.fn();
  const { container } = render(
    <PluginRow name="Example" accessibilityLabel="Example" onPress={open}>
      <Button onPress={install}>Install</Button>
    </PluginRow>,
  );
  const action = screen.getByRole("button", { name: "Install" });
  const details = screen.getByRole("button", { name: "Example" });
  expect(container.querySelector("button button")).toBeNull();
  expect(details.contains(action)).toBe(false);
  fireEvent.click(action);
  expect(install).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(details);
  expect(open).toHaveBeenCalledOnce();
  expect(install).toHaveBeenCalledOnce();
});
