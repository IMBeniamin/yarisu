"""Deploy the GitHub main branch to the existing OCibox Compose service."""

import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys


REPO = "https://github.com/IMBeniamin/yarisu.git"
CONTAINER = "yarisu-yarisu-1"
IMAGE = "yarisu-yarisu"
STATE = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state")) / "yarisu"


def output(*args, **kwargs):
    return subprocess.check_output(args, text=True, **kwargs)


def inspect(kind, name):
    return json.loads(output("docker", kind, "inspect", name))[0]


def env_map(entries):
    return dict(entry.split("=", 1) for entry in entries)


def latest_revision(repo):
    if not repo.exists():
        subprocess.run(["git", "init", "--bare", str(repo)], check=True)
    subprocess.run(
        ["git", "-C", str(repo), "fetch", "--no-tags", REPO, "refs/heads/main"],
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
        check=True,
    )
    return output("git", "-C", str(repo), "rev-parse", "FETCH_HEAD^{commit}").strip()


def build(repo, revision, image):
    with subprocess.Popen(
        ["git", "-C", str(repo), "archive", revision], stdout=subprocess.PIPE
    ) as archive:
        with archive.stdout:
            subprocess.run(
                ["docker", "build", "--label", f"org.opencontainers.image.revision={revision}",
                 "--tag", image, "-"],
                stdin=archive.stdout,
                check=True,
            )
        if archive.wait():
            raise RuntimeError("Could not archive the requested revision")
    subprocess.run(
        ["docker", "run", "--rm", "--network", "none", image, "python", "-m", "unittest"],
        check=True,
    )


def compose_settings(running, candidate):
    labels = running["Config"]["Labels"]
    compose = [
        "docker", "compose", "--project-directory",
        labels["com.docker.compose.project.working_dir"],
        "-p", labels["com.docker.compose.project"],
    ]
    for file in labels["com.docker.compose.project.config_files"].split(","):
        compose += ["-f", file]
    live_env = env_map(running["Config"]["Env"])
    app_env = {
        key: value for key, value in live_env.items()
        if key.startswith("YARISU_") or key == "PAPERLESS_BASE_URL"
    }
    compose_env = {
        **os.environ,
        **app_env,
        "YARISU_PROXY_NETWORK": next(iter(running["NetworkSettings"]["Networks"])),
    }
    config = json.loads(output(*compose, "config", "--format", "json", env=compose_env))
    configured_env = {
        **env_map(candidate["Config"]["Env"]),
        **config["services"]["yarisu"]["environment"],
    }
    changed = sorted(key for key, value in app_env.items() if configured_env.get(key) != value)
    if changed:
        raise RuntimeError("Application environment would change: " + ", ".join(changed))

    volume = next(mount["Name"] for mount in running["Mounts"] if mount["Destination"] == "/data")
    if volume != config["volumes"]["data"]["name"]:
        raise RuntimeError("Compose points to a different data volume")
    return compose, compose_env, volume


def backup_database(running, revision):
    mount = next(mount for mount in running["Mounts"] if mount["Destination"] == "/data")
    path = Path(env_map(running["Config"]["Env"])["YARISU_DB_PATH"])
    code = """
import os
from pathlib import Path
import sqlite3
import sys
import tempfile

os.umask(0o077)
directory = Path('/data/.backups')
directory.mkdir(mode=0o700, exist_ok=True)
fd, snapshot = tempfile.mkstemp(prefix=sys.argv[2] + '-', suffix='.sqlite3', dir=directory)
os.close(fd)
try:
    with sqlite3.connect(Path(sys.argv[1]).as_uri() + '?mode=ro', uri=True) as db:
        with sqlite3.connect(snapshot) as copy:
            db.backup(copy)
            if copy.execute('PRAGMA quick_check').fetchone() != ('ok',):
                raise RuntimeError('SQLite backup integrity check failed')
except Exception:
    Path(snapshot).unlink(missing_ok=True)
    raise
print(Path(snapshot).name)
"""
    if mount["Type"] != "volume" or not path.is_relative_to("/data"):
        raise RuntimeError("Expected the production SQLite database in the /data volume")
    snapshot = output("docker", "exec", CONTAINER, "python", "-c", code, str(path), revision[:12])
    print("Verified SQLite backup:", snapshot.strip(), flush=True)


def verify_live():
    code = """
import json
import os
import urllib.request

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

request = urllib.request.Request(
    'http://yarisu-ingress:8080/api/data',
    headers={
        'Host': 'yarisu.imben.co',
        'Authorization': 'Bearer ' + os.environ['YARISU_API_TOKEN'],
    },
)
with urllib.request.build_opener(NoRedirect).open(request, timeout=15) as response:
    payload = json.load(response)
if not isinstance(payload.get('dashboard'), dict) or not payload.get('vehicle'):
    raise RuntimeError('Ingress did not return the live dashboard')
"""
    subprocess.run(["docker", "exec", CONTAINER, "python", "-c", code], check=True)


def recreate(compose, env):
    subprocess.run(
        [*compose, "up", "-d", "--no-deps", "--no-build", "--force-recreate",
         "--wait", "--wait-timeout", "60", "yarisu"],
        env=env,
        check=True,
    )


def deploy():
    repo = STATE / "upstream.git"
    revision = latest_revision(repo)
    rejected = STATE / "rejected-revision"
    running = inspect("container", CONTAINER)
    current_image = inspect("image", running["Image"])
    if current_image["Config"].get("Labels", {}).get("org.opencontainers.image.revision") == revision:
        print("Already deployed:", revision, flush=True)
        return
    if rejected.exists() and rejected.read_text().strip() == revision:
        raise RuntimeError(f"Revision {revision} was rolled back and needs review")

    image = f"{IMAGE}:git-{revision}"
    print("Building main at", revision, flush=True)
    build(repo, revision, image)
    candidate = inspect("image", image)
    compose, env, volume = compose_settings(running, candidate)
    backup_database(running, revision)

    subprocess.run(["docker", "image", "tag", running["Image"], f"{IMAGE}:rollback"], check=True)
    subprocess.run(["docker", "image", "tag", image, f"{IMAGE}:latest"], check=True)
    try:
        recreate(compose, env)
        current = inspect("container", CONTAINER)
        if current["Image"] != candidate["Id"] or current["State"]["Health"]["Status"] != "healthy":
            raise RuntimeError("Candidate image is not the healthy production container")
        if not any(mount.get("Name") == volume and mount["Destination"] == "/data" for mount in current["Mounts"]):
            raise RuntimeError("Production data volume changed during deployment")
        verify_live()
    except Exception:
        rejected.write_text(revision + "\n")
        print("Deployment verification failed. Restoring previous image.", flush=True)
        subprocess.run(["docker", "image", "tag", f"{IMAGE}:rollback", f"{IMAGE}:latest"], check=True)
        recreate(compose, env)
        verify_live()
        raise
    print("Deployed and verified:", revision, flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    STATE.mkdir(parents=True, exist_ok=True)
    with (STATE / "deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            deploy()
        except (RuntimeError, ValueError, OSError, subprocess.SubprocessError) as err:
            sys.exit(f"Deployment failed: {err}")
