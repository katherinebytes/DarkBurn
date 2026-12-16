import { chromium } from "playwright";
import { preview } from "vite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const csp = JSON.parse(readFileSync("src-tauri/tauri.conf.json")).app.security
  .csp;
const server = await preview({
  preview: { headers: { "Content-Security-Policy": csp } },
});
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage();
  const errors = [];
  p.on("pageerror", (e) => {
    console.log(e.stack);
    errors.push(e);
  });
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 300));
  });
  await p.goto(server.resolvedUrls.local[0]);
  await p.getByText("70 objects", { exact: true }).waitFor({ timeout: 4500 });
  await p.getByText("Preview job", { exact: true }).click();
  assert.match(await p.getByRole("dialog").innerText(), /Output blocked/);
  assert.equal(errors.length, 0);
  console.log("Packaged CSP and preview passed");
} finally {
  await b.close();
  server.httpServer.close();
}
