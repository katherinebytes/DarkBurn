"""Produce Mint/Debian and unpack-anywhere packages from the same Linux ELF."""
from pathlib import Path
import gzip
import hashlib
import io
import json
import os
import tarfile
import time

root = Path(__file__).resolve().parents[1]
version = json.loads((root / "package.json").read_text())["version"]
dest = root / "Release" / version
dest.mkdir(exist_ok=True, parents=True)
timestamp = int(os.environ.get("SOURCE_DATE_EPOCH", time.time()))
program = (root / "src-tauri/target/x86_64-unknown-linux-gnu/release/darkburn").read_bytes()
if program[:6] != b"\x7fELF\x02\x01" or program[18:20] != b"\x3e\x00":
    raise SystemExit("Expected an x86-64 Linux binary")
notices = (root / "artifacts/ThirdParty.txt").read_bytes()
if b'webkit2gtk ' not in notices:
    raise SystemExit("Regenerate third-party notices for Linux")
guide = (root / "README.md").read_bytes()

def archive(files):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w", format=tarfile.GNU_FORMAT) as tar:
        # dpkg extracts entries in order. Every parent must precede its children.
        parents = set()
        for name in files:
            parts = name.split("/")
            for end in range(1, len(parts)):
                parents.add("/".join(parts[:end]))
        for parent in sorted(parents):
            entry = tarfile.TarInfo(parent + "/")
            entry.type = tarfile.DIRTYPE
            entry.mtime = timestamp
            entry.mode = 0o755
            entry.uname = entry.gname = "root"
            tar.addfile(entry)
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mtime = timestamp
            info.mode = 0o755 if name.endswith("/darkburn") else 0o644
            info.uname = info.gname = "root"
            tar.addfile(info, io.BytesIO(data))
    return gzip.compress(out.getvalue(), compresslevel=6, mtime=timestamp)

desktop = b"""[Desktop Entry]
Type=Application
Name=DarkBurn
GenericName=Vector editor
Comment=Design and simulate projects for a ZING CO2 laser
Exec=darkburn
Icon=darkburn
Terminal=false
Categories=Graphics;VectorGraphics;
Keywords=ZING;Ruida;laser;CAD;SVG;Education;
StartupWMClass=darkburn
"""
files = {
    "usr/bin/darkburn": program,
    "usr/share/applications/darkburn.desktop": desktop,
    "usr/share/doc/darkburn/copyright": notices,
    "usr/share/doc/darkburn/README.md": guide,
}
for size, name in [(32, "32x32"), (64, "64x64"), (128, "128x128"), (256, "128x128@2x"), (512, "icon")]:
    image = (root / f"src-tauri/icons/{name}.png").read_bytes()
    assert int.from_bytes(image[16:20], 'big') == size
    files[f"usr/share/icons/hicolor/{size}x{size}/apps/darkburn.png"] = image

control = f"""Package: darkburn
Version: {version}
Architecture: amd64
Maintainer: DarkBurn <contact@k8i.xyz>
Section: graphics
Priority: optional
Installed-Size: {sum((len(f)+1023)//1024 for f in files.values())}
Depends: libc6 (>= 2.35), libgcc-s1, libwebkit2gtk-4.1-0, libjavascriptcoregtk-4.1-0, libgtk-3-0t64 | libgtk-3-0, libglib2.0-0t64 | libglib2.0-0, libsoup-3.0-0, libdbus-1-3, libcairo2, libgdk-pixbuf-2.0-0
Homepage: https://darkburn.k8i.xyz
Description: Offline vector editor and simulator for the ZING CO2 laser
 Draw and import artwork, manage material presets, and review job paths.
 Machine communication is experimental and has not been commissioned.
""".encode()
md5sums = "".join(f"{hashlib.md5(data).hexdigest()}  {name}\n" for name,data in files.items())
parts = {"debian-binary": b"2.0\n",
         "control.tar.gz": archive({"./control": control, "./md5sums": md5sums.encode()}),
         "data.tar.gz": archive({"./"+name: data for name,data in files.items()})}
# Write the portable ar format so packaging also works on the Mac build host.
with (dest / "DarkBurn-Mint-amd64.deb").open("wb") as deb:
    deb.write(b"!<arch>\n")
    for name, data in parts.items():
        hdr = f"{name+'/':16}{timestamp:<12}{0:<6}{0:<6}{'100644':8}{len(data):<10}`\n"
        assert len(hdr)==60
        deb.write(hdr.encode()+data+(b"\n" if len(data)%2 else b""))
(dest / "DarkBurn-Linux-x64").write_bytes(program)
portable = {"DarkBurn/darkburn":program, "DarkBurn/ThirdParty.txt":notices, "DarkBurn/README.md":guide}
(dest / "DarkBurn-Linux-x64.tar.gz").write_bytes(archive(portable))
