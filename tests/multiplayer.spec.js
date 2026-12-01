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
    await button(host, "Create private lobby").click();
    await expect(host.getByRole("heading", { name: "Private lobby" })).toBeVisible();
    const link = await host.getByLabel("Invitation link").inputValue();
    await expect(button(host, "Start race")).toBeDisabled();
    await host.getByLabel("Driver limit").selectOption("2");

    await guest.goto("/join/INVALID");
    await guest.getByLabel("Display name").fill("Pine");
    await button(guest, "Join friend").click();
    await expect(guest.getByRole("alert")).toHaveText("Enter a valid room code.");
    await guest.goto(link);
    await guest.getByLabel("Display name").fill("Pine");
    await guest.getByLabel("Vehicle").selectOption("bugatti-veyron");
    await button(guest, "Join friend").click();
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
    await expect(button(host, "Start race")).toBeEnabled();
    await expect.poll(() => host.evaluate(() => Boolean(window.__hv))).toBe(true);
    await host.screenshot({ path: info.outputPath("private-lobby.png") });
    await button(host, "Start race").click();
    await expect(host.getByTestId("speed")).toBeVisible();
    await expect(guest.getByTestId("speed")).toBeVisible();
    await expect.poll(async () => (await remote(host))?.vehicle).toBe("Bugatti Veyron 16.4");
    await expect.poll(async () => (await remote(guest))?.vehicle).toBe("Ferrari 458 Italia");
    // Alpine sessions are races: cars are held on the grid until the synchronized GO.
    await expect(guest.getByTestId("countdown")).toBeHidden({ timeout: 40000 });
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

    // A driver can cross through another driver's footprint without two solid meshes intersecting.
    const parked = await host.evaluate(() => window.__hv.physics.pose(1).position.toArray());
    const placeGuest = (across, ahead) => guest.evaluate(([x, y, z, dx, dz]) => {
      window.__hv.physics.reset({ position: { x: x + dx, y, z: z + dz }, yaw: 0 });
    }, [...parked, across, ahead]);
    await placeGuest(1.35, .25);
    await expect.poll(() => remote(host)).toBeUndefined();
    await host.screenshot({ path: info.outputPath("overlap-hidden.png") });
    await placeGuest(0, 8);
    await expect.poll(() => remote(host)).toBeTruthy();

    // A real transport disconnect and automatic resume in the same context.
    await guest.evaluate(() => window.hvTestSocket.close());
    await expect.poll(() => guest.evaluate(() => window.hvTestSocket.readyState)).toBe(1);
    await expect.poll(() => remote(host)).toBeTruthy();
    await guest.reload();
    await expect(guest.getByTestId("speed")).toBeVisible();
    await expect.poll(() => remote(guest)).toBeTruthy();

    // When the host vanishes, the other driver can reopen the room.
    await host.close();
    // In a race the standings show who dropped out.
    await expect(guest.getByRole("list", { name: "Standings" }).locator("li", { hasText: "Cedar" })).toContainText("Disconnected");
    await guest.keyboard.press("Escape");
    await button(guest, "View lobby").click();
    await button(guest, "Return everyone to lobby").click();
    await expect(button(guest, "Start race")).toBeDisabled();
    await button(guest, "Remove Cedar").click();
    await expect(guest.getByText("Cedar", { exact: true })).toHaveCount(0);
    await button(guest, "Leave lobby").click();
    await expect(guest.getByRole("heading", { name: "Join friend" })).toBeVisible();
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
    await button(host, "Create private lobby").click();
    await host.getByLabel("Map").selectOption("pokhara");
    await expect(host.getByLabel("Invitation link")).toBeVisible();
    await guest.goto(await host.getByLabel("Invitation link").inputValue());
    await guest.getByLabel("Display name").fill("Shore");
    await button(guest, "Join friend").click();
    await expect(guest.getByText("Pokhara · Phewa Lake", { exact: true })).toBeVisible();
    await button(host, "Ready up").click();
    await button(guest, "Ready up").click();
    await button(host, "Start race").click();
    await expect(host.getByTestId("speed")).toBeVisible();
    await expect(guest.getByTestId("speed")).toBeVisible();
    for (const page of [host, guest]) {
      await expect.poll(async () => (await remote(page))?.position[1] ?? 0).toBeGreaterThan(790);
      const [x, , z] = (await remote(page)).position;
      const [localX, , localZ] = await page.evaluate(() => window.__hv.physics.pose(1).position.toArray());
      expect(Math.hypot(x - localX, z - localZ)).toBeGreaterThan(5);
    }
    await host.screenshot({ path: info.outputPath("pokhara-two-drivers.png") });
    await host.keyboard.press("Escape");
    await button(host, "View lobby").click();
    await button(host, "Return everyone to lobby").click();
    await expect(guest.getByRole("heading", { name: "Private lobby" })).toBeVisible();
    await button(guest, "Leave lobby").click();
    await expect(host.getByText("Shore", { exact: true })).toHaveCount(0);
    await button(host, "Leave lobby").click();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("Quick Race matches independent drivers into one lobby, votes, counts down and races", async ({ browser }, info) => {
  const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext({
    baseURL: info.project.use.baseURL, viewport: { width: 1100, height: 700 },
  })));
  try {
    const pages = await Promise.all(contexts.map(async (context) => {
      await context.addInitScript(() => localStorage.setItem("hv-save",
        JSON.stringify({ version: 2, preferences: { preset: "Low", scale: .6 } })));
      return context.newPage();
    }));
    const errors = [];
    for (const page of pages) page.on("pageerror", (e) => errors.push(e.message));
    const [a, b, c] = pages;
    // No names typed: each driver gets a temporary one.
    for (const page of pages) {
      await page.goto("/");
      await button(page, "Online").click();
      await button(page, "Quick Race").click();
      await expect(page.getByRole("heading", { name: "Quick Race lobby" })).toBeVisible();
    }
    // All three were matched into the same lobby without typing a code.
    const code = await a.getByLabel("Room code").textContent();
    for (const page of [b, c]) await expect(page.getByLabel("Room code")).toHaveText(code);
    await expect(c.getByText(/^Driver \d{4} \(you\)$/)).toBeVisible();
    await expect(a.locator(".pitRoster li")).toHaveCount(3);
    // Public lobbies have no host controls; drivers can report each other instead.
    await expect(button(a, "Start race")).toHaveCount(0);
    await expect(a.getByRole("button", { name: /^Report / })).toHaveCount(2);
    // Track vote: two for Pokhara, one for Alpine.
    await a.getByRole("button", { name: /Pokhara/ }).click();
    await b.getByRole("button", { name: /Pokhara/ }).click();
    await c.getByRole("button", { name: /Alpine/ }).click();
    await expect(a.getByRole("button", { name: /Pokhara/ })).toContainText("2");
    await c.getByLabel("Vehicle").selectOption("bmw-m3-g80");
    await expect(a.locator(".pitRoster")).toContainText("BMW M3 G80");
    for (const page of pages) await button(page, "Ready up").click();
    await expect(a.getByRole("timer", { name: "Race starts in" })).toBeVisible();
    await a.screenshot({ path: info.outputPath("quick-race-countdown.png") });
    for (const page of pages) await expect(page.getByTestId("speed")).toBeVisible({ timeout: 45000 });
    // Everyone is on the voted track and sees the other two drivers.
    for (const page of pages) {
      await expect.poll(() => page.evaluate(() => window.__hv?.scene.children
        .filter((o) => o.name.startsWith("remote:") && o.visible).length), { timeout: 30000 }).toBe(2);
      await expect.poll(async () => (await remote(page))?.position[1] ?? 0).toBeGreaterThan(790);
    }
    await c.screenshot({ path: info.outputPath("quick-race-three-drivers.png") });
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("online race: grid hold, synchronized GO, gates, standings, results and rematch", async ({ browser }, info) => {
  // Needs a server started with MULTIPLAYER_RACE_LAPS=1 so a lap is enough to finish.
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({
    baseURL: info.project.use.baseURL, viewport: { width: 1100, height: 700 },
  })));
  try {
    const pages = await Promise.all(contexts.map(async (context) => {
      await context.addInitScript(() => localStorage.setItem("hv-save",
        JSON.stringify({ version: 2, preferences: { preset: "Low", scale: .6 } })));
      return context.newPage();
    }));
    const errors = [];
    for (const page of pages) page.on("pageerror", (e) => errors.push(e.message));
    const [a, b] = pages;
    for (const page of pages) {
      await page.goto("/");
      await button(page, "Online").click();
      await button(page, "Quick Race").click();
      await expect(page.getByRole("heading", { name: "Quick Race lobby" })).toBeVisible();
    }
    await expect(b.getByLabel("Room code")).toHaveText(await a.getByLabel("Room code").textContent());
    for (const page of pages) {
      await page.getByRole("button", { name: /Alpine/ }).click();
      await button(page, "Ready up").click();
    }
    // Grid: the car is held until GO even with the throttle down.
    for (const page of pages) await expect(page.getByTestId("race-hud")).toBeVisible({ timeout: 45000 });
    await a.keyboard.down("w");
    await expect(a.getByTestId("countdown")).toBeVisible();
    await a.screenshot({ path: info.outputPath("race-grid.png") });
    await expect(a.getByTestId("speed")).toHaveText("0");
    await expect(a.getByTestId("countdown")).toBeHidden({ timeout: 40000 });
    await expect.poll(async () => Number(await a.getByTestId("speed").textContent())).toBeGreaterThan(5);
    await a.keyboard.up("w");
    await expect(a.getByTestId("race-hud")).toContainText("LAP 1/1");
    await expect(a.getByRole("list", { name: "Standings" }).locator("li")).toHaveCount(2);
    // The next gate is marked with roadside flags (no big rings).
    expect(await a.evaluate(() => window.__hv.scene.getObjectByName("Roadside checkpoint")?.visible)).toBe(true);
    await a.screenshot({ path: info.outputPath("race-running.png") });
    // Each driver completes the lap by moving along the circuit at a plausible speed.
    const lap = (page) => page.evaluate(async () => {
      const { physics, world } = window.__hv;
      const pts = world.route, n = pts.length - 1;
      const here = physics.pose(1).position;
      let i = 0, best = Infinity;
      for (let k = 0; k < n; k++) { const d = Math.hypot(pts[k].x - here.x, pts[k].z - here.z); if (d < best) { best = d; i = k; } }
      for (let step = 0; step <= n + 8; step++) {
        const p = pts[(i + step) % n], q = pts[(i + step + 1) % n];
        physics.reset({ position: { x: p.x, y: p.y + 0.8, z: p.z }, yaw: Math.atan2(q.x - p.x, q.z - p.z) });
        await new Promise((r) => setTimeout(r, 40));
      }
    });
    await lap(a);
    await expect(a.getByRole("status").filter({ hasText: "Finished P1" })).toBeVisible({ timeout: 10000 });
    await expect(b.getByRole("status").filter({ hasText: "Race ends in" })).toBeVisible();
    await lap(b);
    for (const page of pages) await expect(page.getByRole("heading", { name: "Results" })).toBeVisible({ timeout: 15000 });
    await expect(a.locator(".resultsTable li").first()).toContainText("(you)");
    await b.screenshot({ path: info.outputPath("race-results.png") });
    await a.getByRole("button", { name: /^Rematch/ }).click();
    await expect(b.getByRole("button", { name: /^Rematch · 1\/2/ })).toBeVisible();
    await b.getByRole("button", { name: /^Rematch/ }).click();
    for (const page of pages) await expect(page.getByTestId("countdown")).toBeVisible({ timeout: 45000 });
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("race power-ups: intro, pickup boxes, item slot, item use seen by the other driver", async ({ browser }, info) => {
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({
    baseURL: info.project.use.baseURL, viewport: { width: 1100, height: 700 },
  })));
  try {
    const pages = await Promise.all(contexts.map(async (context) => {
      await context.addInitScript(() => localStorage.setItem("hv-save",
        JSON.stringify({ version: 2, preferences: { preset: "Low", scale: .6 } })));
      return context.newPage();
    }));
    const errors = [];
    for (const page of pages) page.on("pageerror", (e) => errors.push(e.message));
    const [a, b] = pages;
    await a.goto("/");
    await button(a, "Online").click();
    await button(a, "Create private lobby").click();
    await b.goto(await a.getByLabel("Invitation link").inputValue());
    await button(b, "Join friend").click();
    await expect(a.getByLabel("Power-ups")).toHaveValue("on");
    for (const page of pages) await button(page, "Ready up").click();
    await button(a, "Start race").click();
    // Grid intro card, then the synchronized countdown.
    await expect(a.getByText("Alpine Circuit", { exact: true })).toBeVisible({ timeout: 45000 });
    await a.screenshot({ path: info.outputPath("race-intro.png") });
    for (const page of pages) await expect(page.getByTestId("countdown")).toBeHidden({ timeout: 45000 });
    await expect(a.getByTestId("item-slot")).toContainText("No item");
    expect(await a.evaluate(() => window.__hv.scene.getObjectByName("Race power-ups")?.visible)).toBe(true);
    // Drive A along the centreline through the middle box of the first row.
    const coinsBefore = Number(await a.getByLabel("Coins").textContent());
    await a.evaluate(async () => {
      const { physics, world } = window.__hv;
      const pts = world.route, n = pts.length - 1, here = physics.pose(1).position;
      let i = 0, best = Infinity;
      for (let k = 0; k < n; k++) { const d = Math.hypot(pts[k].x - here.x, pts[k].z - here.z); if (d < best) { best = d; i = k; } }
      for (let step = 0; step < Math.round(n * 0.24); step++) {
        const p = pts[(i + step) % n], q = pts[(i + step + 1) % n];
        physics.reset({ position: { x: p.x, y: p.y + 0.8, z: p.z }, yaw: Math.atan2(q.x - p.x, q.z - p.z) });
        await new Promise((r) => setTimeout(r, 40));
      }
    });
    await expect.poll(async () => (await a.getByTestId("item-slot").getAttribute("data-item")) ||
      (Number(await a.getByLabel("Coins").textContent()) > coinsBefore ? "coins" : ""), { timeout: 10000 }).not.toBe("");
    const item = await a.getByTestId("item-slot").getAttribute("data-item");
    await a.screenshot({ path: info.outputPath("race-item.png") });
    if (item) {
      await a.keyboard.press("x");
      await expect(a.getByTestId("item-slot")).toHaveAttribute("data-item", "");
      if (item === "shield") {
        await expect.poll(() => b.evaluate(() => {
          let seen = false;
          window.__hv.scene.traverse((o) => { if (o.name === "Shield" && o.visible && o.parent?.name.startsWith("remote:")) seen = true; });
          return seen;
        })).toBe(true);
      } else if (item === "nitro") {
        await expect.poll(() => a.evaluate(() => window.__hv.scene.getObjectByName("Nitrous exhaust")?.visible)).toBe(true);
      }
    }
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
