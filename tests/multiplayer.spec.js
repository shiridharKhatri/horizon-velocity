import { expect, test } from "@playwright/test";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const remote = (page) => page.evaluate(() => {
  const car = window.__hv?.scene.children.find((child) => child.name.startsWith("remote:") && child.visible);
  return car && { position: car.position.toArray(), rotation: car.quaternion.toArray(), vehicle: car.userData.vehicleName };
});

test("private invite, independent vehicles, reconnect and host migration", async ({ browser }, info) => {
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({
    baseURL: info.project.use.baseURL, viewport: { width: 1280, height: 720 },
  })));
  try {
    const [host, guest] = await Promise.all(contexts.map(async (context) => {
      await context.addInitScript(() => {
        localStorage.setItem("hv-save", JSON.stringify({ version: 2, preferences: { preset: "Low", scale: .75 } }));
        window.WebSocket = class extends WebSocket {
          constructor(...args) { super(...args); window.hvTestSocket = this; }
        };
      });
      return context.newPage();
    }));
    const errors = [];
    for (const page of [host, guest]) page.on("pageerror", (e) => errors.push(e.message));
    await host.goto("/");
    await button(host, "Online").click();
    await host.getByLabel("Display name").fill("Cedar");
    await button(host, "Create private room").click();
    await expect(host.getByRole("heading", { name: "Private lobby" })).toBeVisible();
    const link = await host.getByLabel("Invitation link").inputValue();
    await expect(button(host, "Start session")).toBeDisabled();
    await host.getByLabel("Driver limit").selectOption("2");

    await guest.goto("/join/INVALID");
    await guest.getByLabel("Display name").fill("Pine");
    await button(guest, "Join room").click();
    await expect(guest.getByRole("alert")).toHaveText("Enter a valid room code.");
    await guest.goto(link);
    await guest.getByLabel("Display name").fill("Pine");
    await guest.getByLabel("Vehicle").selectOption("bugatti-veyron");
    await button(guest, "Join room").click();
    await expect(host.getByText("Pine", { exact: true })).toBeVisible();
    await guest.setViewportSize({ width: 375, height: 780 });
    await expect(guest.getByRole("heading", { name: "Private lobby" })).toBeVisible();
    expect(await guest.locator(".onlinePanel").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await guest.screenshot({ path: info.outputPath("mobile-lobby.png") });
    await guest.setViewportSize({ width: 1280, height: 720 });
    await expect(host.getByText("Bugatti Veyron 16.4", { exact: true }).first()).toBeVisible();
    await guest.evaluate(() => window.hvTestSocket.send(JSON.stringify({ type: "start" })));
    await expect(guest.getByRole("alert")).toHaveText("Only the host can do that.");
    await button(host, "Ready up").click();
    await button(guest, "Ready up").click();
    await expect(button(host, "Start session")).toBeEnabled();
    await expect.poll(() => host.evaluate(() => Boolean(window.__hv))).toBe(true);
    await host.screenshot({ path: info.outputPath("private-lobby.png") });
    await button(host, "Start session").click();
    await expect(host.getByTestId("speed")).toBeVisible();
    await expect(guest.getByTestId("speed")).toBeVisible();
    await expect.poll(async () => (await remote(host))?.vehicle).toBe("Bugatti Veyron 16.4");
    await expect.poll(async () => (await remote(guest))?.vehicle).toBe("Ferrari 458 Italia");
    const begin = (await remote(host)).position;
    const profile = host.evaluate(() => new Promise((resolve) => {
      const recorded = [], packets = [], intervals = [];
      const socket = window.hvTestSocket;
      const car = window.__hv.scene.children.find((o) => o.name.startsWith("remote:"));
      const id = car.name.slice("remote:".length);
      const receive = ({ data }) => {
        const message = JSON.parse(data);
        const sample = message.states?.find((state) => state.id === id);
        if (sample) packets.push(sample.position[2]);
      };
      socket.addEventListener("message", receive);
      const start = performance.now();
      let previous = start;
      function frame(now) {
        recorded.push(car.position.z);
        intervals.push(now - previous);
        previous = now;
        if (now - start < 2600) return requestAnimationFrame(frame);
        socket.removeEventListener("message", receive);
        intervals.shift();
        intervals.sort((a, b) => a - b);
        const interpolated = recorded.filter((z) => z > Math.min(...packets) + 1 &&
          z < Math.max(...packets) && !packets.some((p) => Math.abs(p - z) < .0001)).length;
        resolve({ fps: 1000 * intervals.length / intervals.reduce((a, b) => a + b, 0),
          p95: intervals[Math.floor(intervals.length * .95)], packets: packets.length, interpolated });
      }
      requestAnimationFrame(frame);
    }));
    await guest.keyboard.down("w");
    try {
      await expect.poll(async () => ((await remote(host))?.position[2] ?? begin[2]) - begin[2]).toBeGreaterThan(4);
      const metrics = await profile;
      console.log("Two-driver profile (1280×720 viewport, Low)", metrics);
      expect(metrics.interpolated).toBeGreaterThan(3);
    } finally { await guest.keyboard.up("w"); }
    await host.screenshot({ path: info.outputPath("two-drivers.png") });

    // A real transport disconnect and automatic resume in the same context.
    await guest.evaluate(() => window.hvTestSocket.close());
    await expect.poll(() => guest.evaluate(() => window.hvTestSocket.readyState)).toBe(1);
    await expect.poll(() => remote(host)).toBeTruthy();
    await guest.reload();
    await expect(guest.getByTestId("speed")).toBeVisible();
    await expect.poll(() => remote(guest)).toBeTruthy();

    // When the host vanishes, the other driver can reopen the room.
    await host.close();
    await expect(guest.getByRole("complementary", { name: "Session drivers" }).getByText("Cedar · Disconnected")).toBeVisible();
    await guest.keyboard.press("Escape");
    await button(guest, "View lobby").click();
    await button(guest, "Return everyone to lobby").click();
    await expect(button(guest, "Start session")).toBeDisabled();
    await button(guest, "Remove Cedar").click();
    await expect(guest.getByText("Cedar", { exact: true })).toHaveCount(0);
    await button(guest, "Leave room").click();
    await expect(guest.getByRole("heading", { name: "Join private room" })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});


test("both drivers share Pokhara coordinates and return to the lobby", async ({ browser }, info) => {
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({
    baseURL: info.project.use.baseURL, viewport: { width: 1280, height: 720 },
  })));
  try {
    const [host, guest] = await Promise.all(contexts.map(async (context) => {
      await context.addInitScript(() => localStorage.setItem("hv-save",
        JSON.stringify({ version: 2, preferences: { preset: "Low", scale: .75 } })));
      return context.newPage();
    }));
    await host.goto("/");
    await button(host, "Online").click();
    await host.getByLabel("Display name").fill("Peak");
    await host.getByLabel("Map").selectOption("pokhara");
    await button(host, "Create private room").click();
    await expect(host.getByLabel("Invitation link")).toBeVisible();
    await guest.goto(await host.getByLabel("Invitation link").inputValue());
    await guest.getByLabel("Display name").fill("Shore");
    await button(guest, "Join room").click();
    await expect(guest.getByText("Pokhara · Phewa Lake", { exact: true })).toBeVisible();
    await button(host, "Ready up").click();
    await button(guest, "Ready up").click();
    await button(host, "Start session").click();
    await expect(host.getByTestId("speed")).toBeVisible();
    await expect(guest.getByTestId("speed")).toBeVisible();
    for (const page of [host, guest]) {
      await expect.poll(async () => (await remote(page))?.position[1] ?? 0).toBeGreaterThan(790);
    }
    await host.screenshot({ path: info.outputPath("pokhara-two-drivers.png") });
    await host.keyboard.press("Escape");
    await button(host, "View lobby").click();
    await button(host, "Return everyone to lobby").click();
    await expect(guest.getByRole("heading", { name: "Private lobby" })).toBeVisible();
    await button(guest, "Leave room").click();
    await expect(host.getByText("Shore", { exact: true })).toHaveCount(0);
    await button(host, "Leave room").click();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
