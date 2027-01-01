# The part of Ducky that works on another computer. `link.ts` sends this text over each
# connection, so it is never installed there. It speaks one JSON object on each line, and never
# starts a shell with something that Ducky sent. It has only ASCII characters, and needs
# Python 3.6.
import base64
import errno
import json
import os
import queue
import re
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor

# An answer has 64 MB at most, and base64 makes the bytes longer.
MOST = 48 * 1024 * 1024
PART = 64 * 1024
CONNECTIONS = 16

output = threading.Lock()
login = {}
running = {}
# The commands between their start and their place in `running`.
starting = set()
# Has something once the helper has to end.
leaving = []
cancelled = set()
connections = {}
listener = {}
state = threading.Lock()

# Whether the service of a joined computer wants the names of the programs, for its log.
LOGS = os.environ.pop("DUCKY_LOGS", None) is not None
# The first arguments that say what a program does, and nothing private.
KNOWN = "account agent clone fetch push run send stop workspace worktree".split()


class Failed(Exception):
    def __init__(self, name):
        Exception.__init__(self, name)
        self.name = name


def send(message):
    data = (json.dumps(message, separators=(",", ":")) + "\n").encode("ascii")
    with output:
        try:
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
        except (OSError, ValueError):
            # Ducky went away. A command that runs still ends by itself.
            pass


def raw(text):
    return text.encode("utf-8", "surrogateescape")


def shown(data):
    return data.decode("utf-8", "surrogateescape")


def packed(data):
    return base64.b64encode(data).decode("ascii")


def kind_of(mode):
    if stat.S_ISREG(mode):
        return "file"
    if stat.S_ISDIR(mode):
        return "folder"
    return "link" if stat.S_ISLNK(mode) else "other"


def code_of(error):
    return errno.errorcode.get(error.errno, "EIO")


def hello(args, _):
    shell = os.environ.get("SHELL") or "/bin/sh"
    path = os.environ.get("PATH", os.defpath)
    try:
        found = subprocess.run(
            [shell, "-l", "-c", "env"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=10,
        )
        for line in found.stdout.split(b"\n"):
            if line.startswith(b"PATH="):
                path = shown(line[5:])
    except (OSError, subprocess.SubprocessError):
        pass
    login["PATH"] = path
    home = os.path.realpath(os.path.expanduser("~"))
    # Before `listen` can make it. The ID is random, so only an account that Ducky used has it.
    folder = os.path.join(home, ".ducky-agents", args.get("computer") or "")
    return {
        "knows": bool(args.get("computer")) and os.path.isdir(folder),
        "home": home,
        "platform": sys.platform,
        "path": path,
    }


def stop(process, how):
    try:
        # With the programs that it started.
        os.killpg(process.pid, how)
    except OSError:
        pass


def note(argv):
    if not LOGS:
        return
    known = argv[1:2] if argv[1:2] and argv[1] in KNOWN else []
    try:
        sys.stderr.write("ran " + " ".join([os.path.basename(argv[0])] + known) + "\n")
        sys.stderr.flush()
    except (OSError, ValueError):
        pass


def leave(*_):
    """Ends now, with each command. It interrupts the main thread, which can hold a lock, so it
    takes none."""
    leaving.append(True)
    end = time.monotonic() + 1
    while starting and time.monotonic() < end:
        time.sleep(0.01)
    for process in list(running.values()):
        stop(process, signal.SIGTERM)
    found = dict(listener)
    if "made" in found and same(found["path"], found["made"]):
        os.unlink(found["path"])
    os._exit(0)


def run(args, number):
    env = dict(os.environ)
    env.update(login)
    if args.get("plain"):
        env = {k: v for k, v in env.items() if not k.startswith("GIT_")}
    env.update(args.get("set") or {})
    for name in args.get("unset") or []:
        env.pop(name, None)
    given = args.get("stdin")
    most = min(args.get("most") or MOST, MOST)
    cwd = args.get("cwd")
    with state:
        if number in cancelled:
            raise Failed("ABORT_ERR")
    starting.add(number)
    try:
        if leaving:
            raise Failed("ABORT_ERR")
        process = subprocess.Popen(
            [raw(part) for part in args["argv"]],
            cwd=raw(cwd) if cwd else os.path.expanduser("~"),
            env={raw(k): raw(v) for k, v in env.items()},
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
        )
        running[number] = process
    finally:
        starting.discard(number)
    note(args["argv"])
    ended = {}
    with state:
        if number in cancelled:
            stop(process, signal.SIGTERM)

    def give():
        try:
            if given is not None:
                process.stdin.write(base64.b64decode(given))
            process.stdin.close()
        except (OSError, ValueError):
            # It ended before it read everything. Its exit code tells why.
            pass

    def take(stream, parts):
        size = 0
        while True:
            data = stream.read1(PART)
            if not data:
                return
            size += len(data)
            if size > most:
                ended["name"] = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
                stop(process, signal.SIGTERM)
                return
            parts.append(data)

    def late():
        ended["killed"] = True
        stop(process, signal.SIGTERM)

    out, err = [], []
    threads = [
        threading.Thread(target=give, daemon=True),
        threading.Thread(target=take, args=(process.stdout, out), daemon=True),
        threading.Thread(target=take, args=(process.stderr, err), daemon=True),
    ]
    for thread in threads:
        thread.start()
    timer = None
    if args.get("timeout"):
        timer = threading.Timer(args["timeout"] / 1000.0, late)
        timer.daemon = True
        timer.start()
    try:
        # One that ignores the signal gets another one that it cannot ignore.
        while True:
            try:
                process.wait(5)
                break
            except subprocess.TimeoutExpired:
                if ended or number in cancelled:
                    stop(process, signal.SIGKILL)
        for thread in threads[1:]:
            # A program that it left behind can keep its output open.
            thread.join(5)
    finally:
        if timer:
            timer.cancel()
        with state:
            running.pop(number, None)
    code = process.returncode
    answer = {
        "code": code if code >= 0 else None,
        "stdout": packed(b"".join(out)),
        "stderr": packed(b"".join(err)),
    }
    if code < 0:
        answer["signal"] = signal.Signals(-code).name
    if ended.get("killed"):
        answer["killed"] = True
    if "name" in ended:
        answer["name"] = ended["name"]
    return answer


def about(found):
    return {
        "kind": kind_of(found.st_mode),
        "size": found.st_size,
        "mode": found.st_mode,
        "mtime": str(found.st_mtime_ns),
        "ctime": str(found.st_ctime_ns),
    }


def info(args, _):
    look = os.stat if args.get("follow") else os.lstat
    rows = []
    for path in args["paths"]:
        try:
            rows.append(about(look(raw(path))))
        except OSError as error:
            rows.append({"code": code_of(error)})
    return rows


def read(args, _):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
    file = os.open(raw(args["path"]), flags)
    try:
        found = os.fstat(file)
        if not stat.S_ISREG(found.st_mode):
            raise Failed("ENOTFILE")
        at = args.get("start", 0)
        left = min(args.get("limit", MOST), MOST)
        parts = []
        while left > 0:
            data = os.pread(file, min(left, 1 << 20), at)
            if not data:
                break
            parts.append(data)
            at += len(data)
            left -= len(data)
        return dict(about(found), bytes=packed(b"".join(parts)))
    finally:
        os.close(file)


def entries(folder, start, recursive, rows):
    with os.scandir(folder) as found:
        for entry in found:
            name = os.path.join(start, entry.name) if start else entry.name
            if entry.is_symlink():
                kind = "link"
            elif entry.is_dir(follow_symlinks=False):
                kind = "folder"
            elif entry.is_file(follow_symlinks=False):
                kind = "file"
            else:
                kind = "other"
            rows.append({"name": shown(name), "kind": kind})
            if recursive and kind == "folder":
                entries(entry.path, name, True, rows)
    return rows


def listing(args, _):
    return entries(raw(args["path"]), b"", args.get("recursive"), [])


def real(args, _):
    path = raw(args["path"])
    # `realpath` alone also answers for what is not there.
    os.stat(path)
    return shown(os.path.realpath(path))


def write(args, _):
    path = raw(args["path"])
    mode = args.get("mode")
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
    file = os.open(path, flags, 0o666 if mode is None else mode)
    try:
        with os.fdopen(file, "wb") as stream:
            if mode is not None:
                os.fchmod(stream.fileno(), mode)
            stream.write(base64.b64decode(args["bytes"]))
    except OSError:
        os.unlink(path)
        raise


def append(args, _):
    with open(raw(args["path"]), "ab") as stream:
        stream.write(base64.b64decode(args["bytes"]))


def make_folder(args, _):
    os.makedirs(raw(args["path"]), args.get("mode") or 0o777, exist_ok=True)


def make_temp(args, _):
    return tempfile.mkdtemp(prefix=args["start"])


def copy(args, _):
    source, target = raw(args["from"]), raw(args["to"])
    second = os.stat(source).st_mtime_ns // 1000000000
    shutil.copyfile(source, target)
    if args.get("wholeSecond"):
        os.utime(target, (second, second))


def rename(args, _):
    source, target = raw(args["from"]), raw(args["to"])
    if os.path.lexists(target):
        raise Failed("EEXIST")
    os.rename(source, target)


def remove(args, _):
    path = raw(args["path"])
    try:
        if stat.S_ISDIR(os.lstat(path).st_mode):
            shutil.rmtree(path)
        else:
            os.unlink(path)
    except FileNotFoundError:
        pass


def query(args, _):
    try:
        import sqlite3
        from urllib.parse import quote
    except ImportError:
        raise Failed("ENOSQLITE")
    path = raw(args["path"])
    os.stat(path)
    if not args["sql"].lstrip().upper().startswith(("SELECT", "WITH")):
        raise Failed("EPERM")
    try:
        base = sqlite3.connect("file:" + quote(path) + "?mode=ro", uri=True)
        try:
            base.row_factory = sqlite3.Row
            rows = base.execute(args["sql"], args.get("values") or [])
            return [
                {
                    key: None if isinstance(row[key], bytes) else row[key]
                    for key in row.keys()
                }
                for row in rows
            ]
        finally:
            base.close()
    except sqlite3.Error:
        # Its text can have a path.
        raise Failed("ESQLITE")


def database_at(path):
    """The size and the time of the file and of its log, if the log has something, and if its
    index is there."""
    found = os.stat(path)
    stamp = [(found.st_size, found.st_mtime_ns)]
    log = 0
    try:
        found = os.stat(path + b"-wal")
        log = found.st_size
        stamp.append((found.st_size, found.st_mtime_ns))
    except FileNotFoundError:
        pass
    return stamp, log > 0, os.path.exists(path + b"-shm")


def is_busy(error):
    code = getattr(error, "sqlite_errorcode", None)
    if code is not None:
        return code & 0xFF in (5, 6, 8)
    # Python has the code since 3.11.
    return "locked" in str(error) or "readonly" in str(error)


def rows(args, _):
    try:
        import sqlite3
        from urllib.parse import quote
    except ImportError:
        raise Failed("ENOSQLITE")
    if not re.match(r"\s*(SELECT|WITH)\b", args["sql"], re.IGNORECASE):
        raise Failed("EPERM")
    path = os.path.realpath(raw(args["path"]))
    before, log, index = database_at(path)
    # To open it would make the index.
    if log and not index:
        raise Failed("EBUSY")
    # A normal open for reading makes two files, and `immutable` makes none.
    # With a log, SQLite would repair a wrong index in its file, except with `readonly_shm`.
    how = "?mode=ro&readonly_shm=1" if log else "?immutable=1"
    found, failed = None, "ESQLITE"
    try:
        base = sqlite3.connect("file:" + quote(path) + how, uri=True, timeout=0)
        try:
            base.row_factory = sqlite3.Row
            found = [
                {
                    key: None if isinstance(row[key], bytes) else row[key]
                    for key in row.keys()
                }
                for row in base.execute(args["sql"], args.get("values") or [])
            ]
        finally:
            base.close()
    except sqlite3.Error as error:
        # Its text can have a path.
        if is_busy(error):
            failed = "EBUSY"
    if (found is None or not log) and database_at(path)[0] != before:
        raise Failed("EBUSY")
    if found is None:
        raise Failed(failed)
    return found


def private(folder):
    try:
        os.mkdir(folder, 0o700)
    except FileExistsError:
        pass
    found = os.lstat(folder)
    if (
        not stat.S_ISDIR(found.st_mode)
        or found.st_uid != os.getuid()
        or found.st_mode & 0o077
    ):
        raise Failed("EUNSAFE")


def same(path, known):
    try:
        found = os.lstat(path)
    except OSError:
        return False
    return (found.st_dev, found.st_ino) == known


def listen(args, _):
    # The folder that has those of all the computers can be there already.
    top = os.path.join(os.path.realpath(os.path.expanduser("~")), ".ducky-agents")
    private(top)
    folder = os.path.join(top, args["computer"])
    private(folder)
    private(os.path.join(folder, "keys"))
    path = os.path.join(folder, "ducky.sock")
    try:
        found = os.lstat(path)
        if not stat.S_ISSOCK(found.st_mode) or found.st_uid != os.getuid():
            raise Failed("EUNSAFE")
        os.unlink(path)
    except FileNotFoundError:
        pass
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    # The system refuses a long path here, but not a short name in this folder. Only the owner
    # of the folder can reach it before its own mode is set.
    os.chdir(folder)
    server.bind("ducky.sock")
    os.chmod(path, 0o600)
    server.listen(CONNECTIONS)
    made = os.lstat(path)
    listener.update(server=server, path=path, made=(made.st_dev, made.st_ino))
    threading.Thread(target=accept, args=(server,), daemon=True).start()
    return {"socket": path, "keys": os.path.join(folder, "keys")}


def accept(server):
    number = 0
    while True:
        try:
            stream, _ = server.accept()
        except OSError:
            return
        with state:
            full = len(connections) >= CONNECTIONS
        if full:
            stream.close()
            continue
        number += 1
        parts = queue.Queue()
        with state:
            connections[number] = parts
        send({"open": number})
        for target in (receive, answer):
            threading.Thread(
                target=target, args=(number, stream, parts), daemon=True
            ).start()


def receive(number, stream, parts):
    try:
        while True:
            data = stream.recv(PART)
            if not data:
                break
            send({"conn": number, "data": packed(data)})
    except OSError:
        parts.put(None)
    send({"end": number})


def answer(number, stream, parts):
    try:
        while True:
            data = parts.get()
            if data is None:
                break
            stream.sendall(data)
    except OSError:
        pass
    try:
        stream.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass
    stream.close()
    with state:
        connections.pop(number, None)


ops = {
    "hello": hello,
    "run": run,
    "info": info,
    "read": read,
    "list": listing,
    "real": real,
    "write": write,
    "append": append,
    "makeFolder": make_folder,
    "makeTemp": make_temp,
    "copy": copy,
    "rename": rename,
    "remove": remove,
    "query": query,
    "rows": rows,
    "listen": listen,
}


def work(number, op, args):
    try:
        message = {"id": number, "ok": ops[op](args, number)}
    except Failed as error:
        message = {"id": number, "error": {"name": error.name}}
    except OSError as error:
        message = {"id": number, "error": {"name": code_of(error)}}
    except Exception:
        # Its text can have a path or a value.
        message = {"id": number, "error": {"name": "EFAILED"}}
    with state:
        cancelled.discard(number)
    send(message)


def main():
    signal.signal(signal.SIGTERM, leave)
    commands = ThreadPoolExecutor(16)
    files = ThreadPoolExecutor(16)
    # What came with the first line is already in this buffer, so nothing else may read.
    for line in iter(sys.stdin.readline, ""):
        try:
            message = json.loads(line)
            if message.get("op") == "ping":
                # Outside the pools, so that it only measures the connection.
                send({"id": message["id"], "ok": None})
            elif "op" in message:
                op = message["op"]
                pool = commands if op == "run" else files
                pool.submit(work, message["id"], op, message.get("args") or {})
            elif "cancel" in message:
                with state:
                    cancelled.add(message["cancel"])
                    process = running.get(message["cancel"])
                if process:
                    stop(process, signal.SIGTERM)
            elif "conn" in message:
                with state:
                    parts = connections.get(message["conn"])
                if parts:
                    end = message.get("end")
                    parts.put(None if end else base64.b64decode(message["data"]))
        except Exception:
            # One wrong message must not end the others.
            continue
    if listener:
        listener["server"].close()
        if same(listener["path"], listener["made"]):
            os.unlink(listener["path"])
    commands.shutdown()
    files.shutdown()


main()
