"""Build an offline Docker bundle from an already verified YarnPilot release ZIP."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import uuid
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
JAR = "server/target/yarnpilot.jar"


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def prepare(archive, work):
    match = re.fullmatch(r"YarnPilot-(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)\.zip", archive.name)
    if not match or not archive.is_file():
        raise ValueError("Expected YarnPilot-<version>.zip")
    version = match[1]
    digest = Path(str(archive) + ".sha256").read_text("utf-8-sig").split()[0]
    if sha256(archive) != digest.lower():
        raise ValueError("ZIP checksum mismatch")

    # Never send a working directory, credentials or the full release to Docker.
    with ZipFile(archive) as bundle:
        jar = bundle.read(JAR)
        with ZipFile(io.BytesIO(jar)) as app:
            manifest = app.read("META-INF/MANIFEST.MF").decode().splitlines()
            page = app.read("BOOT-INF/classes/static/index.html")
        if (f"Implementation-Version: {version}" not in manifest or
                f'name="yarnpilot-version" content="{version}"'.encode() not in page):
            raise ValueError("JAR / UI version mismatch")
        (work / JAR).parent.mkdir(parents=True)
        (work / JAR).write_bytes(jar)
        packages = ("liquid-glass", "geist", "geist-mono", "noto-sans-sc", "echarts",
                    "zrender", "i18next", "lucide-react", "react", "react-dom",
                    "scheduler", "tailwindcss", "tslib")
        notices = [f"licenses/{pkg}-LICENSE.txt" for pkg in packages]
        notices += ["licenses/echarts-NOTICE.txt", "licenses/echarts-LICENSE-d3.txt",
                    "licenses/tslib-CopyrightNotice.txt"]
        if set(notices) != {n for n in bundle.namelist() if n.startswith("licenses/")}:
            raise ValueError("Review changes to the third-party notices before packaging")
        for name in notices:
            bundle.extract(name, work)
    shutil.copyfile(ROOT / "Dockerfile", work / "Dockerfile")
    return version


def check_startup(work, compose):
    """Exercise the actual read-only filesystem, SQLite, mounts and HTTP health check."""
    (work / "compose.yaml").write_text(compose, encoding="utf-8")
    project = "yp-package-" + uuid.uuid4().hex
    cmd = ["docker", "compose", "-p", project, "-f", "compose.yaml"]
    env = dict(os.environ, YARNPILOT_PORT="0")
    try:
        subprocess.run([*cmd, "up", "-d", "--wait", "--wait-timeout", "90"],
                       cwd=work, env=env, check=True)
    finally:
        # Only this disposable project owns the volume. Never use the developer project.
        subprocess.run([*cmd, "down", "--volumes"], cwd=work, env=env, check=True)


def package(archive):
    with tempfile.TemporaryDirectory(prefix="yarnpilot-") as temp:
        work = Path(temp)
        version = prepare(archive, work)
        image = f"yarnpilot:{version}"
        platform = subprocess.check_output(
            ["docker", "version", "--format", "{{.Server.Os}}-{{.Server.Arch}}"], text=True
        ).strip()
        if platform not in ("linux-amd64", "linux-arm64"):
            raise ValueError("Requires a Linux amd64 or arm64 Docker Engine")
        target = archive.with_name(f"YarnPilot-{version}-docker-{platform}.zip")
        checksum = Path(str(target) + ".sha256")
        if target.exists() or checksum.exists():
            raise FileExistsError(target)

        args = ["docker", "build", "--load", "--target", "packaged", "--tag", image,
                "--platform", platform.replace("-", "/"),
                "--label", f"org.opencontainers.image.version={version}"]
        if os.getenv("BASE_REGISTRY"):
            args.extend(["--build-arg", "BASE_REGISTRY"])
        subprocess.run([*args, str(work)], check=True)

        compose = (ROOT / "compose.yaml").read_text(encoding="utf-8")
        compose = compose.replace("name: yarnpilot-dev", "name: yarnpilot")
        compose = compose.replace("image: yarnpilot:dev", f"image: {image}").replace("    build: .\n", "")
        if "build:" in compose or f"image: {image}\n" not in compose:
            raise ValueError("Review changes to compose.yaml before packaging")
        check_startup(work, compose)
        output = work / target.name
        with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=5) as bundle:
            bundle.writestr("compose.yaml", compose)
            for name in ("README.md", "start.cmd", "start.sh"):
                text = (ROOT / "deploy" / name).read_text(encoding="utf-8")
                bundle.writestr(name, text.replace("\n", "\r\n") if name.endswith(".cmd") else text)
            with bundle.open("yarnpilot.tar", "w") as dest:
                with subprocess.Popen(["docker", "image", "save", image], stdout=subprocess.PIPE) as proc:
                    shutil.copyfileobj(proc.stdout, dest, length=1024 * 1024)
                    if proc.wait():
                        raise RuntimeError("docker image save failed")
        digest = sha256(output)
        shutil.move(output, target)
        checksum.write_text(f"{digest}  {target.name}\n", encoding="ascii")
        print(digest, target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    package(parser.parse_args().archive.resolve())
