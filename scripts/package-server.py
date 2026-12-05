from pathlib import Path
import io
import tarfile

root = Path(__file__).resolve().parents[1]
output = root / 'release/NightSprint-server.tar.gz'
output.parent.mkdir(exist_ok=True)
with tarfile.open(output, 'w:gz') as archive:
    for name in ['server/app.js','server/db.js','server/index.js','server/store.js',
                 'shared/catalog.js','shared/course.js','shared/passwords.js']:
        archive.add(root/'dist-server'/name, arcname=name)
    archive.add(root/'deploy/ubuntu', arcname='deploy')
    data = b'{"type":"module","private":true}\n'
    entry = tarfile.TarInfo('package.json')
    entry.size = len(data)
    archive.addfile(entry, io.BytesIO(data))
print(output)
