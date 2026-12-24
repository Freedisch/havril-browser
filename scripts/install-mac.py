"""Install the signed local build at its stable Finder and Dock location."""
import ctypes
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile


source = Path(__file__).resolve().parents[1] / "release/Havril-darwin-arm64/Havril.app"
destination = Path("/Applications/Havril.app")


def bundle_id(bundle):
    with (bundle / "Contents/Info.plist").open("rb") as info:
        return plistlib.load(info)["CFBundleIdentifier"]


if destination.is_symlink() or (destination.exists() and bundle_id(destination) != bundle_id(source)):
    raise SystemExit(f"{destination} already belongs to a different installation.")

with tempfile.TemporaryDirectory(prefix=".havril-install-", dir=destination.parent) as directory:
    staged = Path(directory) / destination.name
    subprocess.run(["/usr/bin/ditto", source, staged], check=True)
    subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", staged], check=True)
    if destination.exists():
        # Swap complete bundles on the same volume. A failed update keeps the old app in place.
        rename_swap = 0x00000002  # RENAME_SWAP in Darwin's sys/stdio.h
        renamex_np = ctypes.CDLL(None, use_errno=True).renamex_np
        renamex_np.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
        if renamex_np(os.fsencode(staged), os.fsencode(destination), rename_swap) != 0:
            error = ctypes.get_errno()
            raise OSError(error, os.strerror(error), str(destination))
    else:
        staged.rename(destination)

print(f"Installed {destination}")
