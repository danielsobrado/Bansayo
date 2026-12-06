#!/usr/bin/env python3
"""Inspect Android solo recognition over ADB without an engine or network."""
import argparse
import json
import subprocess
import sys
from contextlib import nullcontext


def number(value):
    return "-" if value is None else f"{value:.2f}"


def describe_leg(leg):
    if not leg:
        return "-"
    gates = ",".join(key for key in ("support", "stance", "chamber", "extended", "retracted")
                     if leg.get(key)) or "none"
    return (f"{leg['before']}->{leg['after']} {leg['reason']} "
            f"angle={number(leg.get('knee_angle_deg'))} "
            f"drop={number(leg.get('knee_drop'))} lift={number(leg.get('ankle_lift'))} "
            f"support_drop={number(leg.get('support_drop'))} gates={gates}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", help="ADB device serial, if multiple devices are connected")
    parser.add_argument("--adb", default="adb", help="Path to Android platform-tools adb")
    parser.add_argument("--output", help="Save every received pose as JSONL (new file only)")
    args = parser.parse_args()
    command = [args.adb] + (["-s", args.serial] if args.serial else [])
    command += ["logcat", "-T", "1", "-v", "raw", "-s", "BansayoKick:D", "*:S"]
    malformed = 0
    try:
        destination = open(args.output, "x", encoding="utf-8") if args.output else nullcontext(None)
        with destination as output, subprocess.Popen(command, stdout=subprocess.PIPE,
                text=True, encoding="utf-8", errors="replace") as process:
            try:
                for line in process.stdout:
                    if not line.lstrip().startswith("{"):
                        continue
                    try:
                        frame = json.loads(line)
                        if frame.get("schema") != "bansayo.solo.pose.v1":
                            continue
                        trace = frame.get("trace") or {}
                        if output:
                            output.write(line.rstrip() + "\n")
                            output.flush()
                        print(f"{frame['timestamp_ms']} ms L={frame['left']} R={frame['right']} "
                              f"dt={trace.get('delta_ms')} reason={trace.get('reason')} "
                              f"gap={trace.get('gap_reset')} missing={trace.get('unreliable')} "
                              f"L[{describe_leg(trace.get('left'))}] R[{describe_leg(trace.get('right'))}]",
                              flush=True)
                    except (ValueError, KeyError, TypeError) as error:
                        malformed += 1
                        print(f"Malformed trace ({malformed}): {error}", file=sys.stderr)
                return process.wait()
            except KeyboardInterrupt:
                return 0
            finally:
                if process.poll() is None:
                    process.terminate()
    except OSError as error:
        print(f"USB trace unavailable: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
