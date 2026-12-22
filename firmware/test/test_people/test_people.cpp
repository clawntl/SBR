// Several people on the page (app/People.h) and SHA-256 (util/Sha256.h).
// Spec §8.1, Several people.
#include <unity.h>

#include <stdio.h>
#include <string.h>

#include "app/People.h"
#include "util/Sha256.h"

void setUp() {}
void tearDown() {}

static uint8_t gSeed = 1;
static void fakeRandom(uint8_t *out, size_t n)
{
    for (size_t i = 0; i < n; ++i) out[i] = gSeed = static_cast<uint8_t>(gSeed * 37 + 11);
}

using Need = People::Need;
using Ask  = People::Ask;

static const char *kA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
static const char *kB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
static const char *kC = "cccccccccccccccccccccccccccccccc";

static void hexOf(const uint8_t *b, size_t n, char *out) { People::toHex(b, n, out); }

// What the page does: H = SHA-256(salt ‖ password), proof = SHA-256(nonce ‖ H).
static void pwHash(const People &p, const char *pw, char out[65])
{
    uint8_t h[32];
    Sha256::of(p.stored().salt, 16, pw, strlen(pw), h);
    hexOf(h, 32, out);
}
static void proofFor(const People &p, int d, const char *pw, char out[65])
{
    uint8_t h[32], proof[32];
    Sha256::of(p.stored().salt, 16, pw, strlen(pw), h);
    Sha256::of(p.device(d).nonce, 16, h, 32, proof);
    hexOf(proof, 32, out);
}

// A robot whose first device (A) has set the password "secret".
static People withPassword(int &a)
{
    People p(fakeRandom);
    a = p.hello(kA, "PC", People::Pc, "", 0);
    char h[65], key[33];
    pwHash(p, "secret", h);
    TEST_ASSERT_NULL(p.setPassword(a, h, false, key));
    return p;
}

void test_sha256_known_answers()
{
    uint8_t h[32];
    char x[65];
    Sha256::of("", 0, nullptr, 0, h);
    hexOf(h, 32, x);
    TEST_ASSERT_EQUAL_STRING("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", x);
    Sha256::of("ab", 2, "c", 1, h);
    hexOf(h, 32, x);
    TEST_ASSERT_EQUAL_STRING("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", x);
    const char *two = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";  // two blocks
    Sha256::of(two, strlen(two), nullptr, 0, h);
    hexOf(h, 32, x);
    TEST_ASSERT_EQUAL_STRING("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1", x);
}

void test_first_device_is_owner_and_driver_until_a_password()
{
    People p(fakeRandom);
    const int a = p.hello(kA, "PC", People::Pc, "", 0);
    TEST_ASSERT_EQUAL(a, p.owner());
    TEST_ASSERT_EQUAL(a, p.driver());
    TEST_ASSERT_FALSE(p.hasPassword());
    TEST_ASSERT_TRUE(p.allowed(a, Need::Own) && p.allowed(a, Need::Drive) && p.allowed(a, Need::Pause));
    // A second device watches: nothing but looking
    const int b = p.hello(kB, "Pixel 6", People::Phone, "", 10);
    TEST_ASSERT_TRUE(b >= 0 && b != a);
    TEST_ASSERT_FALSE(p.allowed(b, Need::Pause));
    TEST_ASSERT_FALSE(p.allowed(b, Need::Tune));
    TEST_ASSERT_FALSE(p.allowed(b, Need::Drive));
    TEST_ASSERT_TRUE(p.allowed(b, Need::Anyone));
}

void test_two_tabs_are_one_device()
{
    People p(fakeRandom);
    const int a  = p.hello(kA, "PC", People::Pc, "", 0);
    const int a2 = p.hello(kA, "PC", People::Pc, "", 5);
    TEST_ASSERT_EQUAL(a, a2);
    TEST_ASSERT_EQUAL(1, p.presentCount());
    p.closed(a, 6);
    TEST_ASSERT_TRUE(p.allowed(a, Need::Own));  // the other tab is still open
}

void test_ask_answer_give_take_back()
{
    int a = 0;
    People p = withPassword(a);
    const int b = p.hello(kB, "Pixel 6", People::Phone, "", 0);
    TEST_ASSERT_NULL(p.ask(b, Ask::Drive));
    TEST_ASSERT_EQUAL(b, p.askDev());
    TEST_ASSERT_NOT_NULL(p.answer(b, true));  // not the owner's to answer
    TEST_ASSERT_NULL(p.answer(a, true));
    TEST_ASSERT_EQUAL(b, p.driver());
    TEST_ASSERT_EQUAL(-1, p.askDev());
    TEST_ASSERT_TRUE(p.allowed(b, Need::Drive) && p.allowed(b, Need::Pause));
    TEST_ASSERT_FALSE(p.allowed(a, Need::Drive));  // one driver at a time
    TEST_ASSERT_TRUE(p.allowed(a, Need::Pause));   // the owner can always pause
    // Tuning, on a switch
    TEST_ASSERT_NULL(p.give(a, p.device(b).num, Ask::Tune, true));
    TEST_ASSERT_TRUE(p.allowed(b, Need::Tune));
    TEST_ASSERT_FALSE(p.allowed(b, Need::Own));
    TEST_ASSERT_NOT_NULL(p.give(b, p.device(a).num, Ask::Drive, true));  // only the owner gives
    // Take back
    TEST_ASSERT_NULL(p.give(a, p.device(b).num, Ask::Drive, false));
    TEST_ASSERT_EQUAL(a, p.driver());
    p.stop(b, Ask::Tune);
    TEST_ASSERT_EQUAL(-1, p.tuner());
    // A "no" clears the question
    TEST_ASSERT_NULL(p.ask(b, Ask::Tune));
    TEST_ASSERT_NULL(p.answer(a, false));
    TEST_ASSERT_EQUAL(-1, p.tuner());
    TEST_ASSERT_EQUAL(-1, p.askDev());
}

void test_driver_leaves_owner_drives_again()
{
    int a = 0;
    People p = withPassword(a);
    const int b = p.hello(kB, "Pixel 6", People::Phone, "", 0);
    p.give(a, p.device(b).num, Ask::Drive, true);
    p.give(a, p.device(b).num, Ask::Tune, true);
    p.closed(b, 100);
    TEST_ASSERT_EQUAL(a, p.driver());
    TEST_ASSERT_EQUAL(-1, p.tuner());
    TEST_ASSERT_FALSE(p.listed(b));
}

void test_owner_gone_take_control_with_the_password()
{
    int a = 0;
    People p = withPassword(a);
    const int b = p.hello(kB, "Pixel 6", People::Phone, "", 0);
    char proof[65], key[33];
    proofFor(p, b, "secret", proof);
    TEST_ASSERT_NOT_NULL(p.signIn(b, proof, false, key, 1000));  // the owner is here
    p.closed(a, 1000);
    TEST_ASSERT_TRUE(p.listed(a));  // shown as gone
    TEST_ASSERT_EQUAL(5000, p.ownerGoneMs(6000));
    proofFor(p, b, "secret", proof);
    TEST_ASSERT_NOT_NULL(p.signIn(b, proof, false, key, 20000));  // not 30 s yet
    proofFor(p, b, "wrong", proof);
    TEST_ASSERT_NOT_NULL(p.signIn(b, proof, false, key, 31000));
    proofFor(p, b, "secret", proof);
    TEST_ASSERT_NULL(p.signIn(b, proof, true, key, 31000));
    TEST_ASSERT_EQUAL(b, p.owner());
    TEST_ASSERT_EQUAL(b, p.driver());
    TEST_ASSERT_EQUAL(32u, strlen(key));
    TEST_ASSERT_FALSE(p.listed(a));
    // The old owner comes back: watching now
    const int a2 = p.hello(kA, "PC", People::Pc, "", 32000);
    TEST_ASSERT_FALSE(p.allowed(a2, Need::Own));
}

void test_owner_back_within_30_s_keeps_it()
{
    int a = 0;
    People p = withPassword(a);
    p.closed(a, 0);
    const int a2 = p.hello(kA, "PC", People::Pc, "", 20000);
    TEST_ASSERT_EQUAL(a, a2);
    TEST_ASSERT_TRUE(p.allowed(a2, Need::Own));
}

void test_a_proof_is_good_once()
{
    int a = 0;
    People p = withPassword(a);
    const int b = p.hello(kB, "Pixel 6", People::Phone, "", 0);
    p.closed(a, 0);
    char proof[65], key[33];
    proofFor(p, b, "secret", proof);
    TEST_ASSERT_NULL(p.signIn(b, proof, false, key, 40000));
    // B leaves for good, C replays B's proof against its own nonce: no
    p.closed(b, 40000);
    const int c = p.hello(kC, "Retroid", People::Handheld, "", 80000);
    TEST_ASSERT_NOT_NULL(p.signIn(c, proof, false, key, 80000));
}

void test_five_wrong_tries_lock_for_30_s()
{
    int a = 0;
    People p = withPassword(a);
    const int b = p.hello(kB, "Pixel 6", People::Phone, "", 0);
    p.closed(a, 0);
    char proof[65], key[33];
    for (int i = 0; i < 5; ++i) {
        proofFor(p, b, "nope", proof);
        TEST_ASSERT_EQUAL_STRING("Wrong password", p.signIn(b, proof, false, key, 40000));
    }
    proofFor(p, b, "secret", proof);
    TEST_ASSERT_EQUAL_STRING("Too many tries: wait 30 s", p.signIn(b, proof, false, key, 50000));
    TEST_ASSERT_NULL(p.signIn(b, proof, false, key, 70001));
}

void test_remembered_device_becomes_owner_by_itself()
{
    People p(fakeRandom);
    const int a = p.hello(kA, "PC", People::Pc, "", 0);
    char h[65], key[33];
    pwHash(p, "secret", h);
    TEST_ASSERT_NULL(p.setPassword(a, h, true, key));
    TEST_ASSERT_EQUAL(32u, strlen(key));
    TEST_ASSERT_EQUAL(1, p.stored().n);
    TEST_ASSERT_EQUAL_STRING("PC", p.stored().r[0].name);
    // After a restart (flash kept): the remembered device is the owner again
    People q(fakeRandom);
    q.load(p.stored());
    const int b = q.hello(kB, "Pixel 6", People::Phone, "", 0);  // first, but not remembered
    TEST_ASSERT_FALSE(q.allowed(b, Need::Own));
    const int a2 = q.hello(kA, "PC", People::Pc, key, 10);
    TEST_ASSERT_TRUE(q.allowed(a2, Need::Own));
    // Forgotten: no more
    TEST_ASSERT_NULL(q.forget(a2, 0));
    People r(fakeRandom);
    r.load(q.stored());
    const int a3 = r.hello(kA, "PC", People::Pc, key, 0);
    TEST_ASSERT_FALSE(r.allowed(a3, Need::Own));
}

void test_full_and_names()
{
    People p(fakeRandom);
    char id[33];
    for (int i = 0; i < People::kMaxDevices; ++i) {
        snprintf(id, sizeof(id), "%032x", i + 1);
        TEST_ASSERT_TRUE(p.hello(id, "Phone", People::Phone, "", 0) >= 0);
    }
    TEST_ASSERT_EQUAL_STRING("Phone", p.device(0).name);
    TEST_ASSERT_EQUAL_STRING("Phone 2", p.device(1).name);
    TEST_ASSERT_EQUAL(-1, p.hello(kA, "PC", People::Pc, "", 0));  // full
    TEST_ASSERT_EQUAL(-1, p.hello("not an id", "PC", People::Pc, "", 0));
    TEST_ASSERT_NOT_NULL(p.rename(0, "Bad \"name\""));
    TEST_ASSERT_NULL(p.rename(1, "Retroid"));
    TEST_ASSERT_EQUAL_STRING("Retroid", p.device(1).name);
}

void test_reset_clears_password_and_owner()
{
    int a = 0;
    People p = withPassword(a);
    p.reset();
    TEST_ASSERT_FALSE(p.hasPassword());
    TEST_ASSERT_EQUAL(-1, p.owner());
    TEST_ASSERT_TRUE(p.unstored());
    // The next device to say hello is the owner
    const int b = p.hello(kB, "Pixel 6", People::Phone, "", 0);
    TEST_ASSERT_EQUAL(b, p.owner());
}

// An owner that had left: an owner reset frees its slot, so departed owners
// can't fill the robot (found in the simulated robot, 2026-12-22).
void test_reset_frees_a_departed_owners_slot()
{
    for (int round = 0; round < 12; ++round) {
        static People p(fakeRandom);
        char id[33];
        snprintf(id, sizeof(id), "%032x", 100 + round);
        const int d = p.hello(id, "PC", People::Pc, "", 1000u * round);
        TEST_ASSERT_TRUE(d >= 0);
        TEST_ASSERT_EQUAL(d, p.owner());
        p.closed(d, 1000u * round + 1);
        p.reset();
        TEST_ASSERT_FALSE(p.listed(d));
    }
}

int main()
{
    UNITY_BEGIN();
    RUN_TEST(test_sha256_known_answers);
    RUN_TEST(test_first_device_is_owner_and_driver_until_a_password);
    RUN_TEST(test_two_tabs_are_one_device);
    RUN_TEST(test_ask_answer_give_take_back);
    RUN_TEST(test_driver_leaves_owner_drives_again);
    RUN_TEST(test_owner_gone_take_control_with_the_password);
    RUN_TEST(test_owner_back_within_30_s_keeps_it);
    RUN_TEST(test_a_proof_is_good_once);
    RUN_TEST(test_five_wrong_tries_lock_for_30_s);
    RUN_TEST(test_remembered_device_becomes_owner_by_itself);
    RUN_TEST(test_full_and_names);
    RUN_TEST(test_reset_clears_password_and_owner);
    RUN_TEST(test_reset_frees_a_departed_owners_slot);
    return UNITY_END();
}
