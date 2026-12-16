from pathlib import Path
import json, subprocess, sys
root = Path(__file__).resolve().parent.parent
out = root/'artifacts'
out.mkdir(exist_ok=True)
with (out/'ThirdParty.txt').open('w') as f:
    def add(name, lic, path):
        f.write('\n\n'+name+'  '+(lic or '')+'\n')
        for doc in sorted(path.glob('*')):
            if doc.is_file() and doc.name.lower().startswith(('license','copying','notice','licence','ofl.')) and doc.suffix.lower() in ('','.txt','.md','.rst'):
                f.write(doc.read_text(errors='replace')+'\n')
    for folder, entry in json.loads((root/'package-lock.json').read_text())['packages'].items():
        if not folder or entry.get('dev'): continue
        path=root/folder
        if path.exists():
            add(folder.split('node_modules/')[-1]+' '+entry.get('version',''),entry.get('license'),path)
    add('Open CASCADE','LGPL-2.1 with exception',root/'node_modules/occt-import-js/dist')
    platforms = sys.argv[1:] or ['aarch64-apple-darwin', 'x86_64-pc-windows-gnu', 'x86_64-unknown-linux-gnu']
    meta=json.loads(subprocess.check_output(['cargo','metadata','--locked', *['--filter-platform='+p for p in platforms], '--format-version=1'],cwd=root/'src-tauri'))
    for pkg in meta['packages']:
        if pkg['source']: add(pkg['name']+' '+pkg['version'],pkg['license'],Path(pkg['manifest_path']).parent)
