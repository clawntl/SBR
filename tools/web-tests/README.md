# Web page tests

Test files for the **Automated tests** card on the web page (Log tab). Load one, press Start and follow the
instructions. At the end the page saves one results file (`sbr-<name>-<date>.json`): send it to Claude.

A test file holds data only, no code. The page refuses anything else.

```json
{ "type": "sbr-test", "format": 1, "name": "...", "about": "...", "steps": [ ... ] }
```

| Step | What it does |
|---|---|
| `{"say": "text", "button": "Continue"}` | Shows the text and waits for the button |
| `{"wait": 10, "text": "..."}` | Waits, with a countdown |
| `{"waitFor": "balancing", "timeout": 120}` | Waits for that telemetry state; fails after the timeout |
| `{"drive": [turn, move], "for": 2}` | Joystick, -1..1 each (turn right, move forward), for that long. Only while balancing; the test stops if it stops balancing |
| `{"set": {"vMax": 0.5}}` | Changes settings; all are put back at the end, even after Stop |
| `{"cmd": "timingReset"}` | One of `timingReset`, `pause`, `resume` |
| `{"record": 10, "name": "x", "trigger": "now"}` | Records every control cycle (up to 60 s; `trigger` `balance` waits for it to start balancing) and adds the CSV to the results. With `"background": true` it goes on to the next steps; fetch it later with `{"saveRecording": "x"}` |
| `{"checkSaveRefused": true}` | While balancing: asks the robot to save and checks it refuses (spec §8.2). Skipped if it isn't balancing |
| `{"mark": "label"}` | A label in the results |

Any step can have `"text"` (shown instead of the default) and `"else": "continue"` (go on if it fails; normally
the test stops).

The results file has: the test, firmware and page details, the settings and limits at the start, every message the
robot sent during the test (telemetry 10 times a second, with the timing counters in `tm`; notices; log; drivers),
this page's log, each step with its times and result, and the recordings as CSV text.
