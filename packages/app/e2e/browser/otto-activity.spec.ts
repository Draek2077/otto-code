import { test, expect } from "../support/fixtures";
import { daemonWsRoutePattern } from "../support/helpers/daemon-port";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { installUsageReportsFixture } from "../support/helpers/usage-reports";
import { openUsageFromItem } from "../support/helpers/usage-sidebar-item";
import { installPromptPredictions } from "../support/helpers/prompt-suggestions";
import { getServerId } from "../support/helpers/server-id";

// OTTO(autonomous): exercise saved controls and the real composer/daemon send path.
for (const width of [1280, 390]) {
  test(`Autonomous mode follows three suggestions, persists its toggle, and re-arms on a user send (${width}px)`, async ({
    page,
  }, info) => {
    const workspace = await seedMockAgentWorkspace({
      repoPrefix: "autonomous-chain-",
      title: "Autonomous chat",
      featureValues: { mockAssistantResponse: "Reply complete." },
    });
    const predictions = await installPromptPredictions(page, workspace.agentId);
    try {
      await page.setViewportSize({ width, height: 900 });
      await openAgentRoute(page, workspace);
      const toggle = page.getByTestId("composer-autonomous-toggle").filter({ visible: true });
      const input = page
        .getByRole("textbox", { name: "Message agent..." })
        .filter({ visible: true });
      await expect(toggle).toBeEnabled();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await input.focus();
      await input.press("Tab");
      await expect(toggle).toBeFocused();
      await toggle.press("Space");
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await input.fill("Begin the work.");
      await page.getByRole("button", { name: "Send message", exact: true }).click();
      await expect(page.getByTestId("composer-follow-suggestion-message")).toContainText(
        "paused after 3 suggested prompts",
      );
      expect(predictions.sent).toEqual(["Begin the work.", ...Array(3).fill(predictions.prompt)]);
      await page.screenshot({ path: info.outputPath("autonomous-limit.png") });
      await input.fill("My next instruction.");
      await page.getByRole("button", { name: "Send message", exact: true }).click();
      await expect.poll(() => predictions.sent.length).toBe(8);
      await expect(page.getByTestId("composer-follow-suggestion-message")).toContainText(
        "paused after 3 suggested prompts",
      );
      await page.reload();
      await expect(toggle).toBeEnabled();
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await expect(page.getByTestId("composer-follow-suggestion-message")).toHaveCount(0);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await page.reload();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
    } finally {
      await page.close();
      await workspace.cleanup();
    }
  });
}

test("Autonomous mode preserves a draft and respects an Unlimited setting beyond three follow-ups", async ({
  page,
}) => {
  const workspace = await seedMockAgentWorkspace({
    repoPrefix: "autonomous-unlimited-",
    title: "Unlimited suggestions",
    featureValues: { mockAssistantResponse: "Reply complete." },
  });
  const key = `${getServerId()}:${workspace.agentId}`;
  await page.addInitScript(
    ({ chatKey }) =>
      localStorage.setItem(
        "@otto:app-settings",
        JSON.stringify({
          followPromptSuggestionsLimit: "unlimited",
          agentFollowPromptSuggestions: { [chatKey]: true },
        }),
      ),
    { chatKey: key },
  );
  const predictions = await installPromptPredictions(page, workspace.agentId, 5);
  try {
    await openAgentRoute(page, workspace);
    const input = page.getByRole("textbox", { name: "Message agent..." }).filter({ visible: true });
    await expect(page.getByTestId("composer-autonomous-toggle")).toBeEnabled();
    await input.fill("Keep my draft");
    await workspace.client.sendAgentMessage(workspace.agentId, "Produce a prediction.");
    await expect.poll(predictions.turns).toBe(1);
    await expect(input).toHaveValue("Keep my draft");
    expect(predictions.sent).toEqual([]);
    await input.fill("");
    await expect.poll(predictions.turns).toBe(6);
    await expect(page.getByTestId("composer-follow-suggestion-message")).toHaveText(
      "Following suggested prompts: 5 sent.",
    );
    expect(predictions.sent).toEqual(Array(5).fill(predictions.prompt));
    await page.getByTestId("composer-follow-suggestion-stop").click();
    await expect(page.getByTestId("composer-autonomous-toggle")).toHaveAttribute(
      "aria-checked",
      "false",
    );
  } finally {
    await page.close();
    await workspace.cleanup();
  }
});

test("an automatic send failure leaves an editable prompt and does not retry it", async ({
  page,
}) => {
  const workspace = await seedMockAgentWorkspace({
    repoPrefix: "autonomous-failure-",
    title: "Failed follow-up",
    featureValues: { mockAssistantResponse: "Reply complete." },
  });
  const predictions = await installPromptPredictions(page, workspace.agentId);
  try {
    await openAgentRoute(page, workspace);
    const toggle = page.getByTestId("composer-autonomous-toggle");
    await expect(toggle).toBeEnabled();
    await toggle.click();
    predictions.rejectNext();
    await workspace.client.sendAgentMessage(workspace.agentId, "Produce a prediction.");
    await expect(page.getByTestId("composer-autonomous-error")).toContainText("could not be sent");
    const input = page.getByRole("textbox", { name: "Message agent..." }).filter({ visible: true });
    await expect(input).toHaveValue(predictions.prompt);
    expect(predictions.sent).toEqual([predictions.prompt]);
    await toggle.click();
    await expect(page.getByTestId("composer-autonomous-error")).toHaveCount(0);
  } finally {
    await page.close();
    await workspace.cleanup();
  }
});

test("Autonomous mode does not follow after a failed preference save and can retry the save", async ({
  page,
}) => {
  const workspace = await seedMockAgentWorkspace({
    repoPrefix: "autonomous-save-failure-",
    title: "Save failure",
    featureValues: { mockAssistantResponse: "Reply complete." },
  });
  const predictions = await installPromptPredictions(page, workspace.agentId, 1);
  try {
    await openAgentRoute(page, workspace);
    const toggle = page.getByTestId("composer-autonomous-toggle");
    await expect(toggle).toBeEnabled();
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Reflect.set(window, "__restoreAutonomousStorage", () => {
        Storage.prototype.setItem = original;
      });
      Storage.prototype.setItem = function (key, value) {
        if (key === "@otto:app-settings")
          throw new DOMException("Storage full", "QuotaExceededError");
        original.call(this, key, value);
      };
    });
    await toggle.click();
    const error = page.getByTestId("composer-autonomous-error");
    await expect(error).toContainText("could not be saved");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await workspace.client.sendAgentMessage(workspace.agentId, "Produce a prediction.");
    await expect(page.getByTestId("composer-use-prompt-suggestion")).toBeVisible();
    expect(predictions.sent).toEqual([]);
    await page.evaluate(() => Reflect.get(window, "__restoreAutonomousStorage")());
    await error.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(error).toHaveCount(0);
    await expect.poll(() => predictions.sent).toEqual([predictions.prompt]);
    await expect(toggle).toHaveAttribute("aria-checked", "true");
  } finally {
    await page.close();
    await workspace.cleanup();
  }
});

test("Autonomous settings retain existing chat choices and seed new chats from the saved default", async ({
  page,
}, info) => {
  const workspace = await seedMockAgentWorkspace({
    repoPrefix: "autonomous-settings-",
    title: "Existing chat",
  });
  const predictions = await installPromptPredictions(page, workspace.agentId, 0);
  try {
    await openAgentRoute(page, workspace);
    const toggle = page.getByTestId("composer-autonomous-toggle").filter({ visible: true });
    await expect(toggle).toBeEnabled();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await page.goto("/settings/chat");
    const defaultSwitch = page.getByRole("switch", {
      name: "Follow prompt suggestions",
      exact: true,
    });
    await expect(defaultSwitch).not.toBeChecked();
    await defaultSwitch.click();
    await expect(defaultSwitch).toBeChecked();
    await page.getByRole("button", { name: "Suggestions in a row: 3", exact: true }).click();
    for (const value of ["3", "5", "10", "25", "Unlimited"])
      await expect(page.getByRole("menuitem", { name: value, exact: true })).toBeVisible();
    await page.getByRole("menuitem", { name: "5", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Suggestions in a row: 5", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath("autonomous-settings.png") });
    await openAgentRoute(page, workspace);
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    const next = await workspace.client.createAgent({
      provider: "mock",
      cwd: workspace.cwd,
      workspaceId: workspace.workspaceId,
      title: "New autonomous default",
      modeId: "load-test",
      model: "e2e-fast-stream",
    });
    predictions.includeAgent(next.id);
    await openAgentRoute(page, { workspaceId: workspace.workspaceId, agentId: next.id });
    await expect(toggle).toBeEnabled();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
  } finally {
    await page.close();
    await workspace.cleanup();
  }
});

test("a provider prompt prediction fills an editable draft without sending it", async ({
  page,
}) => {
  const workspace = await seedMockAgentWorkspace({
    repoPrefix: "otto-prediction-",
    title: "Prompt prediction",
  });
  let turns = 0;
  try {
    await page.routeWebSocket(daemonWsRoutePattern(), (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => {
        socket.send(message);
        const frame = JSON.parse(message.toString());
        const payload = frame.message?.payload;
        if (payload?.agentId !== workspace.agentId || payload.event?.type !== "turn_completed")
          return;
        turns += 1;
        socket.send(
          JSON.stringify({
            ...frame,
            message: {
              type: "agent_stream",
              payload: {
                agentId: workspace.agentId,
                subscriptionId: payload.subscriptionId,
                timestamp: payload.timestamp,
                event: {
                  type: "prompt_suggestion",
                  provider: "claude",
                  suggestion: "Run the focused tests.",
                },
              },
            },
          }),
        );
      });
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await openAgentRoute(page, workspace);
    const input = page.getByRole("textbox", { name: "Message agent..." }).filter({ visible: true });
    const accept = page.getByTestId("composer-use-prompt-suggestion").filter({ visible: true });
    await expect(input).toBeVisible();
    await workspace.client.sendAgentMessage(workspace.agentId, "Show the first prediction.");
    await expect(accept).toBeVisible();
    await input.press("Tab");
    await expect(input).toHaveValue("Run the focused tests.");
    await expect(accept).toBeHidden();
    await expect(page.getByText("Run the focused tests.", { exact: true })).toBeHidden();
    await input.fill("My own draft");
    await workspace.client.sendAgentMessage(workspace.agentId, "Refresh the prediction.");
    await expect.poll(() => turns).toBe(2);
    await expect(accept).toBeHidden();
    await expect(input).toHaveValue("My own draft");
    await input.fill("");
    await expect(accept).toBeVisible();
    await accept.click();
    await expect(input).toHaveValue("Run the focused tests.");
    await expect(accept).toBeHidden();
  } finally {
    await page.close();
    await workspace.cleanup();
  }
});

test("Usage shows live host activity and opens the itemized log", async ({ page }) => {
  await installUsageReportsFixture(page, { lists: [[]] });
  const workspace = await seedMockAgentWorkspace({
    repoPrefix: "otto-activity-",
    title: "Activity receipt",
  });
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openAgentRoute(page, workspace);
    await expect(
      page.getByRole("textbox", { name: "Message agent..." }).filter({ visible: true }),
    ).toBeVisible();
    await workspace.client.sendAgentMessage(workspace.agentId, "Record this message.");
    await openUsageFromItem(page);
    const modal = page.getByTestId("usage-modal");
    await modal.getByRole("button", { name: "Activity", exact: true }).click();
    await expect(modal.getByText("Messages sent", { exact: true })).toBeVisible();
    await expect(modal.getByText("Chats created", { exact: true })).toBeVisible();
    await modal.getByRole("button", { name: "Log", exact: true }).click();
    await expect(modal.getByRole("button", { name: "Older", exact: true })).toBeVisible();
    await expect(modal.getByRole("button", { name: "Newer", exact: true })).toBeDisabled();
  } finally {
    await page.close();
    await workspace.cleanup();
  }
});
