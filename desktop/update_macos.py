"""Install a verified release DMG over the running bundle on the same volume."""

import ctypes
import os
import plistlib
import subprocess
import sys
import tempfile
from pathlib import Path


def install(image, bundle, version):
    with tempfile.TemporaryDirectory(prefix=".ShiritaiBot-update-", dir=bundle.parent) as folder:
        staged = Path(folder) / "ShiritaiBot.app"
        # Keep the mount outside the staging tree so cleanup never traverses a mounted image.
        mount = tempfile.mkdtemp(prefix="ShiritaiBot-dmg-")
        try:
            subprocess.run(["/usr/bin/hdiutil", "attach", image, "-readonly", "-nobrowse",
                            "-mountpoint", mount], check=True, stdin=subprocess.DEVNULL)
            try:
                subprocess.run(["/usr/bin/ditto", Path(mount) / "ShiritaiBot.app", staged], check=True)
            finally:
                subprocess.run(["/usr/bin/hdiutil", "detach", mount], check=True)
        finally:
            if os.path.isdir(mount) and not os.path.ismount(mount):
                os.rmdir(mount)
        with (staged / "Contents/Info.plist").open("rb") as stream:
            info = plistlib.load(stream)
        if info["CFBundleIdentifier"] != "dev.shiritaibot.desktop" or info["CFBundleShortVersionString"] != version:
            raise ValueError("Unexpected application in the update image")
        subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", staged], check=True)
        # RENAME_SWAP is atomic. An interrupted or failed replacement leaves a complete app at bundle.
        swap = ctypes.CDLL(None, use_errno=True).renamex_np
        swap.argtypes = (ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint)
        if swap(os.fsencode(staged), os.fsencode(bundle), 0x00000002) != 0:
            raise OSError(ctypes.get_errno(), "Could not replace the installed application")


if __name__ == "__main__":
    install(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
