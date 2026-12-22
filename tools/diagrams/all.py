# Redraws every diagram in docs/images (except the robot drawings: web/tools/doc-robot.mjs).
# Run: python tools/diagrams/all.py
import os, runpy
here = os.path.dirname(os.path.abspath(__file__))
for name in ("hw.py", "sw.py", "flow.py", "control.py"):
    runpy.run_path(os.path.join(here, name), run_name="__main__")
