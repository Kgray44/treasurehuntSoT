"""Own the non-daemonizing host commands for the native iOS Devices UI lane."""
import json
import os
import select
import signal
import subprocess
import sys
import threading
import time


def exited(pid):
    status = os.waitid(os.P_PID, pid, os.WEXITED | os.WNOHANG | os.WNOWAIT)
    # Darwin can also report a stopped child with WEXITED.
    return status is not None and status.si_code in (os.CLD_EXITED, os.CLD_KILLED, os.CLD_DUMPED)


def group_is_empty_except_leader(pid):
    rows = subprocess.check_output(["/bin/ps", "-axo", "pid=,pgid="], text=True, timeout=1)
    return all(int(group) != pid or int(member) == pid for member, group in map(str.split, rows.splitlines()))


def signal_group(pid, requested_signal):
    try:
        os.killpg(pid, requested_signal)
    except ProcessLookupError:
        pass


def drain(pid, milliseconds, requested_signal):
    deadline = time.monotonic() + milliseconds / 1000
    while True:
        if exited(pid) and group_is_empty_except_leader(pid):
            return True
        try:
            signal_group(pid, requested_signal)
        except PermissionError:
            # Darwin can reject killpg after the last live member exits.
            # Accept this only with independent group and child-exit evidence.
            if exited(pid) and group_is_empty_except_leader(pid):
                return True
            raise
        if requested_signal != signal.SIGKILL:
            break
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.02)
    while True:
        if exited(pid) and group_is_empty_except_leader(pid):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.02)


def main():
    # The supervisor starts this guardian in a fresh session. Start the payload
    # in its own group at creation, before it can fork. This lane uses Next and
    # the Playwright test runner to drive XCTest, without launching a detached
    # browser. CoreSimulator guest ownership is verified by the Devices test.
    if sys.platform != "darwin" or os.getsid(0) != os.getpid() or not hasattr(os, "waitid"):
        raise RuntimeError("MACOS_PROCESS_GROUP_UNAVAILABLE")
    # Unbuffered stdin lets the main thread watch the lease without a daemon
    # thread still holding Python's stdin lock when a payload exits naturally.
    lease = os.fdopen(0, "rb", buffering=0, closefd=False)
    config = json.loads(lease.readline())
    stopped = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stopped.set())
    signal.signal(signal.SIGINT, lambda *_: stopped.set())
    command = config["command"]
    pid = os.posix_spawnp(
        command, [command, *config["args"]], os.environ,
        file_actions=[(os.POSIX_SPAWN_OPEN, 0, os.devnull, os.O_RDONLY, 0)],
        setpgroup=0,
        setsigdef=(signal.SIGPIPE,),
    )

    began = time.monotonic()
    escalated = False
    verified = False
    verification_failed = False
    exit_code = None
    try:
        while not exited(pid) and not stopped.is_set():
            if select.select([lease], [], [], 0.02)[0]:
                break
        began = time.monotonic()
        # Keep the outstanding child PID pinned until the last group check.
        # This prevents a later signal from being sent to a recycled group ID.
        verified = drain(pid, config["gracefulMs"], signal.SIGTERM)
        if not verified:
            escalated = True
            verified = drain(pid, config["forceMs"], signal.SIGKILL)
        if verified:
            _, status = os.waitpid(pid, 0)
            exit_code = os.waitstatus_to_exitcode(status)
    except Exception as error:
        verification_failed = True
        escalated = True
        print(f"SOUNDING_LINE_MACOS_PROCESS_GROUP_CLEANUP_FAILED:{type(error).__name__}", file=sys.stderr)
        try:
            signal_group(pid, signal.SIGKILL)
        except OSError:
            pass

    with open(config["receiptPath"], "w", encoding="utf8") as target:
        json.dump({
            "treeReaped": verified and not verification_failed,
            "terminated": escalated,
            "verificationFailed": verification_failed,
            "payloadExitCode": exit_code,
            "payloadPid": pid,
            "cleanupMs": round((time.monotonic() - began) * 1000),
        }, target)
    return exit_code if verified and exit_code is not None and exit_code >= 0 else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        # Launch arguments, environment and exception details may be private.
        print("SOUNDING_LINE_MACOS_PROCESS_GROUP_FAILURE", file=sys.stderr)
        sys.exit(1)
