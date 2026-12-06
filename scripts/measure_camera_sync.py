#!/usr/bin/env python3
"""Estimate relative USB camera arrival delay using a common slowly switched light.

Stop the engine. Fix exposure if supported and aim both cameras at the same
light source, occupying the selected image region. Start with the light off.
Switch it on and off several times with irregular 1–3 second intervals.
This measures OpenCV arrival timing, not hardware exposure synchronization.
"""
import argparse
import concurrent.futures
import json
import math
import statistics
import sys
import threading
import time
from pathlib import Path

import cv2
import numpy as np

from calibrate_cameras import camera_specs

MIN_EDGES = 5
MIN_CONTRAST = 25.0
MIN_EDGE_GAP_S = 0.5
MAX_INTERVAL_MISMATCH_S = 0.25


def edges(samples):
    if len(samples) < 10:
        raise ValueError("Not enough camera samples.")
    times = [t for t, _ in samples]
    values = [v for _, v in samples]
    if not all(math.isfinite(t) and math.isfinite(v) for t, v in samples):
        raise ValueError("Non-finite sample.")
    if any(b <= a for a, b in zip(times, times[1:])):
        raise ValueError("Camera timestamps must increase.")
    low, high = np.percentile(values, [10, 90])
    if high - low < MIN_CONTRAST:
        raise ValueError("Light contrast too low; reposition the light or lock exposure.")
    off, on = low + (high - low) * 0.35, low + (high - low) * 0.65
    if values[0] > off:
        raise ValueError("Start with the light off.")
    active = False
    result = []
    for (before, _), (after, value) in zip(samples, samples[1:]):
        if not active and value >= on:
            active = True
            instant = (before + after) / 2
            if result and instant - result[-1][0] < MIN_EDGE_GAP_S:
                raise ValueError("Light transitions too close; switch slowly.")
            result.append((instant, (after - before) / 2))
        elif active and value <= off:
            active = False
    if active or len(result) < MIN_EDGES:
        raise ValueError("Need at least five complete light pulses; end with light off.")
    return result


def compare(reference, target):
    if len(reference) != len(target):
        raise ValueError("Cameras detected different pulse counts; repeat the test.")
    intervals = lambda events: [b[0] - a[0] for a, b in zip(events, events[1:])]
    if any(abs(a - b) > MAX_INTERVAL_MISMATCH_S for a, b in zip(intervals(reference), intervals(target))):
        raise ValueError("Pulse timing patterns disagree; repeat with irregular intervals.")
    delays = [(b[0] - a[0]) * 1000 for a, b in zip(reference, target)]
    median = statistics.median(delays)
    return {
        "relative_arrival_delay_ms": round(median, 3),
        "median_absolute_deviation_ms": round(statistics.median(abs(d - median) for d in delays), 3),
        "max_sample_bracket_half_width_ms": round(max((a[1] + b[1]) * 1000 for a, b in zip(reference, target)), 3),
        "pulses": len(delays),
    }


def analyse(samples, reference):
    if reference not in samples or len(samples) < 2:
        raise ValueError("Choose a reference and at least two cameras.")
    events = {name: edges(rows) for name, rows in samples.items()}
    comparisons = {name: compare(events[reference], event) for name, event in events.items() if name != reference}
    offsets = {reference: 0.0, **{name: row["relative_arrival_delay_ms"] for name, row in comparisons.items()}}
    minimum = min(offsets.values())
    return {
        "measurement": "opencv_relative_arrival_delay",
        "reference": reference,
        "comparisons": comparisons,
        "relative_latency_candidates_ms": {name: round(value - minimum, 3) for name, value in offsets.items()},
        "warning": "Candidates are relative, not absolute latency. Validate against the actual engine capture path before applying. No configuration has been changed.",
    }


def capture(spec, args, barrier, stop, start):
    name, index = spec
    cap = cv2.VideoCapture(index, cv2.CAP_MSMF if sys.platform == "win32" else cv2.CAP_ANY)
    try:
        if not cap.isOpened():
            raise ValueError(f"{name}: camera unavailable")
        cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, args.width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, args.height)
        cap.set(cv2.CAP_PROP_FPS, args.fps)
        for _ in range(10):
            ok, _ = cap.read()
            if not ok:
                raise ValueError(f"{name}: warmup capture failed")
        barrier.wait(timeout=20)
        rows = []
        while not stop.is_set() and time.monotonic() - start[0] < args.seconds:
            ok, frame = cap.read()
            timestamp = time.monotonic() - start[0]
            if not ok or frame is None:
                raise ValueError(f"{name}: capture failed")
            if frame.shape[:2] != (args.height, args.width):
                raise ValueError(f"{name}: camera resolution differs from requested mode")
            # Central region: the common light should occupy most of this area.
            h, w = frame.shape[:2]
            roi = frame[h * 2 // 5:h * 3 // 5, w * 2 // 5:w * 3 // 5]
            rows.append((timestamp, float(cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY).mean())))
        if stop.is_set():
            raise ValueError(f"{name}: capture aborted")
        return name, rows
    except BaseException:
        stop.set()
        barrier.abort()
        raise
    finally:
        cap.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--camera", action="append", required=True, help="DEVICE_ID=index")
    parser.add_argument("--reference", required=True)
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--seconds", type=int, default=30)
    parser.add_argument("--out", required=True, help="JSON report path")
    args = parser.parse_args()
    try:
        specs = camera_specs(args.camera)
        if len(specs) < 2 or args.reference not in dict(specs):
            raise ValueError("Choose at least two cameras and a configured reference.")
        if not (10 <= args.seconds <= 120 and 1 <= args.fps <= 240 and min(args.width, args.height) >= 100):
            raise ValueError("Invalid capture duration, resolution or frame rate.")
        out = Path(args.out)
        if out.exists():
            raise ValueError("Choose a new report filename.")
        start = [0.0]
        def begin():
            start[0] = time.monotonic()
            print("Recording now. Switch the common light on/off slowly at irregular intervals; finish OFF.", flush=True)
        stop = threading.Event()
        barrier = threading.Barrier(len(specs), action=begin)
        print("Keep the light OFF while the cameras initialise.", flush=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(specs)) as pool:
            futures = [pool.submit(capture, spec, args, barrier, stop, start) for spec in specs]
            samples = dict(f.result() for f in futures)
        report = analyse(samples, args.reference)
        report["requested_mode"] = {"resolution_px": [args.width, args.height], "fps": args.fps}
        report["samples"] = {name: len(rows) for name, rows in samples.items()}
        out.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(json.dumps(report, indent=2))
    except (ValueError, OSError, cv2.error, threading.BrokenBarrierError) as error:
        parser.exit(1, f"Timing check failed: {error}\n")


if __name__ == "__main__":
    main()
