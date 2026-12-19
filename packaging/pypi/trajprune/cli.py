"""Thin CLI launcher that executes the bundled TrajPrune Node.js server & Web UI."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional, Sequence, Tuple

MIN_NODE_VERSION = (22, 5)
_NODE_VERSION_RE = re.compile(r"^v?(\d+)\.(\d+)(?:\.(\d+))?")


def _find_cli_js() -> Path:
    pkg_dir = Path(__file__).resolve().parent
    bundled = pkg_dir / "_dist" / "server" / "cli.js"
    if bundled.is_file():
        return bundled

    # Support editable installs from a source checkout where `npm run build` populated dist/.
    repo_dist = pkg_dir.parent.parent.parent / "dist" / "server" / "cli.js"
    if repo_dist.is_file():
        return repo_dist

    raise FileNotFoundError(
        "Bundled TrajPrune assets (_dist/server/cli.js) were not found.\n"
        "If running from a source checkout, run `npm run build && npm run package:release` first."
    )


def _find_bundled_node() -> Optional[str]:
    try:
        import nodejs_wheel.executable as nw_exec  # type: ignore[import-not-found]
    except Exception:
        return None

    root = Path(nw_exec.ROOT_DIR)
    candidates = (
        [root / "node.exe", root / "bin" / "node.exe"]
        if os.name == "nt"
        else [root / "bin" / "node", root / "node"]
    )
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return None


def _parse_node_version(raw: str) -> Optional[Tuple[int, int]]:
    match = _NODE_VERSION_RE.match(raw.strip())
    if not match:
        return None
    return int(match.group(1)), int(match.group(2))


def _find_system_runtime() -> Optional[str]:
    node_path = shutil.which("node")
    if node_path:
        try:
            proc = subprocess.run(
                [node_path, "--version"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            ver = _parse_node_version(proc.stdout)
            if ver is not None and ver >= MIN_NODE_VERSION:
                return node_path
        except Exception:
            pass

    bun_path = shutil.which("bun")
    if bun_path:
        return bun_path

    return None


def _resolve_runtime() -> str:
    override = os.environ.get("TRAJPRUNE_RUNTIME", "").strip()
    if override:
        resolved = shutil.which(override) or override
        if Path(resolved).is_file():
            return resolved
        raise RuntimeError(f"TRAJPRUNE_RUNTIME points to a missing executable: {override}")

    bundled = _find_bundled_node()
    if bundled:
        return bundled

    system = _find_system_runtime()
    if system:
        return system

    raise RuntimeError(
        "Unable to locate Node.js >=22.5 or Bun to run TrajPrune.\n"
        "Reinstall `trajprune` (which includes `nodejs-wheel-binaries`) or install Node.js >=22.5."
    )


def main(argv: Optional[Sequence[str]] = None) -> None:
    args = list(sys.argv[1:] if argv is None else argv)
    try:
        cli_js = _find_cli_js()
        runtime = _resolve_runtime()
    except Exception as exc:
        print(f"trajprune: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc

    cmd = [runtime, str(cli_js), *args]
    if os.name != "nt":
        os.execv(runtime, cmd)
    raise SystemExit(subprocess.call(cmd))
