import { Mesh, BufferGeometry, Object3D, Vector3 } from "three";
import paper from "paper";
import C from "clipper-lib";
import type { Editor } from "./editor";
export async function projectMesh(file: File, e: Editor, ext: string) {
  const buffer = await file.arrayBuffer();
  let scene: Object3D;
  if (ext === "stl")
    scene = new Mesh(
      new (
        await import("three/examples/jsm/loaders/STLLoader.js")
      ).STLLoader().parse(buffer),
    );
  else if (ext === "ply")
    scene = new Mesh(
      new (
        await import("three/examples/jsm/loaders/PLYLoader.js")
      ).PLYLoader().parse(buffer),
    );
  else if (ext === "3mf")
    scene = new (
      await import("three/examples/jsm/loaders/3MFLoader.js")
    ).ThreeMFLoader().parse(buffer);
  else if (ext === "obj")
    scene = new (
      await import("three/examples/jsm/loaders/OBJLoader.js")
    ).OBJLoader().parse(await file.text());
  else {
    const loader = (await import("occt-import-js")).default;
    const wasm = (await import("occt-import-js/dist/occt-import-js.wasm?url"))
      .default;
    const occt = await loader({ locateFile: () => wasm });
    const mesh = occt[
      ["igs", "iges"].includes(ext) ? "ReadIgesFile" : "ReadStepFile"
    ](new Uint8Array(buffer), { linearUnit: "millimeter" });
    if (!mesh.success) throw Error("Could not read CAD model");
    scene = new Object3D();
    const { Float32BufferAttribute } = await import("three");
    for (const m of mesh.meshes) {
      const g = new BufferGeometry();
      g.setAttribute(
        "position",
        new Float32BufferAttribute(m.attributes.position.array, 3),
      );
      g.setIndex(m.index.array);
      scene.add(new Mesh(g));
    }
  }
  scene.updateMatrixWorld();
  const clip = new C.Clipper(),
    out: C.Paths = [];
  let count = 0;
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const g = o.geometry,
      a = g.attributes.position;
    for (let j = 0; j < (g.index?.count || a.count) - 2; j += 3) {
      if (++count > 250000)
        throw Error("Reduce the mesh to 250,000 triangles or fewer");
      const tri = [0, 1, 2].map((k) => {
        const v = new Vector3()
          .fromBufferAttribute(a, g.index ? g.index.getX(j + k) : j + k)
          .applyMatrix4(o.matrixWorld);
        return { X: Math.round(v.x * 1000), Y: -Math.round(v.y * 1000) };
      });
      if (!C.Clipper.Orientation(tri)) tri.reverse();
      clip.AddPath(tri, C.PolyType.ptSubject, true);
    }
  });
  clip.Execute(
    C.ClipType.ctUnion,
    out,
    C.PolyFillType.pftNonZero,
    C.PolyFillType.pftNonZero,
  );
  for (const q of out)
    e.add(
      new paper.Path({
        segments: q.map((v) => [v.X / 1000, v.Y / 1000]),
        closed: true,
      }),
    );
}
