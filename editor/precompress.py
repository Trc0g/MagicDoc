"""Build gzip sidecars after DocumentServer regenerates fonts, as the ds user."""
import gzip
import os
from pathlib import Path
import shutil
import stat
import tempfile

root = Path('/var/www/euro-office/documentserver')


def compress(source):
    if not source.is_file() or source.is_symlink():
        return
    target = source.with_name(source.name + '.gz')
    directory = source.parent
    mode = stat.S_IMODE(directory.stat().st_mode)
    # The vendor marks these directories read-only after font generation.
    directory.chmod(mode | stat.S_IWUSR)
    try:
        with tempfile.TemporaryDirectory(dir=directory) as scratch:
            with (Path(scratch) / "asset.gz").open("wb") as tmp:
                with source.open('rb') as data, gzip.GzipFile(filename='', fileobj=tmp, mode='wb', compresslevel=5) as output:
                    shutil.copyfileobj(data, output)
                tmp.flush()
                if tmp.tell() < source.stat().st_size:
                    os.fchmod(tmp.fileno(), 0o644)
                    os.replace(tmp.name, target)
                else:
                    target.unlink(missing_ok=True)
    finally:
        directory.chmod(mode)


for app in ('cell', 'word', 'slide'):
    for name in ('sdk-all.js', 'sdk-all-min.js'):
        compress(root / 'sdkjs' / app / name)
for name in ('libfont/engine/fonts.wasm', 'Charts/ChartStyles.js', 'AllFonts.js'):
    compress(root / 'sdkjs/common' / name)
for font in (root / 'fonts').iterdir():
    if font.name.isdecimal():
        compress(font)
