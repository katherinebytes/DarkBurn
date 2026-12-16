import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { readFile } from "node:fs/promises";
const server = await createServer({
  server: { host: "127.0.0.1", port: 5199, strictPort: true },
});
await server.listen();
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage({ viewport: { width: 1240, height: 780 } });
  const errors = [];
  p.on("pageerror", (err) => {
    errors.push(err.stack);
    console.log(err.stack);
  });
  p.setDefaultTimeout(4500);
  const btn = async (name) =>
    ((await modal().count()) ? modal() : p)
      .getByRole("button", { name, exact: true })
      .first()
      .click();
  const modal = () => p.getByRole("dialog");
  const close = () => btn("Close");
  await p.goto("http://127.0.0.1:5199");
  await p.getByText("70 objects", { exact: true }).waitFor();
  await btn("Preview job");
  console.log((await modal().innerText()).slice(0, 500));
  assert.match(await modal().innerText(), /Output blocked/);
  await btn("Play");
  await p.waitForTimeout(100);
  await close();
  const round = await p.evaluate(async () => {
    const { e } = await import("/src/state.ts");
    const { pack, unpack } = await import("/src/model.ts");
    const snap = e.snapshot(),
      j = pack(snap);
    e.reset();
    e.load(unpack(j));
    return [e.items.length, e.title, e.ops.length];
  });
  assert.deepEqual(round, [70, "North Ridge", 3]);
  await btn("Frame");
  assert.match(await modal().innerText(), /332 × 252 mm/);
  await btn("Rubber band");
  await btn("Replay preview");
  assert(
    await modal()
      .getByRole("button", { name: "Move head to frame" })
      .isDisabled(),
  );
  await close();
  await btn("Safety");
  await modal().locator("select").selectOption("Custom");
  await modal().locator("input[type=password]").fill("1111");
  await modal().locator("input[type=checkbox]").last().check();
  await btn("Apply");
  await p.getByText("Incorrect password").waitFor();
  await modal().locator("input[type=password]").fill("4321");
  await btn("Apply");
  await p.getByText("Custom", { exact: true }).waitFor();
  await btn("Diagnostics");
  await p.getByRole("button", { name: "E-STOP" }).click();
  assert.match(await modal().innerText(), /physical emergency stop/);
  await modal().locator("input[type=checkbox]").check();
  await modal().locator("input[type=text]").fill("RESET");
  await btn("Reset software latch");
  await p.getByText("All checks", { exact: true }).waitFor();
  await p.keyboard.press("F12");
  await p.getByText("STOP latched").waitFor();
  await p.reload();
  await p.getByText("STOP latched").waitFor();
  await modal().locator("input[type=checkbox]").check();
  await modal().locator("input[type=text]").fill("RESET");
  await btn("Reset software latch");
  console.log(
    "Frame preview, password rejection, authorised override, emergency latch, reset and restart OK",
  );
  await btn("Advanced");
  await btn("Simple");
  await btn("New project");
  await btn("Create");
  const r = await p.locator("canvas.drawing").boundingBox();
  await btn("Rectangle  (R)");
  await p.mouse.move(r.x + 150, r.y + 150);
  await p.mouse.down();
  await p.mouse.move(r.x + 255, r.y + 205, { steps: 8 });
  await p.mouse.up();
  await p.getByText("1 selected", { exact: false }).first().waitFor();
  await btn("Duplicate");
  await btn("Undo");
  await btn("Redo");
  await btn("Save project").catch(() => {});
  await btn("Templates");
  await btn("Insert template");
  await btn("Materials");
  await btn("Operations");
  await btn("Copy current layers");
  await btn("Save & apply");
  await btn("Diagnostics");
  await btn("Machine setup");
  await btn("Use simulator");
  await btn("Diagnostics");
  await btn("Capture snapshot");
  await btn("Configuration");
  await btn("Edit simulator settings");
  await modal().locator("input[type=password]").fill("4321");
  await modal().locator("input[type=checkbox]").check();
  await btn("Back up and review");
  await modal().locator("input[type=checkbox]").check();
  await modal().locator("input[type=text]").fill("WRITE SETTINGS");
  await btn("Write simulator settings");
  await modal().waitFor({ state: "hidden" });
  console.log("editor, simulation, settings OK");
  const formats = await p.evaluate(async () => {
    const { e } = await import("/src/state.ts");
    const { artwork, exportFile, editImage } = await import("/src/io.ts");
    const { plan } = await import("/src/job.ts");
    const results = {};
    for (const [ext, data] of Object.entries({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="10mm" viewBox="0 0 40 10"><path fill="none" stroke="black" d="M0 0H40V10H0Z"/></svg>',
      dxf: "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n20\n21\n10\n0\nENDSEC\n0\nEOF\n",
      gcode: "G21\nG0 X10 Y10\nG1 X20 Y10\nG1 X20 Y40",
      plt: "IN;PU0,0;PD400,800;",
      obj: "v 0 0 0\nv 20 0 0\nv 0 12 0\nf 1 2 3\n",
      lbrn2:
        '<LightBurnProject AppVersion="1.7" FormatVersion="1"><Shape Type="Rect" CutIndex="0" W="20" H="10"><XForm>1 0 0 1 0 0</XForm></Shape></LightBurnProject>',
    })) {
      e.reset();
      try {
        const a = await artwork(new File([data], "sample." + ext), e);
        e.commit();
        const d = e.snapshot();
        e.load(d);
        results[ext] = [a.width, a.height, plan(e).tracks.length];
      } catch (err) {
        results[ext] = String(err);
      }
    }
    const { jsPDF } = await import("/node_modules/.vite/deps/jspdf.js");
    const pdf = new jsPDF({ unit: "mm" });
    pdf.rect(2, 2, 15, 20);
    const file = new File([pdf.output("arraybuffer")], "sample.pdf");
    for (const vector of [true, false]) {
      e.reset();
      const imp = await artwork(file, e, 1, vector);
      results[vector ? "pdfVector" : "pdfBitmap"] = [
        imp.width,
        imp.height,
        plan(e).tracks.length,
      ];
    }
    e.reset();
    const pcb = await artwork(
      new File(
        [
          "%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,1.0*%\nD10*\nX000000Y000000D02*\nX100000Y100000D01*\nM02*",
        ],
        "test.gbr",
      ),
      e,
    );
    results.gbr = [pcb.width, pcb.height, plan(e).tracks.length];
    const c = document.createElement("canvas");
    c.width = 60;
    c.height = 30;
    c.getContext("2d").fillRect(5, 5, 20, 20);
    e.reset();
    const r = await artwork(
      new File([await new Promise((res) => c.toBlob(res))], "sample.png"),
      e,
    );
    e.select(r.added);
    editImage(e, "Dither");
    const snap = e.snapshot();
    e.load(snap);
    await new Promise((res) => setTimeout(res, 250));
    results.png = plan(e).tracks.length;
    for (const name of [
      "Keyring",
      "Gear",
      "Finger joint box",
      "Puzzle",
      "Nameplate",
      "North Ridge",
    ]) {
      e.reset();
      e.template(name);
      results[name] = plan(e).tracks.length;
    }
    return results;
  });
  console.log(formats);
  for (const [k, v] of Object.entries(formats))
    assert.ok(Array.isArray(v) ? v[2] > 0 : v > 0, k + " " + v);
  await p.waitForTimeout(400);
  await p.reload();
  await p.getByText("70 objects", { exact: true }).waitFor();
  assert.equal(errors.length, 0);
  console.log("Recovery OK");
} finally {
  await b.close();
  await server.close();
}
