#include "app/Wireless.h"

#include <Arduino.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_mac.h>
#include <esp_wifi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <stddef.h>
#include <string.h>

#include "control/ControlTask.h"
#include "util/WifiText.h"

namespace {

constexpr const char *kDefaultPass = "robotrobot";  // the user's choice; WPA2 needs 8 or more
constexpr uint32_t kFallbackMs     = 30000;  // its own network comes on after this long without the joined one
constexpr uint32_t kJoinMs         = 15000;  // a new network has this long to answer
constexpr uint32_t kAttemptMs      = 12000;  // one try at the saved network
constexpr uint32_t kRetryFastMs    = 15000;  // between tries, for the first 2 minutes
constexpr uint32_t kRetrySlowMs    = 60000;  // after that: each try scans, and the robot's own network goes off its channel
constexpr uint32_t kFastFor        = 120000;
constexpr uint32_t kScanMs         = 10000;
constexpr uint32_t kRssiEveryMs    = 5000;

// WiFi 6 (802.11ax) as well as b/g/n on its own network; ax needs 20 MHz
// channels. Older phones still connect with WiFi 4.
constexpr uint8_t kProtocols = WIFI_PROTOCOL_11B | WIFI_PROTOCOL_11G | WIFI_PROTOCOL_11N | WIFI_PROTOCOL_11AX;

struct Config {
    char apName[33];
    char apPass[64];
    char staSsid[33];
    char staPass[65];
    bool keepAp;
};

enum class Req : uint8_t { None, Scan, Join, Forget, SetAp, KeepAp, Reset };
struct Request {
    Req what;
    char a[65];
    char b[65];
    bool on;
};

// Web task only
Config gCfg;
bool gCfgDirty      = false;
Wireless::Sta gSta  = Wireless::Sta::Off;
char gTrySsid[33]   = "";
char gTryPass[65]   = "";
uint32_t gAttemptMs = 0;  // when the last try started
uint32_t gTryAt     = 0;  // when to try the saved network next
uint32_t gDownSince = 0;  // the joined network has been gone since
bool gFallback      = false;  // its own network on because the joined one is gone
bool gScanning      = false, gScanSta = false;
uint32_t gScanStart = 0;
uint32_t gRssiAt    = 0;
int8_t gRssi        = 0;
char gHost[40]      = "sbr";
char gFail[64]      = "";
Wireless::Net gNets[Wireless::kMaxNets];
uint8_t gNetCount = 0;

// Shared, under gLock
SemaphoreHandle_t gLock = nullptr;
Wireless::Status gStatus;
Request gReq;

// From the Arduino event task
volatile uint8_t gReason    = 0;
volatile uint32_t gReasonNo = 0;

struct Locked {
    Locked() { xSemaphoreTake(gLock, portMAX_DELAY); }
    ~Locked() { xSemaphoreGive(gLock); }
};

void copy(char *dst, const char *src, size_t n)
{
    strncpy(dst, src, n - 1);
    dst[n - 1] = '\0';
}

void defaults(Config &c)
{
    uint8_t mac[6] = {};
    esp_efuse_mac_get_default(mac);
    WifiText::defaultApName(mac, c.apName, sizeof(c.apName));
    copy(c.apPass, kDefaultPass, sizeof(c.apPass));
    c.staSsid[0] = '\0';
    c.staPass[0] = '\0';
    c.keepAp     = true;
}

void load()
{
    defaults(gCfg);
    Preferences p;
    if (!p.begin("wifi", true)) return;  // nothing saved yet
    Config c = gCfg;
    p.getString("apName", c.apName, sizeof(c.apName));
    p.getString("apPass", c.apPass, sizeof(c.apPass));
    p.getString("staSsid", c.staSsid, sizeof(c.staSsid));
    p.getString("staPass", c.staPass, sizeof(c.staPass));
    c.keepAp = p.getBool("keepAp", true);
    p.end();
    if (WifiText::apNameOk(c.apName)) copy(gCfg.apName, c.apName, sizeof(gCfg.apName));
    if (WifiText::apPassOk(c.apPass)) copy(gCfg.apPass, c.apPass, sizeof(gCfg.apPass));
    if (WifiText::joinSsidOk(c.staSsid) && WifiText::joinPassOk(c.staPass)) {
        copy(gCfg.staSsid, c.staSsid, sizeof(gCfg.staSsid));
        copy(gCfg.staPass, c.staPass, sizeof(gCfg.staPass));
    }
    gCfg.keepAp = c.keepAp;
}

// Flash writes stall both cores: only while paused (spec §8.2).
bool paused()
{
    ControlTask::Snapshot s;
    return !ControlTask::read(s) || s.state == RunState::Disabled;
}

void saveIfPaused()
{
    if (!gCfgDirty || !paused()) return;
    Preferences p;
    if (!p.begin("wifi", false)) return;
    p.putString("apName", gCfg.apName);
    p.putString("apPass", gCfg.apPass);
    p.putString("staSsid", gCfg.staSsid);
    p.putString("staPass", gCfg.staPass);
    p.putBool("keepAp", gCfg.keepAp);
    p.end();
    gCfgDirty = false;
    Serial.println("WIFI: settings saved");
}

bool configured() { return gCfg.staSsid[0] != '\0'; }

void startMdns()
{
    static bool started = false;
    WifiText::hostName(gCfg.apName, gHost, sizeof(gHost));
    if (started) MDNS.end();
    started = true;
    if (MDNS.begin(gHost)) MDNS.addService("http", "tcp", 80);
    else Serial.println("WIFI: mDNS FAILED");
}

bool startAp()
{
    // Up to 8 phones (the default is 4): as many as the page lets on (People.h).
    const bool ok = WiFi.softAP(gCfg.apName, gCfg.apPass, 1, 0, 8);
    esp_wifi_set_bandwidth(WIFI_IF_AP, WIFI_BW20);
    const esp_err_t err = esp_wifi_set_protocol(WIFI_IF_AP, kProtocols);
    if (err != ESP_OK) Serial.printf("WIFI: WiFi 6 not available (%s)\n", esp_err_to_name(err));
    if (!ok) Serial.println("WIFI: own network FAILED");
    return ok;
}

bool apWanted()
{
    return !configured() || gCfg.keepAp || gFallback || gSta == Wireless::Sta::Joining;
}
bool staWanted() { return configured() || gSta == Wireless::Sta::Joining || gScanSta; }

// Switches its own network and the station on or off as wanted.
bool applyMode()
{
    const bool ap = apWanted(), sta = staWanted();
    const wifi_mode_t want = ap && sta ? WIFI_AP_STA : ap ? WIFI_AP : sta ? WIFI_STA : WIFI_OFF;
    const wifi_mode_t now  = WiFi.getMode();
    if (want == now) return true;
    const bool apWasOn = now == WIFI_AP || now == WIFI_AP_STA;
    WiFi.mode(want);
    if (ap && !apWasOn) return startAp();
    return true;
}

void beginSta(const char *ssid, const char *pass)
{
    WiFi.disconnect(false, false);
    gReason    = 0;
    gAttemptMs = millis();
    WiFi.begin(ssid, pass[0] ? pass : nullptr);
}

const char *reasonText(uint8_t r)
{
    switch (r) {
    case WIFI_REASON_AUTH_FAIL:
    case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
    case WIFI_REASON_HANDSHAKE_TIMEOUT:
    case WIFI_REASON_802_1X_AUTH_FAILED:
    case WIFI_REASON_AUTH_EXPIRE:          return "wrong password?";
    case WIFI_REASON_NO_AP_FOUND:
    case WIFI_REASON_NO_AP_FOUND_IN_RSSI_THRESHOLD: return "not found (it only sees 2.4 GHz)";
    case WIFI_REASON_NO_AP_FOUND_W_COMPATIBLE_SECURITY:
    case WIFI_REASON_NO_AP_FOUND_IN_AUTHMODE_THRESHOLD: return "its security isn't supported";
    case 0:                                return "no answer";
    default:                               return "couldn't connect";
    }
}
bool authReason(uint8_t r)
{
    return r == WIFI_REASON_AUTH_FAIL || r == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT ||
           r == WIFI_REASON_HANDSHAKE_TIMEOUT || r == WIFI_REASON_802_1X_AUTH_FAILED;
}

void onEvent(arduino_event_id_t event, arduino_event_info_t info)
{
    if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
        gReason = info.wifi_sta_disconnected.reason;
        gReasonNo = gReasonNo + 1;
    } else if (event == ARDUINO_EVENT_WIFI_AP_STACONNECTED) {
        Serial.println("WIFI: a phone joined its own network");
    } else if (event == ARDUINO_EVENT_WIFI_AP_STADISCONNECTED) {
        Serial.printf("WIFI: a phone left its own network (reason %u)\n", info.wifi_ap_stadisconnected.reason);
    }
}

bool joined() { return WiFi.isConnected() && static_cast<uint32_t>(WiFi.localIP()) != 0; }

void stopSta()
{
    WiFi.disconnect(false, false);
    gSta = Wireless::Sta::Off;
}

// ---- Requests (web task)

void doJoin(const char *ssid, const char *pass)
{
    copy(gTrySsid, ssid, sizeof(gTrySsid));
    copy(gTryPass, pass, sizeof(gTryPass));
    gFail[0] = '\0';
    gSta     = Wireless::Sta::Joining;
    // Its own network stays on meanwhile: the page may be on it.
    if (configured() && !gCfg.keepAp) gFallback = true;
    applyMode();
    beginSta(gTrySsid, gTryPass);
    Serial.printf("WIFI: joining \"%s\"\n", gTrySsid);
}

void doForget()
{
    stopSta();
    gCfg.staSsid[0] = '\0';
    gCfg.staPass[0] = '\0';
    gCfgDirty       = true;
    gFallback       = false;
    applyMode();
    Serial.println("WIFI: network forgotten");
}

void doSetAp(const char *name, const char *pass)
{
    copy(gCfg.apName, name, sizeof(gCfg.apName));
    if (pass[0]) copy(gCfg.apPass, pass, sizeof(gCfg.apPass));
    gCfgDirty = true;
    const wifi_mode_t m = WiFi.getMode();
    if (m == WIFI_AP || m == WIFI_AP_STA) startAp();  // phones on it have to join it again
    startMdns();
    Serial.printf("WIFI: own network now \"%s\"\n", gCfg.apName);
}

void doKeepAp(bool on)
{
    gCfg.keepAp = on;
    gCfgDirty   = true;
    gFallback   = false;
    applyMode();
}

void doReset()
{
    if (gScanning) {
        WiFi.scanDelete();
        gScanning = gScanSta = false;
    }
    stopSta();
    defaults(gCfg);
    gCfgDirty = true;
    gFallback = false;
    gFail[0]  = '\0';
    applyMode();
    startAp();
    startMdns();
    Serial.printf("WIFI: back to its own network \"%s\", password %s\n", gCfg.apName, gCfg.apPass);
}

void doScan()
{
    if (gScanning) return;
    gFail[0] = '\0';
    if (!staWanted()) {
        gScanSta = true;
        applyMode();
    }
    if (gSta == Wireless::Sta::Connecting) {
        WiFi.disconnect(false, false);  // a try in progress would stop the scan
        gTryAt = millis() + kScanMs;
    }
    if (WiFi.scanNetworks(true, false, false, 120) == WIFI_SCAN_FAILED) {
        copy(gFail, "Scan failed", sizeof(gFail));
        gScanSta = false;
        applyMode();
        return;
    }
    gScanning  = true;
    gScanStart = millis();
}

void takeRequest()
{
    Request r;
    {
        Locked l;
        r            = gReq;
        gReq.what    = Req::None;
    }
    switch (r.what) {
    case Req::None:   break;
    case Req::Scan:   doScan(); break;
    case Req::Join:   doJoin(r.a, r.b); break;
    case Req::Forget: doForget(); break;
    case Req::SetAp:  doSetAp(r.a, r.b); break;
    case Req::KeepAp: doKeepAp(r.on); break;
    case Req::Reset:  doReset(); break;
    }
}

// ---- Following the station and the scan

void followScan()
{
    if (!gScanning) return;
    const int16_t n = WiFi.scanComplete();
    if (n == WIFI_SCAN_RUNNING && millis() - gScanStart < kScanMs) return;
    gNetCount = 0;
    if (n < 0) {
        copy(gFail, "Scan failed", sizeof(gFail));
    }
    for (int16_t i = 0; i < n; ++i) {
        const String ssid = WiFi.SSID(i);
        if (ssid.length() == 0 || ssid.length() > 32) continue;  // hidden
        const int8_t rssi = static_cast<int8_t>(WiFi.RSSI(i));
        int k             = 0;
        while (k < gNetCount && strcmp(gNets[k].ssid, ssid.c_str()) != 0) ++k;
        if (k < gNetCount) {  // another access point of the same network: keep the strongest
            if (rssi <= gNets[k].rssi) continue;
        } else if (gNetCount < Wireless::kMaxNets) {
            ++gNetCount;
        } else {
            // Full: replace the weakest if this one is stronger.
            int weakest = 0;
            for (int j = 1; j < gNetCount; ++j) {
                if (gNets[j].rssi < gNets[weakest].rssi) weakest = j;
            }
            if (rssi <= gNets[weakest].rssi) continue;
            k = weakest;
        }
        Wireless::Net &e = gNets[k];
        copy(e.ssid, ssid.c_str(), sizeof(e.ssid));
        e.rssi    = rssi;
        e.channel = static_cast<uint8_t>(WiFi.channel(i));
        e.secure  = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;
    }
    // Strongest first
    for (int i = 1; i < gNetCount; ++i) {
        const Wireless::Net v = gNets[i];
        int j                 = i - 1;
        while (j >= 0 && gNets[j].rssi < v.rssi) {
            gNets[j + 1] = gNets[j];
            --j;
        }
        gNets[j + 1] = v;
    }
    WiFi.scanDelete();
    gScanning = false;
    gScanSta  = false;
    applyMode();
}

void followSta()
{
    const uint32_t now = millis();
    switch (gSta) {
    case Wireless::Sta::Off: break;
    case Wireless::Sta::Joining: {
        if (joined()) {
            copy(gCfg.staSsid, gTrySsid, sizeof(gCfg.staSsid));
            copy(gCfg.staPass, gTryPass, sizeof(gCfg.staPass));
            gCfgDirty = true;
            gSta      = Wireless::Sta::Joined;
            gRssiAt   = 0;
            Serial.printf("WIFI: joined \"%s\", %s\n", gCfg.staSsid, WiFi.localIP().toString().c_str());
            break;
        }
        const uint8_t r = gReason;
        if (!authReason(r) && now - gAttemptMs < kJoinMs) break;
        snprintf(gFail, sizeof(gFail), "Couldn't join: %s", reasonText(r));
        Serial.printf("WIFI: \"%s\": %s (reason %u)\n", gTrySsid, reasonText(r), r);
        gTryPass[0] = '\0';
        if (configured()) {  // back to the saved one
            gSta = Wireless::Sta::Connecting;
            beginSta(gCfg.staSsid, gCfg.staPass);
            gDownSince = now;
            gTryAt     = now + kRetryFastMs;
        } else {
            stopSta();
            applyMode();
        }
        break;
    }
    case Wireless::Sta::Connecting:
        if (joined()) {
            gSta    = Wireless::Sta::Joined;
            gRssiAt = 0;
            Serial.printf("WIFI: joined \"%s\", %s\n", gCfg.staSsid, WiFi.localIP().toString().c_str());
            break;
        }
        if (!gScanning && static_cast<int32_t>(now - gTryAt) >= 0 && now - gAttemptMs >= kAttemptMs) {
            // Each try takes its own network off its channel for seconds, and a phone on it can
            // drop off: not while there is one. It goes on once the phone has left.
            if (WiFi.softAPgetStationNum() > 0) {
                gTryAt = now + kRetryFastMs;
                break;
            }
            beginSta(gCfg.staSsid, gCfg.staPass);
            gTryAt = now + (now - gDownSince < kFastFor ? kRetryFastMs : kRetrySlowMs);
        }
        break;
    case Wireless::Sta::Joined:
        if (!joined()) {
            gSta       = Wireless::Sta::Connecting;
            gDownSince = now;
            gTryAt     = now + 2000;
            gAttemptMs = 0;
            Serial.printf("WIFI: lost \"%s\" (reason %u)\n", gCfg.staSsid, gReason);
        } else if (now - gRssiAt >= kRssiEveryMs) {
            gRssiAt = now;
            gRssi   = WiFi.RSSI();
        }
        break;
    }

    // Its own network as a fallback when it is meant to be off.
    if (configured() && !gCfg.keepAp) {
        if (gSta != Wireless::Sta::Joined && !gFallback && now - gDownSince > kFallbackMs) {
            gFallback = true;
            Serial.println("WIFI: no network for 30 s: own network on");
        } else if (gSta == Wireless::Sta::Joined && gFallback && WiFi.softAPgetStationNum() == 0) {
            gFallback = false;
        }
    }
    applyMode();
}

void publish()
{
    Wireless::Status s;
    memset(&s, 0, sizeof(s));
    const wifi_mode_t m = WiFi.getMode();
    s.apOn              = m == WIFI_AP || m == WIFI_AP_STA;
    copy(s.apName, gCfg.apName, sizeof(s.apName));
    copy(s.apPass, gCfg.apPass, sizeof(s.apPass));
    s.apClients = s.apOn ? WiFi.softAPgetStationNum() : 0;
    s.keepAp    = gCfg.keepAp;
    s.sta       = gSta;
    copy(s.staSsid, gSta == Wireless::Sta::Joining ? gTrySsid : gCfg.staSsid, sizeof(s.staSsid));
    if (gSta == Wireless::Sta::Joined) {
        s.staIp = static_cast<uint32_t>(WiFi.localIP());
        s.rssi  = gRssi;
    }
    copy(s.host, gHost, sizeof(s.host));
    copy(s.fail, gFail, sizeof(s.fail));
    s.scanning = gScanning;
    s.netCount = gNetCount;
    memcpy(s.nets, gNets, sizeof(gNets));
    Locked l;
    if (memcmp(&s, &gStatus, offsetof(Wireless::Status, version)) != 0) {
        s.version = gStatus.version + 1;
        memcpy(&gStatus, &s, sizeof(s));
    }
}

const char *queue(const Request &r)
{
    Locked l;
    if (gReq.what != Req::None && gReq.what != r.what) return "Busy: try again";
    gReq = r;
    return nullptr;
}

}  // namespace

bool Wireless::start()
{
    gLock = xSemaphoreCreateMutex();
    memset(&gStatus, 0, sizeof(gStatus));
    memset(&gReq, 0, sizeof(gReq));
    load();
    WifiText::hostName(gCfg.apName, gHost, sizeof(gHost));
    WiFi.persistent(false);
    WiFi.onEvent(onEvent);
    WiFi.setHostname(gHost);
    WiFi.setAutoReconnect(false);  // poll() retries, at its own pace
    gDownSince = millis();
    if (configured()) gSta = Sta::Connecting;
    const bool ap = apWanted();
    WiFi.mode(ap && configured() ? WIFI_AP_STA : ap ? WIFI_AP : WIFI_STA);
    const bool ok = !ap || startAp();
    if (configured()) {
        beginSta(gCfg.staSsid, gCfg.staPass);
        gTryAt = millis() + kRetryFastMs;
    }
    startMdns();
    publish();
    return ok;
}

void Wireless::poll()
{
    takeRequest();
    followScan();
    followSta();
    saveIfPaused();
    publish();
}

void Wireless::read(Status &out)
{
    Locked l;
    memcpy(&out, &gStatus, sizeof(out));
}

uint32_t Wireless::version() { return gStatus.version; }

const char *Wireless::scan()
{
    Request r = {};
    r.what    = Req::Scan;
    return queue(r);
}

const char *Wireless::join(const char *ssid, const char *pass)
{
    if (!WifiText::joinSsidOk(ssid)) return "Network name: 1 to 32 characters";
    if (!WifiText::joinPassOk(pass)) return "Password: 8 to 63 characters (or none)";
    Request r = {};
    r.what    = Req::Join;
    copy(r.a, ssid, sizeof(r.a));
    copy(r.b, pass, sizeof(r.b));
    return queue(r);
}

const char *Wireless::forget()
{
    Request r = {};
    r.what    = Req::Forget;
    return queue(r);
}

const char *Wireless::setAp(const char *name, const char *pass)
{
    if (!WifiText::apNameOk(name)) return "Name: 1 to 32 letters, digits or signs";
    if (pass[0] && !WifiText::apPassOk(pass)) return "Password: 8 to 63 letters, digits or signs";
    Request r = {};
    r.what    = Req::SetAp;
    copy(r.a, name, sizeof(r.a));
    copy(r.b, pass, sizeof(r.b));
    return queue(r);
}

const char *Wireless::setKeepAp(bool on)
{
    if (!on) {
        Status s;
        read(s);
        if (s.sta != Sta::Joined) return "Join a network first";
    }
    Request r = {};
    r.what    = Req::KeepAp;
    r.on      = on;
    return queue(r);
}

void Wireless::resetToAp()
{
    Locked l;
    memset(&gReq, 0, sizeof(gReq));
    gReq.what = Req::Reset;  // wins over anything waiting
}

void Wireless::print()
{
    Status s;
    read(s);
    uint8_t proto = 0;
    esp_wifi_get_protocol(WIFI_IF_AP, &proto);
    static const char *const kSta[] = {"off", "joining", "connecting", "joined"};
    Serial.printf("WIFI: own network \"%s\" %s, password %s, WiFi %d, %u connected, http://192.168.4.1/\n",
                  s.apName, s.apOn ? "on" : "off", s.apPass, proto & WIFI_PROTOCOL_11AX ? 6 : 4, s.apClients);
    Serial.printf("WIFI: joins \"%s\": %s", s.staSsid, kSta[static_cast<int>(s.sta)]);
    if (s.sta == Sta::Joined) {
        Serial.printf(", %u.%u.%u.%u, %d dBm", static_cast<unsigned>(s.staIp & 0xFF), static_cast<unsigned>((s.staIp >> 8) & 0xFF),
                      static_cast<unsigned>((s.staIp >> 16) & 0xFF), static_cast<unsigned>(s.staIp >> 24), s.rssi);
    }
    Serial.printf("; keep own network on: %s; http://%s.local/%s%s\n", s.keepAp ? "yes" : "no", s.host,
                  s.fail[0] ? "; " : "", s.fail);
}
