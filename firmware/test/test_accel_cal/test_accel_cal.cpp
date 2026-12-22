// Host unit tests for the accelerometer calibration fit (AccelCal.h).
#include <math.h>
#include <unity.h>

#include "est/AccelCal.h"

void setUp() {}
void tearDown() {}

namespace {

constexpr float kDeg = 3.14159265358979f / 180.0f;

// What a sensor with this offset and scale reads for the true gravity g:
// a_raw = g / scale + offset, the inverse of AccelCal::apply.
const AccelCal kTrue = {Vec3(0.012f, -0.008f, 0.023f), Vec3(1.004f, 0.997f, 0.991f)};

Vec3 raw(const Vec3 &g, const AccelCal &c = kTrue)
{
    return {g.x / c.scale.x + c.offset.x, g.y / c.scale.y + c.offset.y, g.z / c.scale.z + c.offset.z};
}

// The angle jig: faces every 45 deg about y (x and z in the pitch plane).
void addJig(AccelFit &f, bool tilted = true)
{
    for (int deg = 0; deg < 360; deg += tilted ? 45 : 90) {
        const float a = deg * kDeg;
        TEST_ASSERT_TRUE(f.add(raw(Vec3(sinf(a), 0.0f, cosf(a)))));
    }
}

void expectCal(const AccelCal &c, uint8_t axes, float tol)
{
    const float off[3] = {c.offset.x, c.offset.y, c.offset.z}, sc[3] = {c.scale.x, c.scale.y, c.scale.z};
    const float toff[3] = {kTrue.offset.x, kTrue.offset.y, kTrue.offset.z};
    const float tsc[3]  = {kTrue.scale.x, kTrue.scale.y, kTrue.scale.z};
    for (int i = 0; i < 3; ++i) {
        const bool fitted = (axes >> i) & 1u;
        TEST_ASSERT_FLOAT_WITHIN(tol, fitted ? toff[i] : 0.0f, off[i]);
        TEST_ASSERT_FLOAT_WITHIN(tol, fitted ? tsc[i] : 1.0f, sc[i]);
    }
}

}  // namespace

void test_all_six_faces()
{
    AccelFit f;
    addJig(f);
    TEST_ASSERT_TRUE(f.add(raw(Vec3(0, 1, 0))));   // on one ring's side
    TEST_ASSERT_TRUE(f.add(raw(Vec3(0, -1, 0))));  // and the other's
    TEST_ASSERT_EQUAL_HEX8(0x3F, f.faces());
    TEST_ASSERT_EQUAL_HEX8(0x7, f.axes());
    AccelCal c;
    float rms = 1.0f;
    TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::Ok);
    expectCal(c, 0x7, 1e-5f);
    TEST_ASSERT_FLOAT_WITHIN(1e-5f, 0.0f, rms);
    // Every pose now reads 1 g.
    for (int i = 0; i < f.count(); ++i) TEST_ASSERT_FLOAT_WITHIN(1e-5f, 1.0f, norm(c.apply(f.pose(i))));
}

void test_jig_only_fits_the_pitch_plane()
{
    // The jig never stands the axle (y) up: y keeps offset 0, scale 1.
    AccelFit f;
    addJig(f);
    TEST_ASSERT_EQUAL_HEX8(0x33, f.faces());
    TEST_ASSERT_EQUAL_HEX8(0x5, f.axes());
    AccelCal c;
    float rms = 1.0f;
    TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::Ok);
    // y's own error (0.008 g at 0 g) moves |a| by under 1e-4 g: x and z still within 1e-4.
    expectCal(c, 0x5, 1e-4f);

    // The four square faces alone: exactly determined.
    AccelFit sq;
    addJig(sq, false);
    TEST_ASSERT_TRUE(sq.fit(c, rms) == AccelFitResult::Ok);
    expectCal(c, 0x5, 1e-4f);
}

void test_without_the_0_face()
{
    // The 0 face is hard to stand on: the 45 deg faces give z its up side.
    // Body tilts of a few degrees (floor slope, IMU mounting) don't matter.
    for (float off = -5.0f; off <= 5.0f; off += 2.5f) {
        AccelFit f;
        for (int deg = 45; deg <= 315; deg += 45) {
            const float a = (deg + off) * kDeg;
            TEST_ASSERT_TRUE(f.add(raw(Vec3(sinf(a), 0.0f, cosf(a)))));
        }
        TEST_ASSERT_EQUAL_HEX8(0x5, f.axes());
        AccelCal c;
        float rms = 1.0f;
        TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::Ok);
        expectCal(c, 0x5, 1e-4f);
    }
}

void test_a_pitch_error_at_90_goes()
{
    // The Stage 3 jig check: a z offset makes theta = atan2(x, z) read short
    // at +-90 deg. After the fit it reads true.
    AccelFit f;
    addJig(f);
    AccelCal c;
    float rms = 0.0f;
    TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::Ok);
    for (int deg = -90; deg <= 90; deg += 180) {
        const float a  = deg * kDeg;
        const Vec3 r   = raw(Vec3(sinf(a), 0.0f, cosf(a)));
        const float before = atan2f(r.x, r.z) / kDeg - deg;
        const Vec3 k   = c.apply(r);
        const float after  = atan2f(k.x, k.z) / kDeg - deg;
        TEST_ASSERT_TRUE(fabsf(before) > 1.0f);
        TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.0f, after);
    }
}

void test_noise_and_a_bent_pose()
{
    // A little noise on each pose mean: still close, and Ok.
    AccelFit f;
    for (int deg = 0; deg < 360; deg += 45) {
        const float a = deg * kDeg;
        const float n = 0.0005f * ((deg / 45) % 3 - 1);
        TEST_ASSERT_TRUE(f.add(raw(Vec3(sinf(a), n, cosf(a))) + Vec3(n, 0.0f, -n)));
    }
    AccelCal c;
    float rms = 1.0f;
    TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::Ok);
    expectCal(c, 0x5, 2e-3f);
    TEST_ASSERT_TRUE(rms < 1e-3f);

    // One pose 0.05 g out (it moved, or something leant on it): refused.
    f.clear();
    addJig(f);
    f.add(raw(Vec3(0.707f, 0.0f, 0.707f)) * 1.05f);
    TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::OutOfRange);
    TEST_ASSERT_TRUE(rms > AccelFit::kMaxRmsG);
}

void test_refusals()
{
    AccelFit f;
    AccelCal c;
    float rms = 0.0f;
    TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::TooFew);

    // Only up: no axis has both faces.
    TEST_ASSERT_TRUE(f.add(raw(Vec3(0, 0, 1))));
    TEST_ASSERT_TRUE(f.add(raw(Vec3(0.7071f, 0, 0.7071f))));
    TEST_ASSERT_EQUAL_HEX8(0x0, f.axes());
    TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::TooFew);

    // Nowhere near 1 g (falling, or a knock), and full.
    TEST_ASSERT_FALSE(f.add(Vec3(0, 0, 0.5f)));
    TEST_ASSERT_FALSE(f.add(Vec3(0, 0, 1.5f)));
    f.clear();
    for (int i = 0; i < AccelFit::kMaxPoses; ++i) TEST_ASSERT_TRUE(f.add(Vec3(0, 0, 1)));
    TEST_ASSERT_FALSE(f.add(Vec3(0, 0, 1)));

    // A sensor far out of its datasheet: offset 0.15 g.
    f.clear();
    const AccelCal bad = {Vec3(0.0f, 0.0f, 0.15f), Vec3(1, 1, 1)};
    for (int deg = 0; deg < 360; deg += 45) {
        const float a = deg * kDeg;
        f.add(raw(Vec3(sinf(a), 0.0f, cosf(a)), bad));
    }
    TEST_ASSERT_TRUE(f.fit(c, rms) == AccelFitResult::OutOfRange);
}

int main(int, char **)
{
    UNITY_BEGIN();
    RUN_TEST(test_all_six_faces);
    RUN_TEST(test_jig_only_fits_the_pitch_plane);
    RUN_TEST(test_without_the_0_face);
    RUN_TEST(test_a_pitch_error_at_90_goes);
    RUN_TEST(test_noise_and_a_bent_pose);
    RUN_TEST(test_refusals);
    return UNITY_END();
}
