# The web page

The robot serves its own page over Wi-Fi: open `http://192.168.4.1` on its network (how to connect:
[Getting started](getting-started.md#2-connect)). It's one file built into the firmware, so it works with no
internet. It's laid out for a phone held upright or on its side, a Retroid Pocket G2 handheld with its gamepad, and
a PC.

The bar at the top shows the connection, the tabs, what the robot is doing (paused, motors off, waiting, balancing,
tipped), the battery, and the **Pause / Resume** button. While paused, the driving controls are covered so nothing
moves by accident.

## Drive

![Drive on a PC](../images/page-drive-desktop.webp)

- **Drive pad**: one stick (move and turn), two sticks (move on one, turn on the other) or tank (one stick per
  wheel). Let go and it stops. The gear button opens **Drive settings**: layout, deadzone, response curve, top speed
  and turn rate.
- **Robot card**: the robot in its present pose (tilt, side lean, heading, wheels), what it's doing in words, and
  arrows for where it's going. 2D (side, back and top) or 3D.
- **Controller card**: the gamepad live, every button and stick as you press it.

| Phone upright | Phone on its side | Retroid Pocket G2 |
|---|---|---|
| ![Phone upright](../images/page-drive-phone.webp) | ![Phone on its side](../images/page-drive-landscape.webp) | ![Retroid with its gamepad](../images/page-drive-gamepad.webp) |

On a phone or the Retroid, the pin keeps the drive controls on every tab: on its side at the two ends, as on Drive; upright in a strip along the bottom, above the tabs, with the stick at the end you swap it to.

| 2D view | 3D view |
|---|---|
| ![Robot card, 2D](../images/page-robot-2d.webp) | ![Robot card, 3D](../images/page-robot-3d.webp) |

The robot's body in these views is a stand-in until the CAD is finished.

![Drive settings](../images/page-drive-settings.webp)

### From your thumb to the wheels

![How a stick movement becomes wheel currents](../images/drive-path.svg)

The page never sends currents. It sends a speed and a turn rate, again every 100 ms while held; the robot turns
them into smooth set points and the balance law decides the currents. If messages stop for 350 ms, it stops.

## Gamepads

Any gamepad the browser sees works: press a button once to wake it and the touch controls hide. By default the left
stick drives, **A, B, X or Y** pause and **Start** resumes, on every tab.

The **Controller** dialog (the gamepad button on Drive, or **Settings** on the controller card) sets everything
per controller:

![Controller buttons](../images/page-controller-buttons.webp)

- **Buttons**: give any button, trigger or stick axis to any action. Pause always keeps a button.
- **Profiles**: named sets of buttons, sticks and curves, per controller. **Default** can be reset (↶); the others
  can be deleted.
- **Curves**: each stick axis and trigger on its own, live, with its deadzone. Either a simple **expo**, or up to 8
  **points** to add, drag and delete.

![Response curve with points](../images/page-controller-curves.webp)

Notes:

- On a **Retroid**, set the triggers to report as **analog only** (its controller settings). The page copes with
  both, but "both" makes a trigger jump to full for a moment.
- In the Retroid's Retro mode the face buttons come by letter; the page swaps A/B and X/Y back to where they are.
- **Rumble** needs a browser with vibration: Firefox on Android has none.
- The phone's Wi-Fi **sign-in window** can't see gamepads: open the page in the browser.

## Tune

![Tune](../images/page-tune.webp)

- **Live numbers**: tilt, set point, wheel speed, loop rate, both drivers' state and currents.
- **Chart**: balance, IMU or battery over the last seconds; pause it to look closer.
- **Settings**: Balance, Heading, Driving and Limits, each with a drawing of what it does. Changes act at once; an
  unsaved change shows as a dot on its group and a bar beside the setting, and the bar at the bottom has **Revert**,
  **Save as…** and **Save**. Saving is refused while balancing.
- **Speed curve** (Driving): to change speed the robot has to lean first. With the curve on, its target speed waits
  for that and then follows the curve, so it doesn't go over the speed you ask for. **Edit curve** opens it: the time
  it takes (0.05–0.60 s), and an Expo or points to drag. Longer is smoother but stops further on; the dialog says how
  far. **Braking** is how fast it slows down: higher stops shorter, with a short surge forwards first. How both work:
  [the reference generator](how-it-works.md#the-reference-generator).
- **Tune profiles**: named sets of every setting, kept on the robot, picked above the groups. It comes with
  **Normal** and **Safe** (Normal's balance settings, gentler driving: 0.4 m/s, 0.6 m/s², braking 1 m/s², 45 °/s). Switch any time,
  even while it balances: the gains blend in over 0.5 s. Normal and Safe are *default profiles*: they can't be saved
  over, renamed or deleted (**Save as…** makes your own), except in developer mode, which can also make any profile
  a default. Up to 8 profiles.
- **Lock** (the padlock): greys the settings out so nothing changes by accident; profiles can still be switched.
  Kept on this phone or computer.
- **Tune settings** (**⋯**; below): the profile list (tap a name to use it; rename, copy, delete), the lock, export (every
  profile) and import (one profile's values, shown first), slider limits (developer mode), revert and factory
  defaults.
- **Record**: every control cycle (960 a second) for up to 60 s, now or from the moment it starts balancing, as a
  CSV file.
- **IMU**: gyro readings and **Zero…**: a dialog that checks it is paused, resting on its ring and still, counts the
  3 s, then shows the gyro offsets before and after, or why it failed (it moved, offset too large) with **Try again**.

![Tune settings: profiles, lock, files and resets](../images/page-tune-settings.webp)

Which gain fixes which wobble is on the Info tab, and in [Getting started](getting-started.md#when-somethings-wrong).

![The speed curve](../images/page-speed-curve.webp)

## Drivers

![Drivers](../images/page-drivers.webp)

Both MiniFOC drivers: supply, current, speed, firmware. **Settings** (power and battery type, anti-cogging; motor
and current loop in developer mode) are written to both boards. **Set-up** runs the drivers' own routines: identify
the motor, align the sensor, anti-cogging table, a motor test and the wiring check. All of these only while paused.

## Updates

![Updates](../images/page-updates.webp)

- **Robot firmware**: choose `firmware.bin`. Motors off; settings are kept; if the new firmware doesn't run for
  10 s, the robot goes back to the old one.
- **Motor driver firmware**: choose the driver image; it goes over CAN to one driver or both.

## Log

![Log](../images/page-log.webp)

The robot's messages, and **Automated tests** (developer mode): load a test file from
[tools/web-tests](../../tools/web-tests/README.md), press Start and follow the instructions; the page saves a results file
with everything the robot sent. A test is a list of runs. **Redo** does a finished run again, **Start this run again** the one
that is on; the new recording takes the old one's place. On its side, the test fills the screen. The Stage 5 checks: [stage5-checks.md](stage5-checks.md); Stages 7 and 8: [stage7-8-checks.md](stage7-8-checks.md); turning, surfaces and heading:
[driving-tests.md](driving-tests.md).

The robot's warnings come up as messages on every page, and stay in the log: "Battery low: charge it soon",
"Battery empty: it stops, then lets go in 5 s. Catch it", "Wheels ran away: motors off". The battery chip at the top
turns red from low on.

## Info

![Info](../images/page-info.webp)

The robot's Wi-Fi name, password and address, the status lights of the controller and drivers, and **How to**:
start, stop, drive, use a gamepad, fix wobbles and creep, zero the IMU, battery type, Wi-Fi and updates, each with a
drawing.

## Settings

![Settings](../images/page-settings.webp)

**Wi-Fi** (join a network, rename its own network, keep it on while joined), **Owner** (the owner password, and
the devices remembered as the owner, each with Forget), **Theme**, and **Advanced** (developer mode).

## Several people

![People: one device tuning, one asking to drive](../images/page-people.webp)

With one phone or PC on the robot, nothing here shows. With more, each device has a role, shown on a chip in the
top bar (with how many are on it); the chip opens **People**.

| Role | Can | How it gets it |
|---|---|---|
| **Owner** | Change everything | Needs the owner password; one at a time |
| **Driving** | Drive and pause | The owner, or a device the owner lets drive; one at a time |
| **Tuning** | Change the tune settings and pause; not save | A device the owner lets tune; one at a time |
| **Watching** | See everything; not change it, not pause | Everyone else |

- **Asking**: a watching device taps **Ask to drive** (Drive tab, or People) or **Ask to tune** (Tune). The owner
  gets a banner with **No** and **Allow**, on every tab. In People the owner can also switch **Drive** and **Tune**
  on and off for any device, and take driving back.
- **Watching** devices see every tab. Cards they can't change say **View only** and grey their controls out; lists
  still open their dialogs, read-only. On Drive they see who is driving in place of the controls.
- **The owner password**: the first device after a fresh install is the owner and sets it straight away (at least 6
  characters). A device becomes the owner with it, or by itself if it was remembered (**Remember this device**).
  Only when nobody is the owner, or the owner has been gone 30 s: then a banner offers **Take control**.
- **Forgot the password?** Take the batteries out, connect USB, and type `owner reset` in the console: the next
  device to connect is the owner and sets a new one.
- **At most 8 devices**; a ninth sees "SBR is full" and gets in when one leaves.
- Devices are named from the browser (Windows PC, Android phone, Retroid…); the pen in People renames this one.
