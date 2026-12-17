// Host unit test for the Wi-Fi text helpers (names, checks, JSON strings).
#include <string.h>
#include <unity.h>

#include "util/WifiText.h"

using namespace WifiText;

void setUp() {}
void tearDown() {}

static void test_default_name()
{
    const uint8_t mac[6] = {0x10, 0x20, 0x30, 0x40, 0x1a, 0x2b};
    char s[33];
    defaultApName(mac, s, sizeof(s));
    TEST_ASSERT_EQUAL_STRING("SBR-1A2B", s);
    TEST_ASSERT_TRUE(apNameOk(s));
}

static void test_host_name()
{
    char h[40];
    hostName("SBR-1A2B", h, sizeof(h));
    TEST_ASSERT_EQUAL_STRING("sbr-1a2b", h);
    hostName("  My Robot!! 2 ", h, sizeof(h));
    TEST_ASSERT_EQUAL_STRING("my-robot-2", h);
    hostName("***", h, sizeof(h));
    TEST_ASSERT_EQUAL_STRING("sbr", h);
    hostName("abcdefghijklmnopqrstuvwxyz0123456789", h, sizeof(h));  // at most 32
    TEST_ASSERT_EQUAL_UINT(32, strlen(h));
}

static void test_checks()
{
    TEST_ASSERT_TRUE(apNameOk("SBR"));
    TEST_ASSERT_FALSE(apNameOk(""));
    TEST_ASSERT_FALSE(apNameOk(" SBR"));
    TEST_ASSERT_FALSE(apNameOk("SBR "));
    TEST_ASSERT_FALSE(apNameOk("123456789012345678901234567890123"));  // 33
    TEST_ASSERT_FALSE(apNameOk("caf\xc3\xa9"));                       // not ASCII
    TEST_ASSERT_TRUE(apPassOk("robotrobot"));
    TEST_ASSERT_FALSE(apPassOk("short"));
    TEST_ASSERT_FALSE(apPassOk("tab\there!"));
    TEST_ASSERT_TRUE(joinPassOk(""));  // open network
    TEST_ASSERT_TRUE(joinPassOk("12345678"));
    TEST_ASSERT_FALSE(joinPassOk("1234567"));
    TEST_ASSERT_TRUE(joinPassOk("0123456789abcdef0123456789ABCDEF0123456789abcdef0123456789abcdef"));   // 64 hex
    TEST_ASSERT_FALSE(joinPassOk("0123456789abcdef0123456789ABCDEF0123456789abcdef0123456789abcdeg"));  // 64, not hex
    TEST_ASSERT_TRUE(joinSsidOk("caf\xc3\xa9"));
    TEST_ASSERT_FALSE(joinSsidOk(""));
}

static void test_escape()
{
    char o[64];
    jsonEscape("a\"b\\c", o, sizeof(o));
    TEST_ASSERT_EQUAL_STRING("a\\\"b\\\\c", o);
    jsonEscape("x\ny\x01", o, sizeof(o));
    TEST_ASSERT_EQUAL_STRING("x\\u000ay\\u0001", o);
    jsonEscape("caf\xc3\xa9 \xe2\x82\xac", o, sizeof(o));  // UTF-8 kept
    TEST_ASSERT_EQUAL_STRING("caf\xc3\xa9 \xe2\x82\xac", o);
    jsonEscape("bad\xff\xc3(", o, sizeof(o));  // not UTF-8: '?'
    TEST_ASSERT_EQUAL_STRING("bad?" "?(", o);  // split: "??(" is a trigraph
    jsonEscape("\xed\xa0\x80", o, sizeof(o));  // a surrogate: not allowed in UTF-8
    TEST_ASSERT_EQUAL_STRING("???", o);
    char small[6];
    jsonEscape("ab\"cd", small, sizeof(small));  // cut on a whole escape
    TEST_ASSERT_EQUAL_STRING("ab\\\"c", small);
    jsonEscape("ab\xe2\x82\xac", small, 5);      // cut on a whole character
    TEST_ASSERT_EQUAL_STRING("ab", small);
}

static void test_string_in()
{
    char o[70];
    TEST_ASSERT_TRUE(jsonString("{\"cmd\":\"wifiJoin\",\"ssid\":\"Home \\\"Net\\\"\",\"pass\":\"p\\\\w\"}", "ssid", o, sizeof(o)));
    TEST_ASSERT_EQUAL_STRING("Home \"Net\"", o);
    TEST_ASSERT_TRUE(jsonString("{\"cmd\":\"wifiJoin\",\"ssid\":\"Home \\\"Net\\\"\",\"pass\":\"p\\\\w\"}", "pass", o, sizeof(o)));
    TEST_ASSERT_EQUAL_STRING("p\\w", o);
    TEST_ASSERT_TRUE(jsonString("{\"ssid\":\"caf\\u00e9 \\u20ac \\ud83d\\ude00\"}", "ssid", o, sizeof(o)));
    TEST_ASSERT_EQUAL_STRING("caf\xc3\xa9 \xe2\x82\xac \xf0\x9f\x98\x80", o);
    TEST_ASSERT_TRUE(jsonString("{\"ssid\":\"\"}", "ssid", o, sizeof(o)));
    TEST_ASSERT_EQUAL_STRING("", o);
    // A key's name inside another value is not the key.
    TEST_ASSERT_TRUE(jsonString("{\"name\":\"x\\\"pass\\\":\\\"no\",\"pass\":\"yes\"}", "pass", o, sizeof(o)));
    TEST_ASSERT_EQUAL_STRING("yes", o);
    TEST_ASSERT_FALSE(jsonString("{\"ssid\":5}", "ssid", o, sizeof(o)));
    TEST_ASSERT_FALSE(jsonString("{\"ssid\":\"open", "ssid", o, sizeof(o)));
    TEST_ASSERT_FALSE(jsonString("{\"other\":\"a\"}", "ssid", o, sizeof(o)));
    TEST_ASSERT_FALSE(jsonString("{\"ssid\":\"a\\u0000b\"}", "ssid", o, sizeof(o)));
    TEST_ASSERT_FALSE(jsonString("{\"ssid\":\"\\ud83d\"}", "ssid", o, sizeof(o)));  // half a pair
    char small[4];
    TEST_ASSERT_FALSE(jsonString("{\"ssid\":\"abcd\"}", "ssid", small, sizeof(small)));
    TEST_ASSERT_TRUE(jsonString("{\"ssid\":\"abc\"}", "ssid", small, sizeof(small)));
}

static void test_round_trip()
{
    const char *names[] = {"plain", "q\"uote", "back\\slash", "caf\xc3\xa9", "tab\tnew\nline", "\xf0\x9f\x98\x80 emoji"};
    for (const char *n : names) {
        char esc[100], msg[140], back[70];
        jsonEscape(n, esc, sizeof(esc));
        snprintf(msg, sizeof(msg), "{\"ssid\":\"%s\"}", esc);
        TEST_ASSERT_TRUE(jsonString(msg, "ssid", back, sizeof(back)));
        TEST_ASSERT_EQUAL_STRING(n, back);
    }
}

int main()
{
    UNITY_BEGIN();
    RUN_TEST(test_default_name);
    RUN_TEST(test_host_name);
    RUN_TEST(test_checks);
    RUN_TEST(test_escape);
    RUN_TEST(test_string_in);
    RUN_TEST(test_round_trip);
    return UNITY_END();
}
