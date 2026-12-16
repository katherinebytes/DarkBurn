from pathlib import Path
import json
import shutil
import zipfile

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'package.json').read_text())['version']
out = root / 'Release' / version
out.mkdir(exist_ok=True, parents=True)
target = root / 'src-tauri/target'
msvc = target / 'x86_64-pc-windows-msvc/release'
if (msvc / 'darkburn.exe').is_file():
    path = msvc
    installer, = (path / 'bundle/nsis').glob('*-setup.exe')
else:
    path = target / 'x86_64-pc-windows-gnu/release'
    installer = root / 'artifacts/DarkBurn-Setup-x64.exe'
    if not (path / 'WebView2Loader.dll').exists():
        raise SystemExit("Missing GNU WebView2 loader")
shutil.copy2(installer, out / 'DarkBurn-Setup-x64.exe')
shutil.copy2(path / 'darkburn.exe', out / 'darkburn.exe')
with zipfile.ZipFile(out / 'DarkBurn-Windows-x64-portable.zip', 'w', zipfile.ZIP_DEFLATED) as package:
    files = [path/'darkburn.exe',root/'artifacts/ThirdParty.txt',root/'README.md']
    if (path/'WebView2Loader.dll').exists():
        files.append(path/'WebView2Loader.dll')
    for item in files:
        package.write(item,'DarkBurn/'+item.name)
