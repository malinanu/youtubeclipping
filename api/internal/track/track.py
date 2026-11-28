"""ClipForge subject tracker.

Tracks one box through [start, end] of a video, starting at --at, forwards and
backwards, and prints JSON lines: {"progress": f} ... {"points": [...]}.
Each point is {"t": ms, "u": horizontal centre 0..1, "ok": bool}.
"""

import argparse
import json
import sys


def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def make_tracker(cv2):
    for name in ("TrackerCSRT_create", "TrackerKCF_create", "TrackerMIL_create"):
        f = getattr(cv2, name, None)
        if f is None and hasattr(cv2, "legacy"):
            f = getattr(cv2.legacy, name, None)
        if f is not None:
            return f()
    raise RuntimeError("no OpenCV tracker available")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--start", type=float, required=True)  # seconds
    ap.add_argument("--end", type=float, required=True)
    ap.add_argument("--at", type=float, required=True)
    ap.add_argument("--box", required=True)  # x,y,w,h normalised
    ap.add_argument("--fps", type=float, default=10.0)
    ap.add_argument("--maxw", type=int, default=480)
    a = ap.parse_args()

    try:
        import cv2
    except ImportError:
        emit({"error": "opencv not installed"})
        return 3

    cap = cv2.VideoCapture(a.video)
    if not cap.isOpened():
        emit({"error": "cannot open video"})
        return 2
    cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, a.start) * 1000.0)

    step = 1.0 / a.fps
    next_t = a.start
    frames = []  # (t, image)
    span = max(0.001, a.end - a.start)
    while True:
        ok, img = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
        if t > a.end + step:
            break
        if t + 1e-6 < next_t:
            continue
        h, w = img.shape[:2]
        if w > a.maxw:
            img = cv2.resize(img, (a.maxw, int(h * a.maxw / w)), interpolation=cv2.INTER_AREA)
        frames.append((t, img))
        next_t = t + step
        if len(frames) % 20 == 0:
            emit({"progress": round(0.4 * min(1.0, (t - a.start) / span), 3)})
    cap.release()
    if len(frames) < 2:
        emit({"error": "no frames decoded in the clip range"})
        return 2

    h, w = frames[0][1].shape[:2]
    bx, by, bw, bh = (float(v) for v in a.box.split(","))
    box = (int(bx * w), int(by * h), max(4, int(bw * w)), max(4, int(bh * h)))
    i0 = min(range(len(frames)), key=lambda i: abs(frames[i][0] - a.at))

    res = {}

    def run(indices, done_base):
        tr = make_tracker(cv2)
        tr.init(frames[i0][1], box)
        res[i0] = (box[0] + box[2] / 2.0, True)
        last = box
        for k, i in enumerate(indices):
            ok, b = tr.update(frames[i][1])
            if ok and b[2] > 0 and b[3] > 0:
                last = b
                res[i] = (b[0] + b[2] / 2.0, True)
            else:
                res[i] = (last[0] + last[2] / 2.0, False)
            if k % 20 == 0:
                emit({"progress": round(done_base + 0.3 * k / max(1, len(indices)), 3)})

    run(list(range(i0 + 1, len(frames))), 0.4)
    run(list(range(i0 - 1, -1, -1)), 0.7)

    pts = []
    for i, (t, _) in enumerate(frames):
        cx, ok = res.get(i, (box[0] + box[2] / 2.0, False))
        pts.append({"t": int(round(t * 1000)), "u": round(min(1.0, max(0.0, cx / w)), 4), "ok": bool(ok)})
    emit({"progress": 1.0})
    emit({"points": pts})
    return 0


if __name__ == "__main__":
    sys.exit(main())
