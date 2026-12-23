# Getting started

From switching it on to driving it around. The page's **Info** tab has the same steps with drawings, on the robot.

> **Safety.** The wheels can spin fast and the robot falls when the motors stop. Try new firmware or settings on a
> stand with the wheels off the ground first, keep a finger near **Pause**, and don't leave it running unattended.

## 1. Switch it on

Power the drivers and the controller (battery, or a current-limited bench supply at 11–12 V). After about 3 s the
light on the controller cycles slowly through the colours: the motors haven't started yet.

## 2. Connect

![How the robot's Wi-Fi works](../images/wifi.svg)

1. On a phone or PC, join the Wi-Fi network **`SBR-XXXX`** (the last four characters differ per robot). Password
   **`robotrobot`**.
2. The phone offers to **sign in to the network**: tap it and it hands you over to the browser. Or open
   **`http://192.168.4.1`** yourself.
3. The page loads from the robot; nothing needs the internet.
4. The first time (and after `owner reset`), the first phone or PC on it is the **owner** and sets an owner password.
   Other devices watch until the owner lets them drive or tune, or sign in with the password once the owner has left
   ([Several people](web-page.md#several-people)).

The robot can also join your home network (**Settings**, Wi-Fi). It then keeps its own network on too, and on your
network it's at `http://sbr-xxxx.local/`. Wi-Fi is 2.4 GHz only.

**Lost it?** Pause it and hold **BOOT** on the controller board for 5 s: the light flashes blue, it forgets the
joined network and its own network goes back to its first name and password. Its own network also comes back by
itself after 30 s without the joined one.

## 3. Balance

![The page on a phone](../images/page-drive-phone.webp)

1. Switch it on. The motors start by themselves after about 6 s: both drivers say **RUN** (Tune tab). If the top-right
   button still says **Start motors**, press it.
2. Press **Resume** (top right). The light turns yellow: it's waiting.
3. Hold it **upright and still**. Within 5° of its balance angle, and still for 0.3 s, it takes over: the light
   turns white.

## 4. Drive

Push the stick up to go forward, down to go back, sideways to turn. **Let go and it stops** where it is and holds
its place and heading. It also stops by itself if the page loses its connection.

With a gamepad: press any button once to wake it. The left stick drives; **A, B, X or Y** pauses, **Start**
resumes. It drives from every tab. See [the web page guide](web-page.md#gamepads).

## 5. Stop

Press **Pause** (top right), a face button on the gamepad, or **BOOT** on the controller. Hold the robot first:
it falls over when the motors stop.

**After a fall:** the motors stop by themselves past 25° forwards or back, or 30° sideways. Press **Resume**, stand
it up and hold it still.

![The robot upright, on its flat, and on its rings](../images/robot-poses.svg)

## Status lights

**Controller** (the light on the ESP32 board):

| Light | Means |
|---|---|
| 🌈 Slow colour cycle | Motors not started |
| 🟢 Green | Paused: motors on at 0 A |
| 🟡 Yellow | Waiting to be held upright |
| ⚪ White | Balancing |
| 🔴 Dark red | Fell over, safety stop, or a driver fault |
| 🔴 Bright red, flashing | IMU data fault: check its connection |
| 🔴 Bright red, steady | The IMU hasn't answered since power-on |
| 🟣 Magenta | Motor test from the USB console |
| 🔵 Blue | BOOT held over 1 s (keep holding for 5 s to reset Wi-Fi) |
| 🔵 Blue, flashing 3 s | Wi-Fi back to its own network |

**Drivers** (one light on each MiniFOC; the first that applies wins):

| Light | Means |
|---|---|
| 🔴 Red | Driver chip fault (DRV8316) |
| 🔴 Red, fast blink | Battery empty |
| 🟠 Orange, blink | Battery low: the motors won't start |
| 🟣 Magenta, blink | Battery above full: check the battery type and cell count |
| 🟣 Magenta, fast breathing | Anti-cogging calibration running |
| 🟢 Green | Running, currents arriving |
| 🟠 Orange | Running, no currents arriving (0 A) |
| 🟢 Green, breathing | Motors not started yet |
| 🔴 Red, double blink | Motors failed to start (Start motors tries again) |
| 🔵 Blue, blink | No node ID set (Drivers tab) |

## When something's wrong

| It… | Do this |
|---|---|
| Wobbles or falls over | Change one gain at a time, in small steps (Tune, Balance). The Info tab shows which wobble needs which gain |
| Creeps forwards | Lower **Balance angle** (Tune). Creeps backwards: raise it |
| Turns by itself | Pause, let it rest leaning on its ring, then **Tune, IMU, Zero…** and don't touch it for 3 s |
| Won't start its motors | Driver lights orange: charge the battery. Magenta: set the battery type and cells (Drivers, Power). It tries three times by itself, then press **Start motors** |
| Stops by itself and lies down | "Battery empty": charge it; it won't start again until then. "Wheels ran away": it was lifted, or its wheels spun or slipped; stand it up and Resume |
| Loses its IMU (bright red light) | A known fault until the controller PCB. It comes back by itself (0.15.0): stand it up and Resume. If the light stays red, check that the ESP32-S31 sits firmly in its header, then the IMU's wires |

## Battery type

Set it once: **Drivers, Power**, choose the type and number of cells (on a bench supply: **DC supply**), then
**Set** and **Save & restart**. A wrong type shows the wrong charge and stops at the wrong voltage.

When it gets low (3S Li-ion: 10.2 V) every page says so. When it's empty (9.0 V) the robot stops driving, holds
still for 5 s and then lets go onto its rings: catch it if you can.
