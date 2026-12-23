// Tune profiles (app/ProfileList.h) and the gain blend on a switch
// (control/ParamBlend.h). Spec §8.1, Tune profiles.
#include <unity.h>

#include <math.h>

#include "app/ProfileList.h"
#include "control/ParamBlend.h"

void setUp() {}
void tearDown() {}

static ProfileList fresh()
{
    BalanceParams base;
    base.set(P_TILT, 7.0f);  // as if tuned and saved before profiles
    ProfileList l;
    l.makeDefaults(base);
    return l;
}

void test_defaults_normal_and_safe()
{
    const ProfileList l = fresh();
    TEST_ASSERT_EQUAL(2, l.count());
    TEST_ASSERT_EQUAL_STRING("Normal", l.current().name);
    TEST_ASSERT_TRUE(l.at(0).def && l.at(1).def);
    // Safe: Normal's own values with gentler driving
    TEST_ASSERT_EQUAL_FLOAT(7.0f, l.at(1).p.v[P_TILT]);
    TEST_ASSERT_EQUAL_FLOAT(0.4f, l.at(1).p.v[P_VMAX]);
    TEST_ASSERT_EQUAL_FLOAT(0.6f, l.at(1).p.v[P_ACCEL]);
    TEST_ASSERT_EQUAL_FLOAT(45.0f, l.at(1).p.v[P_TURNMAX]);
}

void test_defaults_protected_unless_dev()
{
    ProfileList l = fresh();
    BalanceParams p;
    TEST_ASSERT_NOT_NULL(l.save(p, SpeedCurve(), false));
    TEST_ASSERT_NOT_NULL(l.rename("Safe", "Gentle", false));
    TEST_ASSERT_NOT_NULL(l.remove("Safe", false));
    TEST_ASSERT_NOT_NULL(l.saveAs("Safe", false, p, SpeedCurve(), false));
    TEST_ASSERT_NULL(l.rename("Safe", "Gentle", true));
    TEST_ASSERT_NULL(l.remove("Gentle", true));
    TEST_ASSERT_EQUAL(1, l.count());
    TEST_ASSERT_NOT_NULL(l.remove("Normal", true));  // never the last one
}

void test_save_as_copy_rename_delete()
{
    ProfileList l = fresh();
    BalanceParams p;
    p.set(P_VMAX, 1.2f);
    TEST_ASSERT_NULL(l.saveAs("Kitchen floor", false, p, SpeedCurve(), false));
    TEST_ASSERT_EQUAL_STRING("Kitchen floor", l.current().name);
    TEST_ASSERT_EQUAL_FLOAT(1.2f, l.current().p.v[P_VMAX]);
    TEST_ASSERT_NULL(l.save(p, SpeedCurve(), false));  // own profiles can be saved over

    // A copy goes right after its original, as an ordinary profile
    TEST_ASSERT_NULL(l.copy("Normal", "Normal copy"));
    TEST_ASSERT_EQUAL_STRING("Normal copy", l.at(1).name);
    TEST_ASSERT_FALSE(l.at(1).def);
    TEST_ASSERT_EQUAL_STRING("Kitchen floor", l.current().name);  // still in use after the insert
    TEST_ASSERT_NOT_NULL(l.copy("Normal", "Safe"));                // names are unique

    TEST_ASSERT_NULL(l.rename("Kitchen floor", "Lino", false));
    TEST_ASSERT_EQUAL_STRING("Lino", l.current().name);

    // Deleting the one in use: the first left is used
    TEST_ASSERT_NULL(l.remove("Lino", false));
    TEST_ASSERT_EQUAL_STRING("Normal", l.current().name);
    TEST_ASSERT_EQUAL(3, l.count());
}

void test_names_checked()
{
    TEST_ASSERT_NULL(ProfileList::checkName("Küche 2"));
    TEST_ASSERT_NOT_NULL(ProfileList::checkName(""));
    TEST_ASSERT_NOT_NULL(ProfileList::checkName(" x"));
    TEST_ASSERT_NOT_NULL(ProfileList::checkName("a\"b"));
    TEST_ASSERT_NOT_NULL(ProfileList::checkName("a\\b"));
    TEST_ASSERT_NOT_NULL(ProfileList::checkName("1234567890123456789012345678901"));  // 31 bytes
}

void test_at_most_eight()
{
    ProfileList l = fresh();
    BalanceParams p;
    char name[8] = "P0";
    for (int i = 0; i < 6; ++i) {
        name[1] = static_cast<char>('0' + i);
        TEST_ASSERT_NULL(l.saveAs(name, false, p, SpeedCurve(), false));
    }
    TEST_ASSERT_EQUAL(8, l.count());
    TEST_ASSERT_NOT_NULL(l.saveAs("One more", false, p, SpeedCurve(), false));
    TEST_ASSERT_NOT_NULL(l.copy("Normal", "One more"));
}

void test_put_defaults_back()
{
    ProfileList l = fresh();
    BalanceParams p;
    TEST_ASSERT_NULL(l.saveAs("Mine", false, p, SpeedCurve(), false));
    TEST_ASSERT_NULL(l.remove("Normal", true));
    TEST_ASSERT_NULL(l.setDefault("Safe", false));
    TEST_ASSERT_NULL(l.putDefaultsBack());
    TEST_ASSERT_EQUAL(3, l.count());
    TEST_ASSERT_EQUAL_STRING("Normal", l.at(0).name);  // back at the top
    TEST_ASSERT_TRUE(l.at(0).def && l.at(1).def);
    TEST_ASSERT_EQUAL_FLOAT(kBalanceParams[P_TILT].def, l.at(0).p.v[P_TILT]);  // as the firmware comes
    TEST_ASSERT_EQUAL_FLOAT(0.4f, l.at(1).p.v[P_VMAX]);
    TEST_ASSERT_EQUAL_STRING("Mine", l.current().name);  // still in use
}

void test_update_rest_once_for_untouched_defaults()
{
    BalanceParams old;  // as stored by firmware before 0.13.2, with the user's own acceleration
    old.set(P_POS, 0.069f);
    old.set(P_TRIM, 0.0f);
    old.set(P_ACCEL, 0.65f);
    ProfileList l;
    l.makeDefaults(old);
    TEST_ASSERT_NULL(l.saveAs("Lino", false, old, SpeedCurve(), false));
    TEST_ASSERT_TRUE(l.updateRest());
    for (int i = 0; i < 2; ++i) {
        TEST_ASSERT_EQUAL_FLOAT(0.12f, l.at(i).p.v[P_POS]);
        TEST_ASSERT_EQUAL_FLOAT(0.35f, l.at(i).p.v[P_TRIM]);
    }
    TEST_ASSERT_EQUAL_FLOAT(0.65f, l.at(0).p.v[P_ACCEL]);  // the rest stays
    TEST_ASSERT_EQUAL_FLOAT(0.4f, l.at(1).p.v[P_VMAX]);
    TEST_ASSERT_EQUAL_FLOAT(0.069f, l.at(2).p.v[P_POS]);   // an own profile stays
    TEST_ASSERT_FALSE(l.updateRest());

    old.set(P_TRIM, 0.5f);  // tuned by hand: stays
    l.makeDefaults(old);
    TEST_ASSERT_FALSE(l.updateRest());
    TEST_ASSERT_EQUAL_FLOAT(0.069f, l.at(0).p.v[P_POS]);
}

void test_pack_unpack()
{
    ProfileList l = fresh();
    BalanceParams p;
    p.set(P_HEADING, 0.5f);
    l.saveAs("Lino", false, p, SpeedCurve(), false);
    uint8_t blob[ProfileList::kBlobSize];
    const size_t n = l.pack(blob, sizeof(blob));
    TEST_ASSERT_EQUAL(ProfileList::kHead + 3 * (ProfileList::kEntry + ProfileList::kCurve) + 1, n);

    ProfileList back;
    TEST_ASSERT_TRUE(back.unpack(blob, n));
    TEST_ASSERT_EQUAL(3, back.count());
    TEST_ASSERT_EQUAL_STRING("Lino", back.current().name);
    TEST_ASSERT_TRUE(back.at(1).def);
    TEST_ASSERT_FALSE(back.at(2).def);
    TEST_ASSERT_EQUAL_FLOAT(0.5f, back.current().p.v[P_HEADING]);
    TEST_ASSERT_EQUAL_FLOAT(7.0f, back.at(0).p.v[P_TILT]);

    // Bad blobs leave the list as it was
    TEST_ASSERT_FALSE(back.unpack(blob, ProfileList::kHead + 3 * ProfileList::kEntry - 1));
    blob[0] = 99;
    TEST_ASSERT_FALSE(back.unpack(blob, n));
    TEST_ASSERT_EQUAL(3, back.count());
}

void test_unpack_older_blob_gives_new_settings_defaults()
{
    ProfileList l = fresh();
    uint8_t full[ProfileList::kBlobSize];
    l.pack(full, sizeof(full));
    // The same without the last two settings, as a much older firmware would have written it
    const int fewer = P_TURNMAX;
    const size_t entry = 36 + 4 * fewer;
    uint8_t old[ProfileList::kBlobSize];
    memcpy(old, full, ProfileList::kHead);
    old[3] = fewer;
    for (int i = 0; i < 2; ++i) memcpy(old + ProfileList::kHead + i * entry, full + ProfileList::kHead + i * ProfileList::kEntry, entry);
    ProfileList back;
    TEST_ASSERT_TRUE(back.unpack(old, ProfileList::kHead + 2 * entry));
    TEST_ASSERT_EQUAL_FLOAT(kBalanceParams[P_TURNMAX].def, back.at(1).p.v[P_TURNMAX]);
    TEST_ASSERT_EQUAL_FLOAT(7.0f, back.at(1).p.v[P_TILT]);
}

// A blob from 0.13 (12 settings, no curves): the firmware's own profiles get
// the new braking and curve, the user's go on driving as they did.
void test_unpack_blob_from_before_the_speed_curve()
{
    ProfileList l = fresh();
    BalanceParams mine;
    mine.set(P_ACCEL, 0.65f);
    l.saveAs("Lino", false, mine, SpeedCurve(), false);
    uint8_t full[ProfileList::kBlobSize], old[ProfileList::kBlobSize];
    l.pack(full, sizeof(full));
    const size_t entry = 36 + 4 * 12;
    memcpy(old, full, ProfileList::kHead);
    old[3] = 12;
    for (int i = 0; i < 3; ++i) memcpy(old + ProfileList::kHead + i * entry, full + ProfileList::kHead + i * ProfileList::kEntry, entry);
    ProfileList back;
    TEST_ASSERT_TRUE(back.unpack(old, ProfileList::kHead + 3 * entry));
    TEST_ASSERT_EQUAL_FLOAT(1.5f, back.at(0).p.v[P_BRAKE]);
    TEST_ASSERT_EQUAL_FLOAT(1.0f, back.at(1).p.v[P_BRAKE]);
    TEST_ASSERT_EQUAL_FLOAT(0.65f, back.at(2).p.v[P_BRAKE]);
    TEST_ASSERT_TRUE(back.at(0).c == SpeedCurve() && back.at(1).c == SpeedCurve());
    TEST_ASSERT_EQUAL(0, back.at(2).c.on);
}

void test_curve_kept_with_its_profile()
{
    ProfileList l = fresh();
    SpeedCurve c;
    c.adv   = 1;
    c.count = 2;
    c.time  = 35;
    c.pts[0][0] = 40;
    c.pts[0][1] = 10;
    c.pts[1][0] = c.pts[1][1] = 100;
    l.saveAs("Lino", false, BalanceParams(), c, false);
    l.copy("Lino", "Lino 2");
    uint8_t blob[ProfileList::kBlobSize];
    const size_t n = l.pack(blob, sizeof(blob));
    ProfileList back;
    TEST_ASSERT_TRUE(back.unpack(blob, n));
    TEST_ASSERT_TRUE(back.current().c == c && back.at(3).c == c);
    TEST_ASSERT_TRUE(back.at(0).c == SpeedCurve());
    // A curve that isn't one: off, the rest of the profile as it was
    blob[ProfileList::kHead + 4 * ProfileList::kEntry + 1 + 2 * ProfileList::kCurve + 1] = 200;
    TEST_ASSERT_TRUE(back.unpack(blob, n));
    TEST_ASSERT_EQUAL(0, back.current().c.on);
    TEST_ASSERT_TRUE(back.at(3).c == c);
}

void test_blend_smooth_over_half_a_second()
{
    BalanceParams target, live;
    ParamBlend b;
    b.start(target, live, P_TILT, 8.5f, 1000);  // from 6.5
    TEST_ASSERT_EQUAL_FLOAT(8.5f, target.v[P_TILT]);
    TEST_ASSERT_EQUAL_FLOAT(6.5f, live.v[P_TILT]);
    float last = live.v[P_TILT];
    for (uint32_t t = 1000; t <= 1500; t += 10) {
        b.step(target, live, t);
        TEST_ASSERT_TRUE(live.v[P_TILT] >= last);  // never back, never past
        TEST_ASSERT_TRUE(live.v[P_TILT] <= 8.5f);
        last = live.v[P_TILT];
    }
    TEST_ASSERT_EQUAL_FLOAT(8.5f, live.v[P_TILT]);
    TEST_ASSERT_EQUAL(0u, b.active);

    // Half way: half way (smoothstep), and a slider ends the blend at once
    b.start(target, live, P_RATE, 1.5f, 2000);
    b.step(target, live, 2250);
    TEST_ASSERT_FLOAT_WITHIN(1e-4f, 1.0f, live.v[P_RATE]);
    b.set(target, live, P_RATE, 0.8f);
    b.step(target, live, 2300);
    TEST_ASSERT_EQUAL_FLOAT(0.8f, live.v[P_RATE]);
    TEST_ASSERT_EQUAL_FLOAT(0.8f, target.v[P_RATE]);
}

int main()
{
    UNITY_BEGIN();
    RUN_TEST(test_defaults_normal_and_safe);
    RUN_TEST(test_defaults_protected_unless_dev);
    RUN_TEST(test_save_as_copy_rename_delete);
    RUN_TEST(test_names_checked);
    RUN_TEST(test_at_most_eight);
    RUN_TEST(test_put_defaults_back);
    RUN_TEST(test_update_rest_once_for_untouched_defaults);
    RUN_TEST(test_pack_unpack);
    RUN_TEST(test_unpack_older_blob_gives_new_settings_defaults);
    RUN_TEST(test_unpack_blob_from_before_the_speed_curve);
    RUN_TEST(test_curve_kept_with_its_profile);
    RUN_TEST(test_blend_smooth_over_half_a_second);
    return UNITY_END();
}
