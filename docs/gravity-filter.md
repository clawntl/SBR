# The gravity filter

The estimator that turns the IMU's gyro and accelerometer readings into tilt for the balance controller. It runs in the
control task once per IMU sample, at 960 Hz. Code: `firmware/src/est/GravityFilter.cpp`. Spec:
[§6](implementation-plan.md#6-estimator). IMU and filtering terms are in the [glossary](#glossary) at the end.

## Summary

- **State:** the gravity direction in body axes, a unit vector $\mathbf{u}$, plus the gyro bias $\mathbf{b}$.
- **Propagate** $\mathbf{u}$ with the bias-corrected gyro rate.
- **Correct** it towards the gravity direction measured by the accelerometer, through a PI law. The P term
  ($k_p$ = 1 rad/s) removes tilt error; the I term ($k_i$ = 0.1 rad/s²) estimates the gyro bias.
- Before it's used, the accelerometer reading has the **robot's own motion subtracted** (rigid-body lever-arm terms and
  pivot acceleration). It is also **weighted by how close its magnitude is to 1 g**.
- In one axis this is a **complementary filter** with a crossover near 0.16 Hz: gyro above it, accelerometer below.

## The problem

The IMU (an LSM6DSV16X on the controller board) contains two sensors, sampled together at 960 Hz. Neither can give tilt on
its own.

| | Gyro: angular rate $\boldsymbol\omega$ | Accelerometer: specific force $\mathbf{f}$ |
|---|---|---|
| Measures | Rotation rate about the three body axes. Integrating it gives the change in orientation, with very little noise and no lag | Not acceleration but *specific force*, $\mathbf{f} = \mathbf{a} - \mathbf{g}$. At rest it reads 1 g pointing *up*; in free fall it reads zero. When the sensor isn't accelerating it gives the up direction directly, with no drift |
| Weakness | A slowly varying offset, the *bias*. Integration turns it into a growing angle error (*drift*): 0.02 rad/s of bias is 1.15° per second | Any real acceleration of the sensor adds to the reading and tilts the apparent "up" |
| Good at | High frequencies; useless at DC | DC; corrupted at higher frequencies |

Their errors are complementary, so the standard approach is to blend them: trust the gyro for fast changes and the
accelerometer for the slow average. This filter does that. It also reduces the accelerometer's corruption by predicting
and subtracting the acceleration it can work out from the gyro and the geometry.

## State and outputs

Body axes: x forward, y along the axle to the left, z up (right-handed). The main state is $\mathbf{u}$, world "up" in
body axes, kept at unit length. Tilt θ is rotation about +y, positive when the top leans forward:

![Side view of the robot tilted 15° forward: body z leans from the world-up direction u by θ](images/gravity-frame.svg)

*Body frame at θ = 15°, to scale (floor omitted). The IMU (purple) is 56.5 mm above the axle. The ring is an ellipse with a
66 mm cut-out around the axle (dashed) and a flat on each side of its bottom.*

**Why a vector rather than angles or a quaternion.** Euler angles have singularities, poses where the representation breaks
down; this robot passes through all of them because it goes upside down. A quaternion avoids that, but it also carries
heading. Heading can't be corrected without a magnetometer, so the filter would carry a state it can't observe. The
up-vector holds exactly the two degrees of freedom gravity can observe (tilt and side lean), and is valid at every pose.
Angles are computed from it only at the output.

| Output | Definition | Notes |
|---|---|---|
| Tilt θ | $\text{atan2}(-u_x, u_z)$ | Range (−180°, 180°]; 180° is upside down |
| Tilt rate θ̇ | $\omega_y$ | Bias-corrected gyro; no filter lag |
| Side lean λ | $\arcsin(u_y)$ | |
| Turn rate ψ̇ | $\boldsymbol\omega \cdot \mathbf{u}$ | Rate about world vertical; valid upright and inverted |
| Heading ψ | $\int \dot\psi\,dt$ | Open-loop integral: it drifts with any bias left about the vertical |
| Pose valid | $\lvert u_y \rvert \le \sin 60°$ | False when the axle is near vertical and θ is ill-defined |

## Propagation: what the gyro does

World up is fixed in the world. Seen from a body rotating at $\boldsymbol\omega$, a world-fixed vector rotates at
$-\boldsymbol\omega$:

$$\frac{d\mathbf{u}}{dt} = -\boldsymbol\omega \times \mathbf{u}$$

The filter integrates this with one Euler step per sample, then renormalizes $\mathbf{u}$ so rounding can't change its
length:

$$\mathbf{u} \leftarrow \text{normalize}\big(\mathbf{u} - dt\,(\boldsymbol\omega \times \mathbf{u})\big)$$

$dt$ comes from the IMU's own sample timestamps (48 ticks of its internal clock per sample, scaled by the chip's measured
clock error), so a late or skipped sample is integrated over the right interval. Run on its own, this step tracks motion
perfectly apart from the integrated bias, which is what the correction removes.

## One update

![The gravity filter as a block diagram](images/filter.svg)

1. **Bias-correct the gyro:** $\boldsymbol\omega = \boldsymbol\omega_m - \mathbf{b}$
2. **Predict the non-gravity specific force at the IMU** from the body's motion, the part of the accelerometer reading that
   isn't gravity (see [lever-arm compensation](#lever-arm-compensation)):
   $\mathbf{f}_{pred} = \mathbf{a}_{ref} + \boldsymbol\alpha \times \mathbf{r} + \boldsymbol\omega \times (\boldsymbol\omega \times \mathbf{r})$
3. **Measured up direction:** remove the prediction; what remains should be 1 g up:
   $\mathbf{d} = \mathbf{f}_m - \mathbf{f}_{pred}$, $\hat{\mathbf{u}} = \mathbf{d} / \lvert\mathbf{d}\rvert$
4. **Accelerometer trust,** a check on the size of $\mathbf{d}$ (see [below](#accelerometer-trust)):
   $w = \text{clamp}\big(1 - \lvert\,\lvert\mathbf{d}\rvert - g\,\rvert / 0.2g,\ 0,\ 1\big)$
5. **Error:** the cross product of measured and estimated up, $\mathbf{e} = \hat{\mathbf{u}} \times \mathbf{u}$. For small
   errors it is the rotation that takes $\mathbf{u}$ onto $\hat{\mathbf{u}}$: its direction is the axis, its size the sine of
   the angle between them.
6. **PI correction:** the proportional term goes into the rate used for propagation, the integral term updates the bias
   (only the axes in [where the bias is learned](#where-the-bias-is-learned)):
   $\boldsymbol\omega_c = \boldsymbol\omega + k_p w\,\mathbf{e}$, $\mathbf{b} \leftarrow \text{clamp}(\mathbf{b} - k_i w\,\mathbf{e}\,dt,\ \pm 0.1\ \text{rad/s})$
7. **Propagate** with the corrected rate: $\mathbf{u} \leftarrow \text{normalize}\big(\mathbf{u} - dt\,(\boldsymbol\omega_c \times \mathbf{u})\big)$

## The correction and its tuning

![The estimate u, the measured direction, and the error e along the axle that turns one towards the other](images/gravity-correction.svg)

*Adding $k_p\mathbf{e}$ to the rate makes $\mathbf{u}$ rotate towards $\hat{\mathbf{u}}$ at a rate proportional to the angle
between them.*

**Error dynamics.** Linearise about a pose, in the tilt axis only. Let $x$ be the tilt error and $\beta$ the true gyro bias,
with full trust:

$$\dot x = (\beta - b) - k_p x, \qquad \dot b = k_i x \qquad\Rightarrow\qquad \ddot x + k_p \dot x + k_i x = 0$$

With $k_p$ = 1 rad/s and $k_i$ = 0.1 rad/s² the poles are at −0.11 and −0.89 rad/s:

- the fast pole (τ ≈ 1.1 s) pulls a tilt error out;
- the slow pole (τ ≈ 9 s) is the bias being learned.

A constant gyro bias gives a transient tilt error that peaks at roughly $\beta/k_p$, then decays to zero as $b$ converges to
$\beta$. The spec's starting value, $k_i$ = 0.01, puts the slow pole at −0.01 rad/s (τ ≈ 100 s). That leaves 0.86° of error
30 s after a 0.02 rad/s bias appears, against a requirement of 0.2°, so $k_i$ was raised to 0.1.

**Complementary-filter view.** Treat the accelerometer's tilt $\theta_a$ as an input alongside the gyro rate. The same loop
gives:

$$\hat\theta(s) = \underbrace{\frac{s^2}{s^2 + k_p s + k_i}\cdot\frac{\omega(s)}{s}}_{\text{gyro, integrated}} + \underbrace{\frac{k_p s + k_i}{s^2 + k_p s + k_i}\cdot\theta_a(s)}_{\text{accelerometer}}$$

The two transfer functions sum to 1, which is what makes it a complementary filter. The gyro is high-passed and the
accelerometer low-passed, crossing over near $k_p$ = 1 rad/s (0.16 Hz). Accelerometer disturbances faster than about a second
are heavily attenuated; gyro errors slower than that, including bias, are removed. The control loop's tilt rate θ̇ is the
bias-corrected gyro itself, so it has no filter lag at all.

### Where the bias is learned

Rotation about the gravity vector doesn't change $\mathbf{u}$, so $\mathbf{e}$ never has a component along it: **the bias about
the vertical can't be learned from gravity.** A wrong one stays, and the heading drifts. Being handled spoils it: the filter
takes the push of a hand for a tilt error, step 6 turns that into a bias, and once the robot stands up the error is about
the vertical. Recorded 2026-12-23: this IMU's real offset about the vertical is 0.25 °/s, and the filter used 0.43 to 0.47, so
the robot turned left by 0.2 °/s, 12° a minute. So from 0.18.0:

| State | Learned |
|---|---|
| Lying still for 3 s, motors off | All three axes, measured as the gyro's mean. **Zero IMU** on the Tune tab does the same and saves it for the next start |
| Handled, motors off | Nothing |
| Balancing | Only the axle's (y), from gravity: it stays level, so gravity always shows it |
| Nothing stored or measured yet | All three, from gravity |

## Accelerometer trust

![Trust w against the size of the corrected reading: 1 at 1 g, 0 below 0.8 g and above 1.2 g](images/gravity-trust.svg)

$w$ scales both the P and I terms. Acceleration that isn't predicted (impacts, pushes) usually changes the size of
$\mathbf{d}$ as well as its direction. The check on its size stops the correction during exactly those moments, and the
gyro runs alone through them.

This is a heuristic. An acceleration perpendicular to gravity changes the size only to second order, so a sustained sideways
acceleration still gets through partly. The motion prediction below is for that case.

## Lever-arm compensation

The IMU is 56.5 mm above the axle, so when the body pitches, the sensor moves on an arc. For a rigid body, the acceleration
of a point P at offset $\mathbf{r}$ from a reference point O is:

$$\mathbf{a}_P = \underbrace{\mathbf{a}_O}_{\text{pivot}} + \underbrace{\boldsymbol\alpha \times \mathbf{r}}_{\text{tangential}} + \underbrace{\boldsymbol\omega \times (\boldsymbol\omega \times \mathbf{r})}_{\text{centripetal}}$$

The filter evaluates this with $\boldsymbol\omega$ and $\boldsymbol\alpha$ from the gyro and adds the pivot's own acceleration
$\mathbf{a}_{ref}$. The result is subtracted from the accelerometer reading before it is used as a gravity measurement.
Without this step, swinging the body would show up as a tilt error.

![The body pitching about the axle: tangential and centripetal terms at the IMU, added to 1 g up](images/gravity-lever-arm.svg)

*Pitching about the axle (angle exaggerated). Both orange terms can be computed from the gyro, so they can be predicted and
removed.*

**Angular acceleration.** The gyro gives $\boldsymbol\omega$, not $\boldsymbol\alpha$. $\boldsymbol\alpha$ is the difference
between samples divided by $dt$, through a first-order low-pass at 40 Hz: the raw difference would amplify gyro noise by
roughly $1/dt$. The low-pass costs about 4 ms of lag, small against the body's motion (a few Hz).

**Effect.** In simulation with the real geometry, swinging ±10° at 1.5 Hz about the axle gives a peak tilt error of 0.79°
without compensation and 0.06° with it.

## Pivot and contact mode: wheels or rings

The pivot O, and its acceleration $\mathbf{a}_{ref}$, depend on what is touching the floor. The filter tracks this as the
*contact mode*, decided from θ.

![At 25° the tyre and the ring's flat both touch the floor; at 60° it rests on the ring, wheels in the air](images/gravity-contact.svg)

*To scale from CAD: ring ellipse 140.4 × 156 mm with a 66 mm circle cut out around the axle and a 25° flat on each side (R3
fillet into the cut, R25 blend into the ellipse); wheel radius 29 mm; ring centre 48 mm above the axle. Purple marks are
floor contacts.*

The wheels touch the floor while $d_c\cos\theta + r_w \ge h(\theta)$, where $h(\theta)$ is the ring centre's height above the
floor (below). For this geometry that holds for $\lvert\theta\rvert < \theta_c$ = 25°. The plain ellipse would sit 1 mm below
the wheels; the cut-out and the flats remove its bottom, and the flats are placed so that at ±25° flat and tyre touch the
floor together. The mode switches at $\theta_c$ with ±2° hysteresis.

| | Wheel mode, $\lvert\theta\rvert < \theta_c$ | Ring mode, $\lvert\theta\rvert > \theta_c$ |
|---|---|---|
| Pivot | The axle | The ring centre |
| $\mathbf{r}$ | $(0, 0, 56.5\ \text{mm})$ | $(0, 0, 56.5 - 48 = 8.5\ \text{mm})$ |
| $\mathbf{a}_{ref}$ | $\dot v\,\mathbf{h} + v\dot\psi\,(\mathbf{u} \times \mathbf{h})$: the axle's acceleration, and the centripetal acceleration of a turn | From rolling on the ring (below) |

$v$ is the speed over the floor ([how it works](guide/how-it-works.md#speed-over-the-floor)) and $\mathbf{h}$ the horizontal
forward direction in body axes.

**Rolling kinematics.** For a convex shape rolling on a flat floor, let $h(\theta)$ be the height of the reference point (here
the ring centre) above the floor at tilt θ, the shape's *support function*. With no slip, the contact point is the
instantaneous centre of rotation, so the centre moves forward at $h\dot\theta$ and vertically at $h'\dot\theta$:

$$\mathbf{a}_{ref} = (h\ddot\theta + h'\dot\theta^2)\,\mathbf{h} + (h'\ddot\theta + h''\dot\theta^2)\,\mathbf{u}, \qquad \dot\theta = \omega_y,\ \ddot\theta = \alpha_y$$

For a circle of radius $R$ this reduces to $R\ddot\theta$ forward. For the ellipse, with half-width $a$ = 70.2 mm and
half-height $b$ = 78 mm (so 78 mm on the ends, 70.2 mm on the sides):

$$h(\theta) = \sqrt{a^2\sin^2\theta + b^2\cos^2\theta}$$

| Tilt | The ring rolls on | $h$ |
|---|---|---|
| Below 25° | The R3 fillet at the flat's inner end (only inside the hysteresis band; otherwise the wheels carry it) | Arc: $h'' = R - h$ |
| Exactly 25° | The flat: the contact jumps 8.3 mm from one end to the other, so $h'$ steps by that much (the robot tips over the flat's edge) | |
| 25° to 49.3° | The R25 blend from the flat to the ellipse | Arc with centre $\mathbf{c}$: $h = \mathbf{c}\cdot\text{down} + R$, so $h'' = R - h$ |
| Beyond 49.3° | The ellipse | As above |

The firmware solves the fillet and blend centres from the design values at start-up.

**Effect.** Rolling ±40° at 0.8 Hz on the rings, in simulation, gives a peak error of 1.85° without compensation and 0.12°
with it.

## Accelerometer calibration

Before the filter, each accelerometer axis gets an offset and a scale,
fitted so that every still pose reads 1 g (0.13.0 on):

$$a_{cal,i} = (a_{raw,i} - b_i)\,s_i \qquad \min_{\mathbf{b},\mathbf{s}} \sum_k \big(\lVert D(\mathbf{a}_k - \mathbf{b}) \rVert - 1\big)^2,\quad D = \text{diag}(\mathbf{s})$$

The poses are the angle jig's faces (every 45° about the axle: the two axes in the pitch plane) and, if you can, the
robot on each ring's side (the third axis). Measured 2026-12-22: offsets +2.3 and +6.5 mg,
scales 0.9983 and 1.0008. All jig faces then read within 0.26° (limit 0.5°; before, up to 1.4°). Run it over USB, batteries out:
`tools/stage3_test.py --tests accelcal,angle` (the calibration, then the jig check). Spec
[§5.4](implementation-plan.md#54-accelerometer-calibration).

## Mounting alignment: `zero`

The IMU board may sit a little rotated in pitch relative to the body frame of the CAD. The console command `zero` measures
and stores that offset:

1. Hold the robot in the reference pose (ring centre directly above the axle) and run `zero`.
2. The current θ is added to a stored mounting angle, saved in flash.
3. From then on, every gyro, accelerometer and SFLP vector is rotated about y by that angle before it enters the filter. The
   filter state is rotated by the same increment at that moment, so the output doesn't jump.

Pitch only. It corrects sensor alignment, not the balance point: if the centre of mass isn't exactly on the line from axle to
ring centre, that offset is the controller's to find.

## Relation to the Mahony filter

This is a variant of the **Mahony filter** (Mahony, Hamel and Pflimlin, 2008), the standard explicit complementary filter for
attitude: a cross-product error between measured and estimated reference directions, fed back through a PI law into the
rate that drives the attitude. The correction above is Mahony's. The differences:

| Textbook Mahony | Here | Reason |
|---|---|---|
| Integrates a full attitude quaternion | Integrates only the gravity vector $\mathbf{u}$; heading separately | No magnetometer, so heading is unobservable. The vector form has no singularity, and the robot runs inverted |
| Treats the accelerometer as a pure gravity sensor | Subtracts predicted rigid-body and pivot acceleration first | The IMU is off the pivot: 0.79° → 0.06° (swing), 1.85° → 0.12° (rolling) |
| Constant correction gain | Gain scaled by the trust $w$ | Suppresses the correction during acceleration that isn't predicted; a common extension |
| Unbounded integrator | Bias clamped to ±0.1 rad/s per axis | Anti-windup during long disturbances |
| Learns the bias all the time | Only [where it can be told from motion](#where-the-bias-is-learned) | Handling spoiled it, and the heading drifted |

**Why not something else?** The common alternatives are the Madgwick filter (gradient-descent correction, otherwise similar)
and an extended Kalman filter. The EKF needs noise covariances to be modelled and tuned, its gains vary with that model, and
it costs considerably more per sample. For a gravity problem with two degrees of freedom at 960 Hz, Mahony gives the same
structure (fast gyro path, slow accelerometer correction, bias estimation) with two gains whose effect is easy to
understand.

## Limitations

- **Heading drifts** with whatever bias is left about the vertical. There is no absolute heading reference.
- **Acceleration that isn't predicted** (impacts, pushes) is handled only by the trust.
- **Tilt accuracy depends on geometry accuracy.** $\mathbf{r}_{imu}$, $d_c$ and the ring shape come from CAD; wrong values make
  the compensation subtract the wrong force.

The IMU's own fusion (SFLP) can run alongside for Stage 3's tests (`diag on`). Its gravity vector gives an independent tilt as a
cross-check, never used for control.

## Verification

Unit tests (spec §6.3) on simulated sensor data with the robot's real geometry. All pass:

| Test | Limit | Result |
|---|---|---|
| Static poses 0, ±10, ±90, ±179, 180°, side lean 0 and 20°, initialised 5° off | < 0.05° | Pass |
| Constant rotation through full turns, inverted included | < 0.1° | Pass |
| Gyro bias 0.02 rad/s, error at 30 s | < 0.2° | Pass |
| Swing about the axle, ±10° at 1.5 Hz, peak error | < 0.5° | 0.06° (0.79° uncompensated) |
| Rolling on the rings, ±40° at 0.8 Hz, peak error | < 0.5° | 0.12° (1.85° uncompensated) |
| Ring support function against a brute-force search of the CAD outline, full circle | 2 µm | Pass |
| θ crossing ±180° without a jump | | Pass |
| Stood up while pulled sideways: the bias stays as measured | 6 × 10⁻⁵ °/s | Pass |

On the robot (2026-12-22, after the accelerometer calibration): worst error on the angle jig 0.26° (limit 0.5°), peak error
in the swing test 0.71° gentle and 0.69° brisk (limit 1°).

## Glossary

| Term | Meaning |
|---|---|
| IMU | Inertial measurement unit: a gyro and accelerometer in one package. Here an ST LSM6DSV16X, sampled at 960 Hz (its output data rate, ODR) |
| Specific force | What an accelerometer measures: acceleration minus gravity, $\mathbf{f} = \mathbf{a} - \mathbf{g}$. +1 g up at rest, zero in free fall |
| Bias | A slowly varying offset in a sensor's output. For a gyro, a non-zero reading when stationary |
| Drift | The growing orientation error from integrating a biased rate |
| Attitude | Orientation relative to the world, especially to gravity (tilt and side lean). Heading is the remaining degree of freedom |
| Body / world frame | Axes fixed to the robot, and axes fixed to the ground. The filter works in body axes |
| Euler angles | Orientation as three successive rotations (roll, pitch, yaw). They have singularities ("gimbal lock"), where two rotations line up and the angles become undefined or jump |
| Quaternion | A four-number representation of full 3D orientation with no singularities. Standard for attitude filters that also track heading |
| Observability | Whether a state can be worked out from the measurements. Rotation about gravity can't be, from an accelerometer, so neither can heading |
| Complementary filter | Fuses two sensors with complementary errors: a high-pass on one plus a low-pass on the other, summing to 1 |
| Mahony filter | A nonlinear complementary filter for attitude, with a cross-product error and PI feedback into the gyro rate |
| Madgwick filter | A similar attitude filter that corrects by gradient descent instead |
| EKF | Extended Kalman filter: a model-based estimator that weights sensors by modelled noise covariances. More general, more to tune |
| Lever-arm compensation | Removing the accelerometer reading caused by the sensor being offset from the point the body rotates about |
| Accelerometer trust | Reducing the accelerometer's weight when its size shows it isn't measuring gravity alone |
| Support function | For a convex shape, the distance from a reference point to a supporting line with a given normal. Here: the ring centre's height above the floor at each tilt |
| Contact mode | Whether the robot stands on its wheels (pivot at the axle) or rolls on its rings (pivot at the ring centre) |
| SFLP | "Sensor fusion low power": the IMU's built-in orientation filter. Used here only as a cross-check |
| Mounting alignment | The angle between the IMU's axes and the body frame. Corrected in pitch by `zero` |
