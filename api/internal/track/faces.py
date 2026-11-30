"""Find faces in a few frames of a video (for facecam auto-detection).

Prints one JSON line: {"w": frame_w, "h": frame_h, "faces": [[x, y, w, h], ...]}
with the largest face of each sampled frame, in pixels.
"""

import argparse
import json
import sys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--start", type=float, default=0.0)  # seconds
    ap.add_argument("--end", type=float, default=0.0)  # 0 = whole video
    ap.add_argument("--samples", type=int, default=8)
    a = ap.parse_args()
    try:
        import cv2
    except ImportError:
        print(json.dumps({"error": "opencv not installed"}))
        return 3
    cap = cv2.VideoCapture(a.video)
    if not cap.isOpened():
        print(json.dumps({"error": "cannot open video"}))
        return 2
    end = a.end
    if end <= 0:
        frames = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
        fps = cap.get(cv2.CAP_PROP_FPS) or 30
        end = frames / fps if frames else a.start + 60
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    faces, fw, fh = [], 0, 0
    n = max(1, a.samples)
    for i in range(n):
        t = a.start + (end - a.start) * (i + 0.5) / n
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
        ok, img = cap.read()
        if not ok:
            continue
        fh, fw = img.shape[:2]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        found = cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=6, minSize=(max(24, fw // 40), max(24, fw // 40)))
        if len(found):
            x, y, w, h = max(found, key=lambda r: r[2] * r[3])
            faces.append([int(x), int(y), int(w), int(h)])
    cap.release()
    print(json.dumps({"w": fw, "h": fh, "faces": faces}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
