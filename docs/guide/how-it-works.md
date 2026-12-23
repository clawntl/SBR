# How it works

The firmware in pictures. Each section links to the part of the [spec](../implementation-plan.md) with the full
detail, and to the code.

## Two cores, one job each

![Tasks on the two cores](../images/cores.svg)

- **Core 1** runs only the **control task**, woken by the IMU 960 times a second. Nothing else may delay it.
- **Core 0** runs everything else: the supervisor (50 Hz: driver links, starting motors, the light), the USB console,
  telemetry, the web server and Wi-Fi, and the gamepad drawings.
- They talk without locks that could block the control task: a queue of requests in, a snapshot (seqlock) of the
  latest state out, and a ring buffer of every cycle for recording.

| Task | Core | Priority | Runs | Does |
|---|---|---|---|---|
| control | 1 | highest − 1 | On the IMU interrupt, 960 Hz | IMU → filter → CAN in → balance law → gate → CAN out → telemetry sample → snapshot |
| supervisor | 0 | 5 | 50 Hz | Driver links, start requests, re-sending the 1 ms velocity interval, bus-off recovery, the light |
| web | 0 | 3 (HTTP server 4) | 10 Hz | Page, WebSocket, Wi-Fi |
| console | 0 | 3 | On USB input | Text commands, queued to control |
| telemetry | 0 | 2 | Drains the ring buffer | Binary stream over USB, the `stream e` text stream for Stage 3's test |

**Rules the control task keeps:** no locks, no memory allocation, no printing, no flash writes. Settings are saved
only while paused, because writing flash stalls both cores.

Code: `firmware/src/main.cpp` (tasks), `control/ControlTask.cpp`, `app/Supervisor.cpp`, `app/WebInterface.cpp`.
Spec: [§8](../implementation-plan.md#8-firmware-architecture).

## One control cycle

![What happens in each 1/960 s control cycle](../images/control-cycle.svg)

1. **IMU interrupt** (INT1): a new sample is in the IMU's FIFO.
2. **Read** the FIFO over SPI.
3. **Estimate** the tilt, turn rate and side lean (the gravity filter, below).
4. **Read CAN**: wheel speeds and status from both drivers.
5. **Balance law**: the two wheel currents.
6. **Safety gate**, then **send** both currents in one CAN frame (`0x010`).

**Timing budget:** one cycle is $1/960$ s = 1041.7 µs. From interrupt to CAN frame typically takes 262–291 µs
(target under 300 µs), leaving about 750 µs free. The longest seen so far is 2.8–4.1 ms, which Stage 5 has to explain
([roadmap](../ROADMAP.md) C-1). The firmware measures the cycle time and this latency itself (console `drv`; also in
the automated tests' results), and `timing` restarts the maxima.

## Knowing which way is up: the gravity filter

The IMU gives turn rates (gyro) and acceleration (accelerometer). The gyro is smooth but drifts; the accelerometer
knows where down is but is shaken by every movement. The filter keeps one **up vector** $\mathbf{u}$ and:

- turns it with the gyro each sample;
- removes the acceleration the robot's own motion causes at the IMU (it sits 56.5 mm above the axle, so it swings
  when the robot tilts, and the wheels accelerate it);
- nudges the up vector towards what's left of the accelerometer's down, trusting it less while it's being shaken;
- learns the gyro's offset slowly.

There are no angles inside, so it works the same upside down (needed for ring mode). Tilt, side lean and turn rate
come out of the up vector.

![The gravity filter as a block diagram](../images/filter.svg)

### The equations

A Mahony-style complementary filter on the unit up vector $\mathbf{u}$ (body frame) with a gyro bias $\mathbf{b}$, run
on every IMU sample: gyro $\boldsymbol{\omega}_m$ (rad/s), accelerometer $\mathbf{f}_m$ (m/s²), $\Delta t = 1/960$ s.

**1. Remove the gyro offset**

$$\boldsymbol{\omega} = \boldsymbol{\omega}_m - \mathbf{b}$$

**2. Predict what the robot's own motion does to the accelerometer.** The IMU is at $\mathbf{r}$ from a reference
point that moves with acceleration $\mathbf{a}_{ref}$; $\boldsymbol{\alpha}$ is the angular acceleration (the gyro
differentiated, low-passed at 40 Hz):

$$\mathbf{f}_{pred} = \mathbf{a}_{ref} + \boldsymbol{\alpha} \times \mathbf{r} + \boldsymbol{\omega} \times (\boldsymbol{\omega} \times \mathbf{r})$$

On the wheels the reference point is the axle and $\mathbf{r} = \mathbf{r}_{imu} = (0, 0, 56.5\ \text{mm})$. With
$\hat{\mathbf{h}} = \text{normalize}(\hat{\mathbf{y}} \times \mathbf{u})$ the horizontal direction across the axle,
and the ground speed from the wheels $v = r_w(\dot\varphi_{rel} + \dot\theta)$:

$$\mathbf{a}_{ref} = \dot v\,\hat{\mathbf{h}} + v\,\dot\psi\,(\mathbf{u} \times \hat{\mathbf{h}})$$

On the rings (Stage 9) the reference point is the ring centre, $\mathbf{r} = \mathbf{r}_{imu} - (0, 0, d_c)$, and the
centre rides at height $h(\theta)$ above the floor (the ring outline's support function), so

$$\mathbf{a}_{ref} = (h\ddot\theta + h'\dot\theta^2)\,\hat{\mathbf{h}} + (h'\ddot\theta + h''\dot\theta^2)\,\mathbf{u}$$

**3. Measured up direction, and how far to trust it.** The accelerometer measures acceleration minus gravity, and
gravity points down, so at rest it reads 1 g upwards: what's left after removing the motion points up. Trust falls to 0 when its size is 0.2 g away from 1 g:

$$\hat{\mathbf{u}} = \frac{\mathbf{f}_m - \mathbf{f}_{pred}}{\lVert \mathbf{f}_m - \mathbf{f}_{pred} \rVert}
\qquad
w = \text{clamp}\left(1 - \frac{\left|\,\lVert \mathbf{f}_m - \mathbf{f}_{pred} \rVert - g\,\right|}{0.2\,g},\ 0,\ 1\right)$$

**4. Error, correction and bias.** The cross product is the rotation that would bring $\mathbf{u}$ onto
$\hat{\mathbf{u}}$:

$$\mathbf{e} = w\,(\hat{\mathbf{u}} \times \mathbf{u})
\qquad
\boldsymbol{\omega}_c = \boldsymbol{\omega} + k_p\,\mathbf{e}
\qquad
\mathbf{b} \leftarrow \mathbf{b} - k_i\,\mathbf{e}\,\Delta t \quad (|b_j| \le 0.1\ \text{rad/s})$$

with $k_p = 1.0$ rad/s and $k_i = 0.1$ rad/s² (the offset settles in about 9 s).

**5. Turn the up vector**

$$\mathbf{u} \leftarrow \text{normalize}\big(\mathbf{u} - \Delta t\,(\boldsymbol{\omega}_c \times \mathbf{u})\big)$$

**Outputs**, every cycle:

| Output | Equation |
|---|---|
| Tilt | $\theta = \text{atan2}(-u_x,\ u_z)$, range $(-\pi, \pi]$ |
| Tilt rate | $\dot\theta = \omega_y$ |
| Side lean | $\lambda = \arcsin(u_y)$ |
| Turn rate | $\dot\psi = \boldsymbol{\omega} \cdot \mathbf{u}$ (about the world's vertical, right at any tilt) |
| Heading | $\psi = \int \dot\psi\, dt$, set to 0 when balancing starts |
| Wheel angle and speed | $\varphi = \bar\varphi_{shaft} + \theta$, $\dot\varphi = \bar{\dot\varphi}_{shaft} + \dot\theta$ (mean of both wheels, relative to the world; while balancing, the speed over the floor, below) |
| Pose valid | $\lvert u_y \rvert \le \sin 60°$ (otherwise it's lying on its side) |

### Speed over the floor

*(0.17.0)* The balance drives the wheels harder when they turn faster than asked. That is right while they grip, but a wheel
that a bump has lifted only spins faster: up to 99 rad/s in a recorded turn at 0.9 m/s, where rolling is 31. In a shaggy
rug's pile both wheels creep before they push, and the balance shook at 16–18 Hz. So the wheels give only the slow part of
the speed and the accelerometer the fast part, meeting at 2 Hz. It follows the speed of the IMU, $h$ = 56.5 mm above the axle:

$$v_i = v + h\,\dot\theta\cos\theta \qquad \dot v_i = a - \beta + k_1 e \qquad \dot\beta = -\tfrac{1}{4} k_1^2\, e \qquad k_1 = 2\pi \cdot 2\ \text{Hz}$$

with $a$ the forward acceleration without gravity, $\beta$ its offset, learnt as it goes, and $e$ the wheels' speed less $v_i$,
limited to ±0.3 m/s so that slipping wheels can't pull it far.

**When only one wheel slips** it is left out. The gyro's turn rate says how far apart the wheels should be, which makes each
one an estimate of the robot's speed on its own:

$$\dot\varphi_L = \omega_L + \frac{b}{2 r_w}\dot\psi \qquad \dot\varphi_R = \omega_R - \frac{b}{2 r_w}\dot\psi \qquad \frac{b}{2 r_w} = \frac{90}{2 \cdot 29} = 1.55$$

| The two are apart by | What counts |
|---|---|
| Up to 6 rad/s (with grip: under 4, up to 7 in the fastest turns) | The mean of both |
| 6 to 12 rad/s | Gradually the one nearer the speed so far |
| Over 12 rad/s | Only that one |

| Simulated | On the wheels' speed | Now |
|---|---|---|
| Bump under the inner wheel, 150 ms, 0.9 m/s | 19 of 22 fall | None |
| Bump under both wheels, 80 ms | 20 of 22 fall | None |
| Shaking on the rug, 0.5 m/s | 75–77 °/s (recorded: about 60) | 7–10 °/s |

Code: `est/GroundSpeed.h`; `Config.h` `kSlipRadS`, `kSpeedCrossoverHz`, `kWheelPull`.

### Heading and accelerometer calibration

Heading has no gravity reference, so its gyro offset can't be learnt from the accelerometer: **Zero IMU** on the
Tune tab measures it at rest and saves it.

**Accelerometer calibration** (0.13.0 on). Before the filter, each accelerometer axis gets an offset and a scale,
fitted so that every still pose reads 1 g:

$$a_{cal,i} = (a_{raw,i} - b_i)\,s_i \qquad \min_{\mathbf{b},\mathbf{s}} \sum_k \big(\lVert D(\mathbf{a}_k - \mathbf{b}) \rVert - 1\big)^2,\quad D = \text{diag}(\mathbf{s})$$

The poses are the angle jig's faces (every 45° about the axle: the two axes in the pitch plane) and, if you can, the
robot on each ring's side (the third axis). Measured 2026-12-22: offsets +2.3 and +6.5 mg,
scales 0.9983 and 1.0008. All jig faces then read within 0.26° (limit 0.5°; before, up to 1.4°). Run it over USB, batteries out:
`tools/stage3_test.py --tests accelcal,angle` (the calibration, then the jig check). Spec
[§5.4](../implementation-plan.md#54-accelerometer-calibration).

Step by step with drawings: **[gravity-filter.html](../gravity-filter.html)** (open in a browser). Code:
`firmware/src/est/GravityFilter.cpp`. Spec: [§6](../implementation-plan.md#6-estimator).

## Balance law

![The balance law: set points, gains, currents](../images/controller.svg)

The controller works with two currents: the **sum** (both wheels together: balance and speed) and the
**difference** (turning).

- **Sum** = Tilt gain × (tilt − set point) + Tilt rate gain × tilt rate + Wheel speed gain × (speed − target speed)
  + Position gain × (position − target position) + feed-forward for acceleration and friction.
- **Difference** = Heading gain × heading error + Turn rate gain × turn-rate error.
- Left = sum − difference, right = sum + difference, each clamped to the current limit (0.8 A to start, never over
  2 A).

It is a **linear quadratic regulator (LQR)**: state feedback whose gains come from a model of the robot, chosen to
keep a weighted sum of errors and current as small as possible. The gains are on the **Tune** tab, each with a
drawing of what it does, and can be trimmed there.

![The balance loop as a block diagram](../images/lqr-loop.svg)

Code: `firmware/src/control/Balance.h`, `BalanceParams.h`; design: `tools/model/design.py`. Spec:
[§7.2–7.5](../implementation-plan.md#7-controller).

### The model

![The wheel-mode model](../images/model.svg)

Upright on its wheels the robot is an inverted pendulum on a cart. Take the wheel angle $\varphi$ (relative to the
world) and the tilt $\theta$ as coordinates, with the motor torque $K_t\,i$ on each wheel and the same back on the
body. Lagrange's equations, linearised about upright ($\sin\theta \approx \theta$, $\cos\theta \approx 1$, no
$\dot\theta^2$ terms):

$$
\underbrace{\begin{bmatrix} (m_b + 2m_w)\,r^2 + 2I_w & m_b L r \\ m_b L r & m_b (L^2 + k^2) \end{bmatrix}}_{M}
\begin{bmatrix} \ddot\varphi \\ \ddot\theta \end{bmatrix}
=
\begin{bmatrix} 0 \\ m_b g L\,\theta \end{bmatrix}
+
\begin{bmatrix} 2K_t \\ -2K_t \end{bmatrix} i
$$

With the state $\mathbf{x} = [\varphi,\ \theta,\ \dot\varphi,\ \dot\theta]^T$ and the input $u = i$ (the current in
each wheel), that is $\dot{\mathbf{x}} = A\mathbf{x} + Bu$:

$$
A = \begin{bmatrix} 0 & 0 & 1 & 0 \\ 0 & 0 & 0 & 1 \\ 0 & a_{\varphi} & 0 & 0 \\ 0 & a_{\theta} & 0 & 0 \end{bmatrix},
\quad
\begin{bmatrix} a_{\varphi} \\ a_{\theta} \end{bmatrix} = M^{-1} \begin{bmatrix} 0 \\ m_b g L \end{bmatrix},
\qquad
B = \begin{bmatrix} 0 \\ 0 \\ b_{\varphi} \\ b_{\theta} \end{bmatrix},
\quad
\begin{bmatrix} b_{\varphi} \\ b_{\theta} \end{bmatrix} = M^{-1} \begin{bmatrix} 2K_t \\ -2K_t \end{bmatrix}
$$

With this robot's values (`tools/model/robot.json`):

$$
A = \begin{bmatrix} 0 & 0 & 1 & 0 \\ 0 & 0 & 0 & 1 \\ 0 & -317.7 & 0 & 0 \\ 0 & 209.1 & 0 & 0 \end{bmatrix},
\qquad
B = \begin{bmatrix} 0 \\ 0 \\ 660.0 \\ -264.5 \end{bmatrix}
$$

The open-loop poles are $0, 0, \pm 14.5$ rad/s: left alone it falls with a time constant of 69 ms.

The wheel inertia comes from the spin test: $I_w = K_t / 3470$, where 3470 rad/s² per amp is the measured wheel
acceleration with the wheels free.

### The gains (LQR)

The model is discretised at the control rate, $T_s = 1/960$ s (zero-order hold):

$$A_d = e^{A T_s}, \qquad B_d = \int_0^{T_s} e^{A\tau}\,d\tau\; B$$

The LQR picks the gains $K$ that minimise

$$J = \sum_{n=0}^{\infty} \left( \mathbf{x}_n^T Q\, \mathbf{x}_n + u_n^T R\, u_n \right)$$

with weights by Bryson's rule (one over the square of the largest acceptable value): 8 rad of wheel (23 cm), 6° of
tilt, 15 rad/s of wheel speed, 100 °/s of tilt rate and 0.5 A:

$$
Q = \text{diag}\left( \frac{1}{8^2},\ \frac{1}{(6°)^2},\ \frac{1}{15^2},\ \frac{1}{(100°/\text{s})^2} \right),
\qquad
R = \frac{1}{0.5^2}
$$

$P$ is the solution of the discrete Riccati equation (iterated until it settles), and it gives $K$:

$$
P = Q + A_d^T P A_d - A_d^T P B_d \left(R + B_d^T P B_d\right)^{-1} B_d^T P A_d,
\qquad
K = \left(R + B_d^T P B_d\right)^{-1} B_d^T P A_d
$$

so that $u = -K\mathbf{x}$. In the firmware's convention (all gains positive, $i = k\cdot$error):

| Gain | LQR (`design.py`) | Firmware default | Unit |
|---|---|---|---|
| Position, $k_{pos}$ | 0.0594 | 0.12 | A per rad of wheel |
| Tilt, $k_{tilt}$ | 6.57 | 6.5 | A per rad |
| Wheel speed, $k_{speed}$ | 0.0661 | 0.06 | A per rad/s |
| Tilt rate, $k_{rate}$ | 0.523 | 0.5 | A per rad/s |

The position gain is above the LQR's on purpose (0.13.2). After a push the robot stops where static friction holds
it, at about ±0.05 A per wheel, and a larger position gain leaves it nearer its target. In a simulation with that
friction it rests within 0.5 cm at 0.12, against 3.9 cm at 0.069 with the balance angle at 0; the margins stay the
same (−15.3 / +15.6 dB, 62°, with the firmware's gains). On the robot four pushes came to rest within 1.8 cm, against
up to 5.5 cm before (2026-12-23, [roadmap](../ROADMAP.md) C-9).

With the LQR gains, the closed-loop poles are $-75.8$, $-16.4$ and $-1.34 \pm 0.88j$ rad/s.

**Margins.** `design.py` breaks the loop at the motor current and adds what the model leaves out: the current
loop's lag (4.2 ms, measured), 1.5 samples of delay and the drivers' speed filter. It then checks the margins with
the robot's values changed:

| Case | Gain margin (down / up) | Phase margin |
|---|---|---|
| Nominal | −16.1 / +15.3 dB | 63° |
| Mass × 0.7 | −18.7 / +13.3 dB | 58° |
| Mass × 1.5 | −13.0 / +17.7 dB | 65° |
| $K_t$ × 0.8 | −14.1 / +17.2 dB | 64° |
| $K_t$ × 1.2 | −17.6 / +13.7 dB | 60° |
| CoM height × 0.85 | −16.7 / +15.2 dB | 62° |
| CoM height × 1.15 | −15.5 / +15.4 dB | 64° |

Run it with `python tools/model/design.py`.

### The control law in the firmware

Each cycle, with the set points from the reference generator (next section):

$$
\Sigma = k_{tilt}\,\text{wrap}(\theta - \theta_{ref}) + k_{rate}\,\dot\theta
+ k_{speed}\,(\dot\varphi - \dot\varphi_{ref}) + k_{pos}\,(\varphi - \varphi_{ref})
+ N_u\,a_{ref} + 0.027\tanh(\dot\varphi_{ref})
$$

$$
\Delta = -k_{\psi}\,(\psi - \psi_{ref}) - k_{\dot\psi}\,(\dot\psi - \dot\psi_{ref}) + \text{turning friction}
$$

$$
i_L = \text{clamp}(\Sigma - \Delta,\ \pm I_{max}),
\qquad
i_R = \text{clamp}(\Sigma + \Delta,\ \pm I_{max})
$$

Tilt and turning don't affect each other in the linear model, so the full 6-state LQR the spec plans splits into
this 4-state pitch part and a 2-state yaw part. Today the yaw gains ($k_\psi$ 0.79, $k_{\dot\psi}$ 0.15) are set by
hand; a yaw model is Stage 6 work ([roadmap](../ROADMAP.md) W-2). The $\tanh$ term is feed-forward against the
motors' Coulomb friction (27 mA, from the spin test).

**Anti-windup.** If the robot is held or pushed, $\varphi_{ref}$ and $\psi_{ref}$ are dragged along so they stay
within 6 rad of wheel and 0.5 rad of heading: a long push doesn't store up an error to unwind later.

## Driving by set points

A stick never sets a current. It sets a **target speed and turn rate**; the robot ramps them at a limited
acceleration (and a separate limit for braking) and works out where it should be (position, heading) and how far it
should lean to accelerate. The balance law then follows those set points. That's why it leans *before* it speeds up,
and why letting go makes it stop and hold its place. The **speed curve** gives the lean its head start: the lean
follows the ramp at once, the target speed a moment later.

![From a stick to the wheels](../images/drive-path.svg)

### The reference generator

From the stick's forward $s_f$ and turn $s_t$ (each −1 to 1), with the Tune tab's top speed $v_{max}$, acceleration
$a_{acc}$, braking $a_{brk}$ and turn rate $\dot\psi_{max}$, each cycle:

**1. The ramp** $\rho$ goes to the asked wheel speed at a limited rate:

$$
\rho \leftarrow \rho + \text{clamp}\!\left(\frac{s_f v_{max}}{r_w} - \rho,\ \pm\frac{a}{r_w}\Delta t\right),
\qquad
a = \begin{cases} a_{brk} & \text{slowing down, or the other way asked (then to 0 first)}\\ a_{acc} & \text{otherwise}\end{cases}
$$

The acceleration $a_{ref}$ is the ramp's rate of change, smoothed over 80 ms. It sets the lean and the current (below)
at once.

**2. The speed curve** $S$ (0 to 1 over the time $T$) spreads each step of the ramp over the next $T$ seconds, to give
the target speed and, summed up, the target position:

$$
\dot\varphi_{ref}[j] = \sum_{k=0}^{n-1} w_k\,\rho[j-k],
\qquad
w_k = S\!\left(\tfrac{k+1}{n}\right) - S\!\left(\tfrac{k}{n}\right),
\qquad
n = 960\,T,
\qquad
\varphi_{ref} \leftarrow \varphi_{ref} + \dot\varphi_{ref}\,\Delta t
$$

The weights add up to 1, so it always ends at the speed asked for. $S$ is an Expo, $S(u) = u^{1+E/50}$ ($E$ in
percent: 0 a straight line, 50 squared), or a smooth curve that never overshoots through up to 8 points (monotone
cubic, as for the joystick axes), ending at 100 %. Off is $n = 1$. As it comes: $T$ = 0.20 s, $E$ = 50 % ($n$ = 192).

The turn rate has its own ramp (10 rad/s², no curve), and heading is its sum. Setting off from standing still, the target
heading is the way it faces: on carpet, friction can hold it up to 8° off its old one, and it would swing back to that.

**Why the lean goes first.** The robot can only change speed once it leans, and to lean forwards its wheels first have
to roll *back* a little. If the target speed rises at once, the robot falls behind it, the speed and position gains
push harder to catch up, and it goes past the target. With the head start it is already leaning when the target
moves. Smoothing the lean too hardly helps (34 % over becomes 30 %).

| 0 to 0.5 m/s at 0.65 m/s² | Over the speed asked for, simulated | Measured: forwards, back | Swings back after stopping, simulated | Measured |
|---|---|---|---|---|
| Curve off | 34 % | 24 %, 15 % (0.13.0) | 0.15 m/s | 0.14, 0.15 m/s |
| 0.20 s, Expo 50 % (default) | 8 % | 3 %, 1 % (0.14.0) | 0.03 m/s | 0.04, 0.07 m/s |
| 0.25 s, Expo 50 % | 3 % | | | |
| 0.30 s, Expo 0 % | 9 % | | | |

In simulation it stays at 8–9 % with 15 % more mass, 15 % less motor torque or more friction. The cost: it stops
further on, by the speed times the curve's average delay, $v\,T\,(1 - \int_0^1 S\,du)$: 13 cm from 0.95 m/s with the
default. The page shows it.

**Braking.** With the default curve, simulated:

| Braking | Leans back | From 0.5 m/s: rolls on, first surges to | From 0.95 m/s: rolls on, first surges to |
|---|---|---|---|
| 0.65 m/s² | 7° | 27 cm, +9 % | 83 cm, +4 % |
| 1.0 m/s² (Safe) | 10° | 20 cm, +14 % | 59 cm, +7 % |
| 1.5 m/s² (Normal) | 15° | 16 cm, +21 % | 44 cm, +11 % |
| 2.0 m/s² (the most) | 18–20° | 14 cm, +27 % | 37 cm, +15 % |

The surge can't be avoided: to lean back, the wheels have to run ahead of the body for a moment. 2 m/s² is the most
because the motors cut out 25° from the balance angle.

Measured on the robot from 0.5 m/s at 1.5 m/s² (2026-12-23, forwards and back): it rolls on 16.2 and 15.5 cm, surges
to +23 % and +20 %, and leans back 13.6 and 12.0°. It is within 1 cm of its furthest point in 0.33 s. On 0.13.0,
braking at 0.65 m/s² without the curve, it took 20–22 cm and 0.57 s. The other rows are only simulated
([roadmap](../ROADMAP.md) C-9, W-30, W-31).

**In the control cycle** the ramp's last 576 values (0.6 s) are kept, and the sum is only worked out while the ramp
has moved in the last $n$ cycles, so standing still costs nothing. The weights are worked out on the other core. When
the curve changes while it drives, the jump in the target is taken out and fades over 0.1 s. Code:
`firmware/src/control/SpeedCurve.h`, `Balance.h`.

**Lean and current to accelerate.** In a steady acceleration $\ddot\varphi = a$ with the tilt constant, the model's
two rows give the lean and current that hold it:

$$
i = \frac{M_{11}}{2K_t}\,a = N_u\,a,
\qquad
\theta = \frac{M_{11} + M_{21}}{m_b g L}\,a = N_\theta\,a,
\qquad
\theta_{ref} = \theta_{trim} + N_\theta\,a_{ref}
$$

The firmware uses $N_\theta = 5.1\times10^{-3}$ rad and $N_u = 4.8\times10^{-3}$ A per rad/s² of wheel
acceleration, from the model before the robot was weighed. Today's model gives $4.9\times10^{-3}$ and
$3.9\times10^{-3}$ ([roadmap](../ROADMAP.md) W-10).

## States

![Balance states](../images/states.svg)

| State | Page shows | What happens |
|---|---|---|
| Disabled | Paused, or motors off | 0 A. Settings can be saved; the IMU can be zeroed |
| Waiting | Waiting | Hold it upright: within 5° of the set point, still, for 0.3 s, and it starts |
| Active | Balancing | The balance law drives the wheels |
| Tripped | Tipped | A safety check fired; Resume and stand it up again |
| Test | (motor test) | Test currents from the console or the Drivers tab, on a stand |

**Starting to balance** (Waiting → Active) needs, all for 0.3 s: $|\theta - \theta_{trim}| <$ start window (5°),
$|\dot\theta| < 0.5$ rad/s and $|\dot\varphi| < 5$ rad/s, with nothing else holding the gate shut. At that moment
$\varphi_{ref} = \varphi$ and $\psi_{ref} = \psi$, so it starts without a jump.

Spec: [§7.6](../implementation-plan.md#76-balance-state-machine).

## Safety gate

![Every check the safety gate makes](../images/safety-gate.svg)

The **only** path to the motors. It sends 0 A to both wheels if any of these hold:

- not balancing (paused, waiting, tripped);
- either driver isn't running;
- no IMU data for more than 3 cycles, or the pose is invalid (lying on its side);
- tilted more than 25° from the set point, or leaning more than 30° sideways;
- on its rings (until ring mode exists);
- CAN bus off, or a broken (not-a-number) current;
- a driver is measuring itself (motor identification, sensor alignment);
- **runaway** (0.11.0): the wheels more than 60 rad/s off their speed reference for 0.3 s;
- **battery** (0.11.0): empty for 5 s while balancing, empty when it would start, or critical.

The drivers add their own check: no current frame for 100 ms and they go to 0 A. A lifted wheel on one side and
bumps are later work (roadmap W-14, W-20).

**Runaway.** With $\dot\varphi$ the mean speed of both wheels relative to the world as measured, slipping or not, and $\dot\varphi_{ref}$ the drive
reference, it cuts when

$$|\dot\varphi - \dot\varphi_{ref}| > 60\ \text{rad/s} \quad\text{for}\quad 0.3\ \text{s}.$$

60 rad/s is 1.74 m/s with the 29 mm wheels. On the floor the simulated robot (0.4 to 0.9 kg) stays under
12 rad/s, at full joystick and after a push of 1.5 rad/s of tilt. Picked up while balancing, a free wheel at the
0.8 A limit gains $3470 \times 0.8 \approx 2800$ rad/s² (spin test), passes 60 rad/s in about 20 ms and the motors
stop 0.35 s after lifting. Code: `SafetyGate::RunawayCheck`; `Config.h` `kRunawayRadS`, `kRunawayS`.

**Battery.** The drivers measure the pack (INA226, every 100 ms); the controller averages the two and filters it,
$V_f \leftarrow V_f + (V - V_f)\,\Delta t/\tau$ with $\tau = 2$ s, so the sag while accelerating doesn't count.
The levels are per cell, times the cell count set on the drivers (Drivers, Power):

| Level | LiPo, LiHV | Li-ion | 3S Li-ion | From | It does |
|---|---|---|---|---|---|
| Low | 3.65 V | 3.40 V | 10.2 V | 10 % on the page's charge table | "Battery low: charge it soon" on every page |
| Empty | 3.30 V | 3.00 V | 9.0 V | The drivers' safe cutoff (their `BATTERY_LOW` flag counts too) | Ignores driving, slows to a stop, holds still 5 s, then 0 A: it lies down on its rings. Won't start |
| Critical | 3.00 V | 2.50 V | 7.5 V | The drivers' absolute minimum (`BATTERY_CRITICAL`) | 0 A at once |

Each clears 0.05 V per cell above its level, as on the drivers. Empty and critical clear only above the low level:
a pack recovers a little at rest, and that mustn't start it again. Nothing happens on a DC supply or with no
battery type set. Balancing draws well under 1 A, so with about 0.2 Ω in the cells and wiring the sag stays under
0.07 V per cell. Code: `control/BatteryGuard.h`, `util/Battery.h`.

Code: `firmware/src/control/SafetyGate.h`. Spec: [§7.7](../implementation-plan.md#77-safety-gate-forces-0-a-on-both-wheels).

## Settings

Settings live in flash (NVS) and are written **only when paused**: writing flash stalls the CPU, which the control
task can't afford while balancing. The page changes them live; **Save** keeps them. Each slider's range can be moved
on the page, but never past the hard range below (no negative gains, never more than 2 A).

**Tune profiles** (0.9.15 on): the settings are kept as up to 8 named profiles, each with all 13 values and the speed
curve; the slider limits are shared. The first start of 0.9.15 makes **Normal** from the settings saved before and **Safe** from the
same with top speed 0.4 m/s, acceleration 0.6 m/s², braking 1 m/s² and turn rate 45 °/s. Switching applies at once, even while it
balances; the control task then moves each setting from its old value x₀ to the new one x₁ over T = 0.5 s:

$$x(t) = x_0 + (x_1 - x_0)\,s\!\left(\tfrac{t}{T}\right),\qquad s(u) = 3u^2 - 2u^3,\quad 0 \le u \le 1$$

so no gain steps, and its rate of change starts and ends at zero (at most 1.5 (x₁ − x₀)/T, half way). A slider
still applies at once. Which profile is in use is written to flash once it's paused again.

| NVS key | Holds | Size |
|---|---|---|
| `profiles` | Format 1: `[format][count][in use][settings per profile]`, then per profile: name (32 bytes, UTF-8, up to 30), default flag (1 byte, 3 spare), the values as 32-bit floats in `BalanceParams.h` order. Then (0.14.0 on) `[bytes per curve = 21]` and per profile its speed curve: on, time (× 10 ms), Expo (%), points used, number of points, 8 × (time %, speed %) | 5 + 109 × count bytes (877 for 8) |
| `tuneRev` | 1 once Normal and Safe have the position gain and balance angle of 0.13.2 (only if they still had the old 0.069 and 0) | 1 byte |
| `<key>.lo`, `<key>.hi` | A slider limit, only where moved | 4 bytes each |
| `<key>` (e.g. `kTilt`) | Settings saved before 0.9.15: read once, to make Normal | 4 bytes each |

A new setting goes at the end of the table: a blob with fewer values per profile gives it its default.
Profiles saved before 0.14.0 have no braking or speed curve: Normal and Safe get the firmware's, your own go on
driving as they did (braking = their acceleration, the curve off).
Code: `firmware/src/app/ProfileList.h`, `app/Settings.cpp`, `control/ParamBlend.h`.

| Setting | Key | Default | Slider | Hard range | Unit |
|---|---|---|---|---|---|
| Tilt gain | `kTilt` | 6.5 | 0–20 | 0–100 | A/rad |
| Tilt rate gain | `kRate` | 0.5 | 0–1.5 | 0–10 | A per rad/s |
| Wheel speed gain | `kSpeed` | 0.06 | 0–0.3 | 0–3 | A per rad/s |
| Position gain | `kPos` | 0.12 | 0–0.3 | 0–3 | A per rad of wheel |
| Balance angle | `trim` | 0.35 | −8–8 | −20–20 | ° |
| Current limit per wheel | `iMax` | 0.8 | 0.1–2 | 0.1–2 | A |
| Turn damping | `kYawRate` | 0.15 | 0–0.3 | 0–3 | A per rad/s |
| Heading gain | `kHeading` | 0.79 | 0–1 | 0–10 | A/rad |
| Start window | `engage` | 5 | 1–10 | 0.5–20 | ° |
| Top speed | `vMax` | 0.95 | 0–1.5 | 0–5 | m/s |
| Acceleration | `accel` | 1.1 | 0.1–1.5 | 0.1–3 | m/s² (it leans about 10° per m/s²) |
| Braking | `brake` | 1.5 (Safe: 1.0) | 0.1–2 | 0.1–2 | m/s² (it leans back about 10° per m/s²) |
| Speed curve | `curve` | On, 0.20 s, Expo 50 % | 0.05–0.60 s; Expo 0–100 %, or up to 8 points | the same | |
| Turn rate | `turnMax` | 90 | 0–360 | 0–1080 | °/s |

Source: `firmware/src/control/BalanceParams.h`. The robot may have other values saved.

## Messages

**Drive frame** (page → robot, binary WebSocket): 5 bytes, `[0x01][i16 x][i16 y]`, little-endian, ±32767 = full
stick (x right, y forward). Sent again every 100 ms while held; after 350 ms without one the robot stops driving.
Everything else on the WebSocket is JSON: telemetry 10 times a second, settings, notices, the log, driver data, and
commands from the page (pause, resume, settings, Wi-Fi, driver set-up).

**Several people** (`app/People.h`): every page says `hello` first with its device id (random, 128 bits, kept in the
browser), name, kind and, if it was remembered, its key. The robot answers each page with its own view (`people`:
who it is, who owns, drives and tunes, who asks, the list) and checks every command against the sender's role
before acting on it:

| Needs | Commands |
|---|---|
| Anyone | `hello`, `people` (ask, cancel, sign in, rename) |
| Driver, tuner or owner | `pause`, `motorRetry` |
| Tuner or owner | `set`, `load`, `capture`, `captureCancel`, `profileValues`, profile `use` |
| Driver | drive frames |
| Owner | everything else, and the firmware uploads (header `X-SBR-Id`) |

The owner password is never sent. The robot keeps a random salt $s$ (16 bytes) and

$$H = \mathrm{SHA256}(s \,\|\, \text{password})$$

which the page makes when the password is set. To sign in, the page gets a fresh nonce $n$ (16 bytes, replaced after
every try) and sends

$$\text{proof} = \mathrm{SHA256}(n \,\|\, H)$$

so a proof seen on the air can't be used again. Five wrong tries lock signing in for 30 s. A remembered device holds a
random 16-byte key; the robot keeps only its SHA-256. Both live in NVS (`owner`, 508 bytes), written only while the
motors are off. Limits: 8 devices, 8 remembered, names of 1–24 bytes, 30 s before a departed owner can be replaced.

**USB telemetry** (`bin on`): frames `[0xA5 0x5A][u8 length][u8 type][payload][CRC-16/CCITT]`. Type 1 is one control
cycle (68 bytes): time, $\theta$, $\dot\theta$, $\lambda$, $\psi$, $\dot\psi$, $\varphi$, $\dot\varphi$, both shaft
speeds, mode, $\theta_{ref}$, $\varphi_{ref}$, both commanded and both measured currents, state, gate reason bits,
$\theta_{sflp}$ and the cycle time. About 71 kB/s at 960 Hz. `tools/telemetry.py` writes it to CSV.

**Recording** (Tune tab, `/capture.csv`): every control cycle for up to 60 s, recorded on the robot and downloaded as CSV.
