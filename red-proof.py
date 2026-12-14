"""Red proof for @argszero/dsh-orphan-session-hide.

Each arm copies the built plugin into its own scratch directory, applies one
exact string replacement to lib/index.js (asserting the string occurs exactly
once), runs the suite there, and records which test names failed. A0 is the
unmutated control: if A0 is not green the harness itself is wrong and every
other arm is meaningless.
"""
import json
import os
import re
import shutil
import subprocess
import sys

SRC = os.path.dirname(os.path.abspath(__file__))
SCRATCH = os.path.join(SRC, "redarm")
LIB = os.path.join("lib", "index.js")

# (arm, behaviour the arm is meant to neuter, old, new)
ARMS = [
    ("A0-control", "nothing — the unmutated build", None, None),

    ("A1-no-cwd-kept",
     "a row without a cwd is kept",
     "    if (typeof cwd !== 'string' || cwd.length === 0)\n"
     "        return { kind: 'kept', reason: 'no-cwd' };",
     "    if (false)\n"
     "        return { kind: 'kept', reason: 'no-cwd' };"),

    ("A2-live-agent-kept",
     "a row holding a live agent is never an orphan",
     "    if (row.agentAvailable === true)\n"
     "        return { kind: 'kept', reason: 'live-agent' };",
     "    if (false)\n"
     "        return { kind: 'kept', reason: 'live-agent' };"),

    ("A3-outside-temp-kept",
     "a gone cwd outside the temporary roots is kept, because an unmounted drive looks the same",
     "    if (!withinRoots(cwd, roots))\n"
     "        return { kind: 'kept', reason: 'outside-temp' };",
     "    if (false)\n"
     "        return { kind: 'kept', reason: 'outside-temp' };"),

    ("A4-present-kept",
     "a present cwd is kept even under the temporary root",
     "    if (exists(cwd))\n        return { kind: 'kept', reason: 'present' };",
     "    if (false)\n        return { kind: 'kept', reason: 'present' };"),

    ("A5-root-boundary",
     "a root matches itself and its children, not a name that merely starts the same",
     "        if (path === root)\n            return true;",
     "        if (false)\n            return true;"),

    ("A6-report-keeps-row",
     "report mode counts the row and returns the list unchanged",
     "            if (settings.mode === 'report')\n                kept.push(row);",
     "            if (false)\n                kept.push(row);"),

    ("A7-untouched-identity",
     "a list with nothing to hide is returned as the very object the core produced",
     "        if (kept.length === items.length && settings.mode !== 'report')\n"
     "            return value;",
     "        if (false)\n            return value;"),

    ("A8-mode-off",
     "mode off mounts nothing at all",
     "    if (settings.mode === 'off')\n        return;",
     "    if (false)\n        return;"),

    ("A9-observer",
     "a hidden row is reported once per read",
     "            observer.onHidden?.(row, verdict.cwd);",
     "            void verdict.cwd;"),

    ("A10-log-bounded",
     "maxLogged bounds how many lines one mount writes",
     "            if (!settings.report || logged >= settings.maxLogged)",
     "            if (!settings.report)"),

    ("A11-reporting-off",
     "reporting off keeps the filter and drops the log line",
     "            if (!settings.report || logged >= settings.maxLogged)",
     "            if (logged >= settings.maxLogged)"),

    ("A12-disposer-identity",
     "a stale disposer cannot remove a wrapper installed after it",
     "        if (controller.list !== wrapper)\n            return;",
     "        if (false)\n            return;"),

    ("A13-outer-restored",
     "a nested mount restores the outer wrapper instead of the prototype",
     "        if (hadOwn && previous !== undefined) {",
     "        if (false) {"),

    ("A14-effect-registration",
     "apply registers its disposer through the context effect",
     "    ctx.effect(() => dispose);",
     "    void dispose;"),

    ("A15-instance-resolution",
     "apply shadows the controller instance even when the context hands back a view",
     "    const controller = view[Symbol.for('cordis.original')] ?? view;",
     "    const controller = view;"),

    ("A16-unknown-mode",
     "an unrecognized mode reads as hide, not as off",
     "    const mode = config.mode === 'report' || config.mode === 'off' ? config.mode : 'hide';",
     "    const mode = config.mode === 'report' || config.mode === 'off' ? config.mode : 'off';"),

    ("A17-root-validation",
     "a bad maxLogged or an empty root list fails at load rather than disabling",
     "    if (roots.length === 0) {\n"
     "        throw new Error('orphan-session-hide: `tempRoots` must name at least one root');\n"
     "    }",
     "    if (false) {\n"
     "        throw new Error('orphan-session-hide: `tempRoots` must name at least one root');\n"
     "    }"),

    ("A18-max-logged-validation",
     "a bad maxLogged or an empty root list fails at load rather than disabling",
     "        throw new Error(`orphan-session-hide: \\`maxLogged\\` must be a non-negative integer, "
     "got ${String(config.maxLogged)}`);",
     "        void 0;"),

    ("A19-inject-declared",
     "the plugin is a namespace plugin the loader mounts by name",
     "export const inject = ['sessionController'];",
     "export const inject = [];"),

    ("A20-log-wording",
     "the log line names the session and the directory that went away",
     "        + ` (its working directory ${cwd} no longer exists under a temporary root)`;",
     "        + ' (hidden)';"),
]


def build_tree(arm, old, new):
    """Copy the built plugin into a fresh scratch dir and apply one mutation."""
    root = os.path.join(SCRATCH, arm)
    if os.path.exists(root):
        shutil.rmtree(root)
    os.makedirs(root)
    shutil.copytree(os.path.join(SRC, "lib"), os.path.join(root, "lib"))
    shutil.copytree(os.path.join(SRC, "test"), os.path.join(root, "test"))
    shutil.copy2(os.path.join(SRC, "package.json"), os.path.join(root, "package.json"))
    if old is None:
        return root
    path = os.path.join(root, LIB)
    with open(path, encoding="utf-8") as handle:
        source = handle.read()
    occurrences = source.count(old)
    if occurrences != 1:
        raise SystemExit(f"{arm}: pattern occurs {occurrences} times, expected exactly 1")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(source.replace(old, new))
    return root


def run(root):
    """Run the suite in one scratch tree and read its verdict."""
    env = dict(os.environ)
    env["PATH"] = "/Users/argszero/.asdf/installs/nodejs/26.5.0/bin:" + env["PATH"]
    proc = subprocess.run(
        ["node", "--test", "test/rule.spec.mjs", "test/plugin.spec.mjs"],
        cwd=root, capture_output=True, text=True, env=env,
    )
    out = proc.stdout + proc.stderr
    counts = {}
    for key in ("tests", "pass", "fail"):
        match = re.search(rf"^\u2139 {key} (\d+)$", out, re.MULTILINE)
        counts[key] = int(match.group(1)) if match else -1
    failed = []
    seen = set()
    for line in out.splitlines():
        match = re.match(r"^\u2716 (.+?) \(\d", line)
        if match and match.group(1) not in seen:
            seen.add(match.group(1))
            failed.append(match.group(1))
    if not counts or counts.get("tests", -1) < 0:
        raise SystemExit(f"could not read a verdict from:\n{out[-4000:]}")
    return counts, failed, out


def main():
    os.makedirs(SCRATCH, exist_ok=True)
    report = []
    for arm, behaviour, old, new in ARMS:
        root = build_tree(arm, old, new)
        counts, failed, out = run(root)
        report.append({"arm": arm, "behaviour": behaviour, "counts": counts, "failed": failed})
        print(f"\n{'=' * 78}\n{arm}  —  {behaviour}")
        print(f"  tests={counts['tests']} pass={counts['pass']} fail={counts['fail']}")
        for name in failed:
            print(f"  RED: {name}")
        if counts["fail"] == 0:
            print("  ** 0 RED — this arm did not reach the behaviour it claims **")
        with open(os.path.join(SCRATCH, arm + ".log"), "w", encoding="utf-8") as handle:
            handle.write(out)
    control = report[0]
    print(f"\n{'=' * 78}\nSUMMARY")
    print(f"control A0: {control['counts']['pass']}/{control['counts']['tests']} pass, "
          f"{control['counts']['fail']} fail")
    zero = [row["arm"] for row in report[1:] if row["counts"]["fail"] == 0]
    total_red = sum(len(row["failed"]) for row in report[1:])
    for row in report[1:]:
        print(f"  {row['arm']:<28} red={len(row['failed']):<3} "
              f"fail={row['counts']['fail']:<3} {row['behaviour'][:70]}")
    print(f"arms with zero red: {zero or 'none'}")
    print(f"named failures across arms: {total_red}")
    with open(os.path.join(SCRATCH, "report.json"), "w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2)
    if control["counts"]["fail"] != 0:
        sys.exit("control arm is not green — the harness is wrong")
    if zero:
        sys.exit("an arm produced no failure for the behaviour it claims")


if __name__ == "__main__":
    main()
