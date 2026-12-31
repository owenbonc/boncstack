#!/usr/bin/env python3
"""usage: scripts/test-queue.py [--name <suite>] [--lock <path>] [--] command [argument ...]

Runs the command once no other run of the same suite for this repo holds the lock: parallel runs time each other out.
-h or --help prints this. Any other unknown option, invalid --name, or missing command exits 2.

The lock is a kernel flock on one file. The command inherits the locked descriptor, so the lock lasts exactly as long as
this queue or anything it started is alive, and the kernel drops it on any death, SIGKILL included.
"""

import errno
import fcntl
import hashlib
import os
import re
import signal
import stat
import subprocess
import sys


def usage(code):
    print(__doc__.rstrip(), file=sys.stdout if code == 0 else sys.stderr)
    sys.exit(code)


def fail(message):
    print(f"test-queue: {message}", file=sys.stderr)
    sys.exit(1)


def parse_args(argv):
    suite = "test"
    lock_override = None
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg in ("-h", "--help"):
            usage(0)
        if arg == "--":
            i += 1
            break
        if arg == "--name":
            if i + 1 >= len(argv):
                usage(2)
            suite = argv[i + 1]
            i += 2
        elif arg.startswith("--name="):
            suite = arg.split("=", 1)[1]
            i += 1
        elif arg == "--lock":
            if i + 1 >= len(argv):
                usage(2)
            lock_override = argv[i + 1]
            i += 2
        elif arg.startswith("--lock="):
            lock_override = arg.split("=", 1)[1]
            i += 1
        elif arg.startswith("-"):
            usage(2)
        else:
            break
    cmd = argv[i:]
    if not cmd or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", suite):
        usage(2)
    if lock_override is not None and not lock_override:
        usage(2)
    return suite, lock_override, cmd


def repo_id():
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        fail("not inside a git repository; pass --lock or set VERIFY_LOCK")
    if not out:
        fail("could not determine git common directory")
    common = os.path.realpath(out)
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", os.path.basename(os.path.dirname(common))).strip("._-") or "repo"
    digest = hashlib.sha256(common.encode()).hexdigest()[:12]
    return f"{base}-{digest}"


def in_foreground_tty():
    try:
        return os.isatty(0) and os.tcgetpgrp(0) == os.getpgrp()
    except OSError:
        return False


def open_lock(suite, explicit):
    uid = os.geteuid()
    if explicit:
        lock_path = os.path.abspath(explicit)
        parent = os.path.dirname(lock_path)
        name = os.path.basename(lock_path)
        if not name:
            fail(f"invalid lock path: {lock_path}")
        open_parent = (
            "/private/tmp"
            if parent == "/tmp" and sys.platform == "darwin" and os.path.islink("/tmp") and os.path.realpath("/tmp") == "/private/tmp"
            else parent
        )
        strict = False
    else:
        # Fixed /tmp path avoids $TMPDIR divergence across sandboxes and launchd sessions.
        open_parent = os.path.abspath(os.environ.get("BONCSTACK_LOCK_DIR") or f"/tmp/boncstack-locks-{uid}")
        name = f"{repo_id()}-{suite}.lock"
        lock_path = os.path.join(open_parent, name)
        try:
            os.mkdir(open_parent, 0o700)
        except FileExistsError:
            pass
        except OSError as err:
            fail(f"cannot create lock directory {open_parent}: {err}")
        strict = True

    try:
        dir_fd = os.open(open_parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError as err:
        fail(f"cannot open lock directory {open_parent}: {err}")

    try:
        if strict:
            dst = os.fstat(dir_fd)
            if dst.st_uid != uid or stat.S_IMODE(dst.st_mode) != 0o700:
                fail(f"lock directory {open_parent} must be owned by uid {uid} with mode 0700")
        # Split O_CREAT|O_EXCL from O_NOFOLLOW open: macOS APFS raises ENOENT on concurrent O_CREAT|O_NOFOLLOW.
        flags = os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
        try:
            for attempt in range(3):
                try:
                    fd = os.open(name, flags | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=dir_fd)
                    break
                except FileExistsError:
                    pass
                try:
                    fd = os.open(name, flags, dir_fd=dir_fd)
                    break
                except FileNotFoundError:
                    if attempt == 2:
                        raise
        except OSError as err:
            fail(f"cannot open lock file {lock_path}: {err}")
    finally:
        os.close(dir_fd)

    fst = os.fstat(fd)
    if not stat.S_ISREG(fst.st_mode) or fst.st_uid != uid:
        os.close(fd)
        fail(f"lock file {lock_path} must be a regular file owned by uid {uid}")
    return fd, lock_path


def main():
    suite, lock_override, cmd = parse_args(sys.argv[1:])
    explicit = lock_override or os.environ.get("VERIFY_LOCK") or None
    fd, lock_path = open_lock(suite, explicit)

    child = None
    early = []

    def forward(received, _frame):
        if child is None:
            early.append(received)
        else:
            child.send_signal(received)

    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(f"{suite}: waiting for {lock_path}", file=sys.stderr, flush=True)
            fcntl.flock(fd, fcntl.LOCK_EX)
        for sig in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
            # The command inherits an ignored signal, as under nohup, but not a handled one, so handling it here would undo that.
            if signal.getsignal(sig) != signal.SIG_IGN:
                signal.signal(sig, forward)
    except KeyboardInterrupt:
        sys.exit(130)
    try:
        child = subprocess.Popen(cmd, pass_fds=(fd,))
    except OSError as err:
        print(f"{suite}: cannot start {cmd[0]}: {err}", file=sys.stderr)
        sys.exit(127 if err.errno == errno.ENOENT else 126)
    # In a foreground TTY, Ctrl-C already reaches the command via the process group; a second SIGINT would force-quit it.
    if in_foreground_tty():
        signal.signal(signal.SIGINT, signal.SIG_IGN)
    for sig in early:
        child.send_signal(sig)
    status = child.wait()
    sys.exit(128 - status if status < 0 else status)


if __name__ == "__main__":
    main()
