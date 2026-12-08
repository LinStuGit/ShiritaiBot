"""Consistent pre-cleanup snapshots, kept beside each profile's database."""

import sqlite3
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path
from tempfile import NamedTemporaryFile

PREFIX = "state-pre-cleanup-"


def snapshot(home: Path, today: date) -> None:
    directory = home / "backups"
    directory.mkdir(mode=0o700, exist_ok=True)
    destination = directory / f"{PREFIX}{today}.sqlite3"
    if destination.exists():
        return
    with NamedTemporaryFile(prefix=PREFIX, dir=directory, delete=False) as temporary:
        path = Path(temporary.name)
    try:
        uri = (home / "state.sqlite3").resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True)) as source, closing(sqlite3.connect(path)) as target:
            source.backup(target)
        path.replace(destination)
    finally:
        path.unlink(missing_ok=True)


def prune_snapshots(home: Path, today: date) -> None:
    for path in (home / "backups").glob(f"{PREFIX}????-??-??.sqlite3"):
        try:
            created = date.fromisoformat(path.stem.removeprefix(PREFIX))
        except ValueError:
            continue
        if created <= today - timedelta(days=30):
            path.unlink(missing_ok=True)
