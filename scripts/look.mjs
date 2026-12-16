import { chromium } from "playwright";
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({
  viewport: {
    width: +process.argv[2] || 1370,
    height: +process.argv[3] || 850,
  },
});
p.on("pageerror", (e) => console.log(e.stack));
p.on("console", (msg) => {
  if (msg.type() === "error") console.log(msg.text().slice(0, 300));
});
await p.goto("http://localhost:5173");
await p.waitForTimeout(1200);
console.log((await p.locator("body").innerText()).slice(-500));
await p.screenshot({ path: "/tmp/darkburn-screen.png" });
await b.close();
