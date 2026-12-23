#include "app/WebInterface.h"

#include <Arduino.h>
#include <DNSServer.h>
#include <WiFi.h>
#include <esp_http_server.h>
#include <esp_wifi.h>
#include <freertos/semphr.h>
#include <lwip/sockets.h>
#include <new>
#include <stdarg.h>
#include <stdlib.h>
#include <string.h>

#include "BuildInfo.h"
#include "Config.h"
#include "WebNewHtml.h"
#include "WebPadsJson.h"
#include "WebPortalHtml.h"
#include "app/DriverUpdate.h"
#include "app/Ota.h"
#include "app/Settings.h"
#include "app/Telemetry.h"
#include "app/Wireless.h"
#include "can/CanBus.h"
#include "can/DriverConfig.h"
#include "can/MinifocProtocol.h"
#include "control/ControlTask.h"
#include "control/SafetyGate.h"
#include "util/Battery.h"
#include "util/WifiText.h"

namespace {

constexpr uint32_t kTelemetryMs = 100;
constexpr uint32_t kTrialMs     = 10000;  // new firmware is kept after running this long with the page up
constexpr float kDeg            = 57.29578f;
constexpr int kMaxSockets       = 10;     // lwIP has 16: 3 are the server's own, the rest is room for mDNS and DNS
constexpr uint32_t kSendMs      = 1000;   // longest one message to a page may hold up the server
constexpr uint32_t kStalledMs   = 3000;   // a page that has taken nothing for this long is gone: closed

httpd_handle_t gServer = nullptr;
DNSServer gDns;
volatile bool gWorkQueued = false;
volatile bool gSettingsChanged = false;
volatile bool gOwnerReset      = false;  // console `owner reset`, done in the server task

// Appends to a fixed buffer; what doesn't fit is cut (and the page ignores it).
struct Text {
    char *p;
    size_t size, n = 0;
    Text(char *buf, size_t s) : p(buf), size(s) { p[0] = '\0'; }
    void add(const char *fmt, ...) __attribute__((format(printf, 2, 3)))
    {
        va_list a;
        va_start(a, fmt);
        const int w = vsnprintf(p + n, size - n, fmt, a);
        va_end(a);
        if (w > 0) n = n + w < size ? n + w : size - 1;
    }
};

char gBuf[6144];  // HTTP server task only (and `web json`, a debugging aid)

// A string for JSON, escaped (see WifiText::jsonEscape).
struct Esc {
    char s[200];
    explicit Esc(const char *in) { WifiText::jsonEscape(in, s, sizeof(s)); }
};

void infoJson(Text &t)
{
    Wireless::Status w;
    Wireless::read(w);
    t.add("{\"type\":\"info\",\"name\":\"%s\",\"hostname\":\"%s.local\",\"suffix\":\"\","
          "\"apPassword\":\"%s\",\"fw\":\"%s\",\"build\":\"git %s\",\"psram\":true}",
          Esc(w.apName).s, w.host, Esc(w.apPass).s, FW_VERSION, FW_GIT_REV);
}

// Wi-Fi: its own network, the one it joins, the last scan. Never the joined
// network's password.
void wifiJson(Text &t)
{
    static Wireless::Status w;  // HTTP server task only; 800 bytes
    Wireless::read(w);
    static const char *const kSta[] = {"off", "joining", "connecting", "joined"};
    const uint32_t ip = w.staIp;
    t.add("{\"type\":\"wifi\",\"ap\":{\"on\":%s,\"name\":\"%s\",\"ip\":\"192.168.4.1\",\"clients\":%u},"
          "\"keepAp\":%s,\"sta\":{\"state\":\"%s\",\"ssid\":\"%s\",\"ip\":\"%u.%u.%u.%u\",\"rssi\":%d},"
          "\"host\":\"%s.local\",\"fail\":\"%s\",\"scan\":{\"busy\":%s,\"nets\":[",
          w.apOn ? "true" : "false", Esc(w.apName).s, w.apClients, w.keepAp ? "true" : "false",
          kSta[static_cast<int>(w.sta)], Esc(w.staSsid).s, static_cast<unsigned>(ip & 0xFF),
          static_cast<unsigned>((ip >> 8) & 0xFF), static_cast<unsigned>((ip >> 16) & 0xFF),
          static_cast<unsigned>(ip >> 24), w.rssi, w.host, Esc(w.fail).s, w.scanning ? "true" : "false");
    for (int i = 0; i < w.netCount; ++i) {
        const Wireless::Net &n = w.nets[i];
        t.add("%s{\"ssid\":\"%s\",\"rssi\":%d,\"ch\":%u,\"secure\":%s}", i ? "," : "", Esc(n.ssid).s, n.rssi,
              n.channel, n.secure ? "true" : "false");
    }
    t.add("]}}");
}

void schemaJson(Text &t)
{
    t.add("{\"type\":\"schema\",\"params\":[");
    for (int i = 0; i < P_COUNT; ++i) {
        const BalanceParamDef &d = kBalanceParams[i];
        t.add("%s{\"key\":\"%s\",\"label\":\"%s\",\"group\":\"%s\",\"min\":%g,\"max\":%g,\"step\":%g,"
              "\"default\":%g,\"hardMin\":%g,\"hardMax\":%g,\"help\":\"%s\"}",
              i ? "," : "", d.key, d.label, d.group, d.min, d.max, d.step, d.def,
              d.hardMin, d.hardMax, d.help);
    }
    t.add("]}");
}

// The speed curve (SpeedCurve.h) as the page keeps it: seconds, percent.
void curveJson(Text &t, const SpeedCurve &c)
{
    t.add("\"curve\":{\"on\":%s,\"t\":%.2f,\"ex\":%u,\"adv\":%s,\"pts\":[", c.on ? "true" : "false", c.time * 0.01,
          c.expo, c.adv ? "true" : "false");
    for (int i = 0; i < c.count; ++i) t.add("%s[%u,%u]", i ? "," : "", c.pts[i][0], c.pts[i][1]);
    t.add("]}");
}

// The settings in use, the slider limits and the tune profiles (names, which
// are defaults, the one in use; spec §8.1, Tune profiles).
void settingsJson(Text &t, const ControlTask::Snapshot &s)
{
    const ProfileList &pl = Settings::profiles();
    // Without a control task (no IMU): the profile's
    const SpeedCurve &c = ControlTask::running() ? ControlTask::curve() : pl.current().c;
    t.add("{\"type\":\"settings\",\"values\":{");
    for (int i = 0; i < P_COUNT; ++i) t.add("%s\"%s\":%g", i ? "," : "", kBalanceParams[i].key, s.target.v[i]);
    const BalanceLimits &l = ControlTask::limits();
    t.add("},\"limits\":{");
    for (int i = 0; i < P_COUNT; ++i) t.add("%s\"%s\":[%g,%g]", i ? "," : "", kBalanceParams[i].key, l.lo[i], l.hi[i]);
    t.add("},");
    curveJson(t, c);
    t.add(",\"dirty\":%s,\"profile\":\"%s\",\"profiles\":[", Settings::balanceDirty(s.target, c, l) ? "true" : "false",
          Esc(pl.current().name).s);
    for (int i = 0; i < pl.count(); ++i) {
        t.add("%s{\"name\":\"%s\",\"def\":%s}", i ? "," : "", Esc(pl.at(i).name).s, pl.at(i).def ? "true" : "false");
    }
    t.add("]}");
}

// Every profile's values, for Export (sent on request: a page asks for it).
void profileValuesJson(Text &t)
{
    const ProfileList &pl = Settings::profiles();
    t.add("{\"type\":\"profileValues\",\"profiles\":[");
    for (int i = 0; i < pl.count(); ++i) {
        t.add("%s{\"name\":\"%s\",\"def\":%s,\"values\":{", i ? "," : "", Esc(pl.at(i).name).s,
              pl.at(i).def ? "true" : "false");
        for (int k = 0; k < P_COUNT; ++k) t.add("%s\"%s\":%g", k ? "," : "", kBalanceParams[k].key, pl.at(i).p.v[k]);
        t.add("},");
        curveJson(t, pl.at(i).c);
        t.add("}");
    }
    t.add("]}");
}

// Gyro offsets in use and stored, deg/s.
void gyroJson(Text &t, const ControlTask::Snapshot &s)
{
    const ControlTask::GyroZeroStatus &z = s.gyroZero;
    const Vec3 k = Settings::gyroBias() * kDeg;
    t.add("{\"type\":\"gyro\",\"busy\":%s,\"off\":[%.3f,%.3f,%.3f],\"noise\":%.3f,\"saved\":",
          z.state == GyroZeroState::Busy ? "true" : "false", s.est.bias[0] * kDeg, s.est.bias[1] * kDeg,
          s.est.bias[2] * kDeg, z.noise * kDeg);
    if (Settings::hasGyroBias()) t.add("[%.3f,%.3f,%.3f]}", k.x, k.y, k.z);
    else t.add("null}");
}

void telemetryJson(Text &t, const ControlTask::Snapshot &s, bool running)
{
    static const char *const kLink[] = {"OFFLINE", "IDLE", "START..", "RUN", "FAULT"};
    const bool drivers = s.link[0].state == LinkState::Running && s.link[1].state == LinkState::Running;
    const char *state  = !running || (s.gate & SafetyGate::kImuStale) ? "imu-stall"
                         : s.state == RunState::Active  ? "balancing"
                         : !drivers                     ? "motors-off"
                         : s.state == RunState::Waiting ? "waiting"
                         : s.state == RunState::Tripped ? "tipped"
                                                        : "paused";
    const bool paused  = s.state != RunState::Active && s.state != RunState::Waiting;
    const float tilt = s.est.theta * kDeg, sp = s.thetaRef * kDeg;
    // Supply voltage as the drivers measure it: the mean of those that answer.
    float volts[2], sum = 0.0f;
    int heard = 0;
    uint8_t flags = 0;
    for (int i = 0; i < 2; ++i) {
        const DriverLink &l = s.link[i];
        volts[i] = l.state == LinkState::Offline ? 0.0f : l.supplyMv * 1e-3f;
        if (volts[i] < 1.0f) continue;
        sum += volts[i];
        flags |= l.flags;
        ++heard;
    }
    const float batt = heard ? sum / heard : 0.0f;
    // Control loop rate: wake-ups by INT1 since the last message (100 ms
    // apart); kept over a shorter gap (`web json` in between).
    static uint32_t lastCycles = 0;
    static int64_t lastUs      = 0;
    static float hz            = 0.0f;
    const float gapS = (s.tUs - lastUs) * 1e-6f;
    if (gapS >= 0.05f) {
        hz         = lastUs ? (s.imu.cycles - lastCycles) / gapS : 0.0f;
        lastCycles = s.imu.cycles;
        lastUs     = s.tUs;
    }
    // The battery as the drivers are set up for it: from the first that says.
    const bool first = !isnan(s.link[0].cfg.param[DriverConfig::Battery]);
    const DriverConfig &cfg = s.link[first ? 0 : 1].cfg;
    const int type  = isnan(cfg.param[DriverConfig::Battery]) ? -1 : static_cast<int>(cfg.param[DriverConfig::Battery]);
    const int cells = isnan(cfg.param[DriverConfig::Cells]) ? 0 : static_cast<int>(cfg.param[DriverConfig::Cells]);
    // Only what the page (or a test's results file) reads: keep it that way.
    t.add("{\"type\":\"telemetry\",\"t\":%lu,\"state\":\"%s\",\"paused\":%s,\"tilt\":%.2f,\"rate\":%.2f,"
          "\"sp\":%.2f,\"dev\":%.2f,\"wheel\":%.2f,\"wl\":%.2f,\"wr\":%.2f,\"yaw\":%.2f,"
          "\"lqr\":%.3f,\"cl\":%.3f,\"cr\":%.3f,\"ml\":%.3f,\"mr\":%.3f,\"perr\":%.3f,\"vref\":%.2f,"
          "\"hdg\":%.2f,\"dist\":%.3f,\"yref\":%.2f,\"ycur\":%.3f,\"pitch\":%.2f,",
          static_cast<unsigned long>(millis()), state, paused ? "true" : "false", tilt,
          s.est.thetaDot * kDeg, sp, tilt - sp, s.phiDot, s.link[0].velocity, s.link[1].velocity,
          s.est.psiDot * kDeg, s.iCmd[0] + s.iCmd[1], s.iCmd[0], s.iCmd[1], s.link[0].iq, s.link[1].iq,
          s.phi - s.phiRef, s.speedRef, s.est.psi * kDeg, s.phi * kWheelRadiusM, s.turnRef * kDeg, 0.5f * (s.iCmd[1] - s.iCmd[0]),
          s.est.lambda * kDeg);
    t.add("\"gx\":%.2f,\"gy\":%.2f,\"gz\":%.2f,\"ax\":%.3f,\"ay\":%.3f,\"az\":%.3f,\"hz\":%.0f,"
          "\"batt\":%.2f,\"battL\":%.2f,\"battR\":%.2f,\"battKnown\":%s,"
          "\"battPct\":%d,\"battType\":%d,\"battCells\":%d,\"battFlags\":%u,"
          "\"battLevel\":\"%s\",\"gate\":%u,\"trip\":%u,\"drv\":[",
          s.gyro[0] * kDeg, s.gyro[1] * kDeg, s.gyro[2] * kDeg, s.accel[0], s.accel[1], s.accel[2], hz,
          batt, volts[0], volts[1], heard ? "true" : "false", Battery::percent(type, cells, batt),
          type, cells, flags & 0x70u, battLevelName(s.batt), s.gate, s.tripGate);
    for (int i = 0; i < 2; ++i) {
        const DriverLink &l = s.link[i];
        t.add("%s{\"link\":\"%s\",\"flags\":%u,\"iq\":%.3f,\"id\":%.3f}", i ? "," : "",
              kLink[static_cast<int>(l.state)], l.flags, l.iq, l.id);
    }
    static const char *const kCap[] = {"idle", "armed", "recording", "done"};
    const Telemetry::CaptureStatus c = Telemetry::captureStatus();
    t.add("],\"cap\":{\"state\":\"%s\",\"n\":%lu,\"max\":%lu,\"hz\":960}", kCap[static_cast<int>(c.state)],
          static_cast<unsigned long>(c.n), static_cast<unsigned long>(c.max));
    // Timing (spec §8.2 rule 5) and the counters a test needs, all since start
    // except the maxima (timingReset).
    t.add(",\"tm\":{\"cyc\":%u,\"cycMax\":%u,\"lat\":%u,\"latMax\":%u,\"gapMax\":%u,\"longGaps\":%lu,"
          "\"cycles\":%lu,\"intTimeouts\":%lu,\"overruns\":%lu,\"late\":%lu,\"spiErrors\":%lu,"
          "\"dtGlitches\":%lu,\"sendFail\":%lu,\"dropped\":%lu",
          s.cycleUs, s.cycleMaxUs, s.latencyUs, s.latencyMaxUs, s.gapMaxUs, static_cast<unsigned long>(s.longGaps),
          static_cast<unsigned long>(s.imu.cycles), static_cast<unsigned long>(s.imu.intTimeouts),
          static_cast<unsigned long>(s.imu.overruns), static_cast<unsigned long>(s.imu.late),
          static_cast<unsigned long>(s.imu.spiErrors), static_cast<unsigned long>(s.imu.dtGlitches),
          static_cast<unsigned long>(s.sendFail), static_cast<unsigned long>(s.telemetryDropped));
    // Where the cycle time goes since timingReset: mean and max per part, us.
    const ControlTask::CycleParts &p = s.parts;
    t.add(",\"parts\":{\"n\":%lu", static_cast<unsigned long>(p.n));
    for (int i = 0; i < ControlTask::kPartCount; ++i) {
        const double mean = p.n > 0 ? static_cast<double>(p.sum[i]) / p.n : 0.0;
        t.add(",\"%s\":[%.1f,%u]", ControlTask::cyclePartName(i), mean, p.max[i]);
    }
    t.add("}}}");  // parts, tm, the message
}

// A number, or null if not known.
void addNum(Text &t, const char *key, float v)
{
    if (isfinite(v)) t.add(",\"%s\":%g", key, v);
    else t.add(",\"%s\":null", key);
}

// Everything the Drivers tab shows.
void driversJson(Text &t, const ControlTask::Snapshot &s)
{
    static const char *const kKey[DriverConfig::ParamCount] = {"cells", "batt", "pp", "r", "l", "kv", "lim",
                                                               "p", "i", "tf", "cog", "hz"};
    t.add("{\"type\":\"drivers\",\"drv\":[");
    for (int n = 0; n < 2; ++n) {
        const DriverLink &l   = s.link[n];
        const DriverConfig &c = l.cfg;
        const auto num = [](bool known, int v) { return known ? static_cast<float>(v) : NAN; };
        t.add("%s{\"node\":%u,\"link\":\"%s\",\"fw\":\"%u.%u.%u\",\"proto\":%u,\"name\":\"%s\",\"sn\":\"",
              n ? "," : "", l.node, linkStateName(l.state), l.fw[0], l.fw[1], l.fw[2], l.infoOk ? l.protocol : 0,
              c.name);
        if (c.knows(DriverConfig::Serial1) && c.knows(DriverConfig::Serial2)) {
            for (const uint8_t b : c.serial) t.add("%02X", b);
        }
        t.add("\",\"flags\":%u,\"errs\":%lu,\"err\":%u", l.flags, static_cast<unsigned long>(l.errorCount),
              l.lastError);
        const bool on = l.state != LinkState::Offline;
        addNum(t, "rev", num(c.knows(DriverConfig::Board), c.hwRev));
        addNum(t, "cfg", num(c.knows(DriverConfig::Flags), c.flags));
        addNum(t, "v", on ? l.supplyMv * 1e-3f : NAN);
        addNum(t, "a", on && l.inputMa != INT16_MIN ? l.inputMa * 1e-3f : NAN);
        addNum(t, "iq", on ? l.iq : NAN);
        addNum(t, "w", on ? l.velocity : NAN);
        for (int i = 0; i < DriverConfig::ParamCount; ++i) addNum(t, kKey[i], c.param[i]);
        t.add(",\"caps\":%lu,\"board\":%u,\"kb\":%u,\"bl\":%u,\"inbl\":%s,\"cog_\":[%u,%u,%u,%u,%u,%u,%u,%u],"
              "\"mid\":[%u,%u],\"op\":[%u,%u,%u]}",
              static_cast<unsigned long>(c.caps), c.boardId, l.imageKb, l.bootloader, l.inBootloader() ? "true" : "false",
              c.cogState, c.cogProgress, c.cogFlags, c.cogPeak, c.cogFriction, c.cogCoverage, c.cogAgreement,
              c.cogError, c.midStep, c.midProgress, c.opCount, c.op, c.opStatus);
    }
    const DriverUpdate::Status u = DriverUpdate::status();
    t.add("],\"heard\":%u,\"upd\":{\"node\":%u,\"busy\":%s,\"ok\":%s,\"pct\":%u,\"text\":\"%s\"}}", s.heard, u.node,
          u.busy ? "true" : "false", u.ok ? "true" : "false", u.percent, u.text);
}

const char *valueOf(const char *msg, const char *key);
bool isString(const char *v, const char *want);
bool isTrue(const char *msg, const char *key);

// One open page (its session context, freed by the server when it closes).
//
// A phone that drops off the Wi-Fi leaves its connection open, and lwIP keeps
// trying it for minutes. Sends to it block once its buffer is full, in the one
// task that answers everybody: with nothing done about it, the phone's internet
// check ("Checking for internet access...") and the page wait too, also after it
// is back, and so does Pause from another phone. So live messages only go to a
// page with room for them, and one that stops taking them is closed (the page
// connects again by itself).
struct Client {
    uint32_t okAt;  // last time it had room
    bool closing;
    int8_t dev;     // its device (People.h) once it has said hello, else -1: it may only watch
    bool greeted;   // has had the settings list and the rest (greetNew)
};

Client *clientOf(int fd) { return static_cast<Client *>(httpd_sess_get_ctx(gServer, fd)); }

// A connection's Client, made on first need: by greetNew (web task, every
// 100 ms) or by the page's hello (server task), whichever comes first. The
// page says hello the moment it connects; before 0.11.0 a hello that beat
// greetNew was dropped, leaving the page with no device (everything refused)
// and its old view of who owns.
SemaphoreHandle_t gClientLock = nullptr;
volatile bool gCaptureSending = false;  // a recording is being sent (captureTask)

Client *ensureClient(int fd)
{
    if (gClientLock == nullptr) return nullptr;
    xSemaphoreTake(gClientLock, portMAX_DELAY);
    Client *c = clientOf(fd);
    if (c == nullptr && (c = new (std::nothrow) Client{millis(), false, -1, false}) != nullptr) {
        httpd_sess_set_ctx(gServer, fd, c, [](void *p) {  // the connection has closed (server task)
            auto *gone = static_cast<Client *>(p);
            if (gone->dev >= 0) Settings::people().closed(gone->dev, millis());
            delete gone;
        });
    }
    xSemaphoreGive(gClientLock);
    return c;
}

void closeClient(int fd, Client *c, const char *why)
{
    if (c != nullptr) {
        if (c->closing) return;
        c->closing = true;
    }
    Serial.printf("WEB: page closed (%s)\n", why);
    httpd_sess_trigger_close(gServer, fd);
}

bool hasRoom(int fd)
{
    fd_set w;
    FD_ZERO(&w);
    FD_SET(fd, &w);
    timeval now = {};
    return select(fd + 1, nullptr, &w, nullptr, &now) > 0;
}

/** False: it didn't get through, and the connection is being closed. */
bool sendTo(int fd, const Text &t)
{
    httpd_ws_frame_t f = {};
    f.final   = true;
    f.type    = HTTPD_WS_TYPE_TEXT;
    f.payload = reinterpret_cast<uint8_t *>(t.p);
    f.len     = t.n;
    const uint32_t t0   = millis();
    const esp_err_t err = httpd_ws_send_frame_async(gServer, fd, &f);
    // Timed out: part of the message may be missing, so the connection is no use any more.
    if (err == ESP_OK && millis() - t0 < kSendMs) return true;
    closeClient(fd, clientOf(fd), "not answering");
    return false;
}

// live: sent again soon anyway, so a page without room for it goes without.
void sendAll(const Text &t, bool live = false)
{
    int fds[kMaxSockets];
    size_t n = kMaxSockets;
    if (httpd_get_client_list(gServer, &n, fds) != ESP_OK) return;
    for (size_t i = 0; i < n; ++i) {
        const int fd = fds[i];
        if (httpd_ws_get_fd_info(gServer, fd) != HTTPD_WS_CLIENT_WEBSOCKET) continue;
        Client *c = clientOf(fd);
        if (c == nullptr || c->closing) continue;  // not greeted yet, or on its way out
        if (hasRoom(fd)) {
            c->okAt = millis();
        } else if (millis() - c->okAt > kStalledMs) {
            closeClient(fd, c, "gone");
            continue;
        } else if (live) {
            continue;
        }
        sendTo(fd, t);
    }
}

// The page builds its sliders from the settings list, so every new client gets
// it first. The session context marks who has had it; the server clears it
// when the connection closes.
void greetNew(const ControlTask::Snapshot &s)
{
    int fds[kMaxSockets];
    size_t n = kMaxSockets;
    if (httpd_get_client_list(gServer, &n, fds) != ESP_OK) return;
    for (size_t i = 0; i < n; ++i) {
        const int fd = fds[i];
        if (httpd_ws_get_fd_info(gServer, fd) != HTTPD_WS_CLIENT_WEBSOCKET) continue;
        const Client *known = clientOf(fd);
        if (known != nullptr && known->greeted) continue;
        Client *c = ensureClient(fd);
        if (c == nullptr || c->greeted) continue;
        c->greeted = true;
        timeval limit = {};
        limit.tv_sec  = kSendMs / 1000;
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &limit, sizeof(limit));
        bool ok = true;
        { Text t(gBuf, sizeof(gBuf)); infoJson(t); ok = sendTo(fd, t); }
        if (ok) { Text t(gBuf, sizeof(gBuf)); schemaJson(t); ok = sendTo(fd, t); }
        if (ok) { Text t(gBuf, sizeof(gBuf)); settingsJson(t, s); ok = sendTo(fd, t); }
        if (ok) { Text t(gBuf, sizeof(gBuf)); gyroJson(t, s); ok = sendTo(fd, t); }
        if (ok) { Text t(gBuf, sizeof(gBuf)); wifiJson(t); sendTo(fd, t); }
    }
}

void notice(const char *text, bool ok)
{
    char buf[160];
    Text t(buf, sizeof(buf));
    t.add("{\"type\":\"notice\",\"text\":\"%s\",\"ok\":%s}", text, ok ? "true" : "false");
    sendAll(t);
}

// To one page only (a refusal, a wrong password).
void noticeTo(int fd, const char *text, bool ok)
{
    char buf[160];
    Text t(buf, sizeof(buf));
    t.add("{\"type\":\"notice\",\"text\":\"%s\",\"ok\":%s}", text, ok ? "true" : "false");
    sendTo(fd, t);
}

// ---- Several people (People.h; spec §8.1, Several people)

const char *kindName(uint8_t k) { return k == People::Phone ? "phone" : k == People::Handheld ? "handheld" : "pc"; }

// What this device sees: everyone by number and name (never their ids), who
// owns, drives and tunes, a question waiting, and what it needs to sign in.
void peopleJson(Text &t, int d)
{
    const People &pp = Settings::people();
    const uint32_t now = millis();
    const auto num = [&pp](int i) { return i >= 0 ? pp.device(i).num : 0; };
    char salt[33], nonce[33];
    People::toHex(pp.stored().salt, 16, salt);
    People::toHex(pp.device(d).nonce, 16, nonce);
    t.add("{\"type\":\"people\",\"me\":%u,\"owner\":%u,\"gone\":%ld,\"driver\":%u,\"tuner\":%u,"
          "\"ask\":%u,\"askWhat\":\"%s\",\"pw\":%s,\"salt\":\"%s\",\"nonce\":\"%s\",\"lock\":%lu,\"list\":[",
          num(d), num(pp.owner()), static_cast<long>(pp.ownerGoneMs(now)), num(pp.driver()), num(pp.tuner()), num(pp.askDev()),
          pp.askWhat() == People::Ask::Tune ? "tune" : "drive", pp.hasPassword() ? "true" : "false", salt, nonce,
          static_cast<unsigned long>(pp.lockLeftMs(now)));
    bool first = true;
    for (int i = 0; i < People::kMaxDevices; ++i) {
        if (!pp.listed(i)) continue;
        t.add("%s{\"n\":%u,\"name\":\"%s\",\"kind\":\"%s\"}", first ? "" : ",", pp.device(i).num, Esc(pp.device(i).name).s,
              kindName(pp.device(i).kind));
        first = false;
    }
    t.add("]");
    if (d == pp.owner()) {  // the remembered devices, for the Owner card
        t.add(",\"remembered\":[");
        for (int i = 0; i < pp.stored().n; ++i) {
            t.add("%s{\"name\":\"%s\",\"me\":%s}", i ? "," : "", Esc(pp.stored().r[i].name).s,
                  pp.device(d).remembered == i ? "true" : "false");
        }
        t.add("]");
    }
    t.add("}");
}

// Every page that has said hello gets its own view.
void sendPeople()
{
    int fds[kMaxSockets];
    size_t n = kMaxSockets;
    if (httpd_get_client_list(gServer, &n, fds) != ESP_OK) return;
    for (size_t i = 0; i < n; ++i) {
        if (httpd_ws_get_fd_info(gServer, fds[i]) != HTTPD_WS_CLIENT_WEBSOCKET) continue;
        const Client *c = clientOf(fds[i]);
        if (c == nullptr || c->closing || c->dev < 0) continue;
        Text t(gBuf, sizeof(gBuf));
        peopleJson(t, c->dev);
        sendTo(fds[i], t);
    }
}

// {"cmd":"hello","id","name","kind","key"}: the page says who it is (first
// thing on every connection). No room: it's told, and closed.
void hello(int fd, Client *c, const char *msg)
{
    if (c == nullptr) c = ensureClient(fd);  // it spoke before greetNew saw it
    if (c == nullptr) return;
    char id[40] = "", name[64] = "", key[40] = "";
    WifiText::jsonString(msg, "id", id, sizeof(id));
    WifiText::jsonString(msg, "name", name, sizeof(name));
    WifiText::jsonString(msg, "key", key, sizeof(key));
    const char *k = valueOf(msg, "kind");
    const uint8_t kind = isString(k, "phone") ? People::Phone : isString(k, "handheld") ? People::Handheld : People::Pc;
    People &pp = Settings::people();
    if (c->dev >= 0 && c->dev == pp.byId(id)) {  // the same again (the page asks when it hears nothing): just answer
        Text t(gBuf, sizeof(gBuf));
        peopleJson(t, c->dev);
        sendTo(fd, t);
        return;
    }
    if (c->dev >= 0) pp.closed(c->dev, millis());  // said hello twice, as another device
    c->dev = static_cast<int8_t>(pp.hello(id, name, kind, key, millis()));
    if (c->dev < 0) {
        Text t(gBuf, sizeof(gBuf));
        t.add("{\"type\":\"people\",\"full\":true,\"max\":%d}", People::kMaxDevices);
        sendTo(fd, t);
        closeClient(fd, c, "full");
    }
}

// {"cmd":"people","op":...}: asking, answering, giving, signing in.
void peopleCommand(int fd, int dev, const char *msg)
{
    People &pp = Settings::people();
    const char *op = valueOf(msg, "op"), *w = valueOf(msg, "what");
    const People::Ask what = isString(w, "drive") ? People::Ask::Drive : isString(w, "tune") ? People::Ask::Tune : People::Ask::None;
    const char *nv = valueOf(msg, "n");
    const int n    = nv ? atoi(nv) : -1;
    char text[80] = "", key[33] = "";
    const char *why = nullptr;
    if (isString(op, "ask")) {
        why = pp.ask(dev, what);
    } else if (isString(op, "cancel")) {
        pp.cancel(dev);
    } else if (isString(op, "answer")) {
        why = pp.answer(dev, isTrue(msg, "yes"));
    } else if (isString(op, "give")) {
        why = n > 0 && n < 256 ? pp.give(dev, static_cast<uint8_t>(n), what, isTrue(msg, "on")) : "Not understood";
    } else if (isString(op, "stop")) {
        pp.stop(dev, what);
    } else if (isString(op, "signIn")) {
        WifiText::jsonString(msg, "proof", text, sizeof(text));
        why = pp.signIn(dev, text, isTrue(msg, "remember"), key, millis());
    } else if (isString(op, "setPw")) {
        WifiText::jsonString(msg, "hash", text, sizeof(text));
        why = pp.setPassword(dev, text, isTrue(msg, "remember"), key);
        if (why == nullptr) noticeTo(fd, "Owner password set", true);
    } else if (isString(op, "forget")) {
        why = pp.forget(dev, n);
    } else if (isString(op, "name")) {
        WifiText::jsonString(msg, "name", text, sizeof(text));
        why = pp.rename(dev, text);
    } else {
        why = "Not understood";
    }
    if (why != nullptr) noticeTo(fd, why, false);
    if (key[0] != '\0') {  // remembered: the page keeps the key
        Text t(gBuf, sizeof(gBuf));
        t.add("{\"type\":\"ownerKey\",\"key\":\"%s\"}", key);
        sendTo(fd, t);
    }
}

// What a command needs (the rest: the owner). Watching: nothing.
People::Need needOf(const char *cmd, const char *msg)
{
    using N = People::Need;
    if (isString(cmd, "pause") || isString(cmd, "motorRetry")) return N::Pause;
    if (isString(cmd, "set") || isString(cmd, "curve") || isString(cmd, "load") || isString(cmd, "capture") || isString(cmd, "captureCancel") ||
        isString(cmd, "profileValues")) {
        return N::Tune;
    }
    if (isString(cmd, "profile") && isString(valueOf(msg, "op"), "use")) return N::Tune;
    return N::Own;
}

// An upload (robot or driver firmware) from the owner's page: it sends its id.
bool fromOwner(httpd_req_t *req)
{
    char id[40] = "";
    if (httpd_req_get_hdr_value_str(req, "X-SBR-Id", id, sizeof(id)) != ESP_OK) return false;
    People &pp = Settings::people();
    return pp.allowed(pp.byId(id), People::Need::Own);
}

// Saves a finished gyro zeroing (the robot is Disabled then, so the flash
// write can't upset the balance) and tells the pages.
// Messages for every page (spec §7.7): the battery getting low or empty, why
// the motors stopped when it wasn't a fall, and the IMU set up again (§5.5).
void safetyNotices(const ControlTask::Snapshot &s)
{
    static BattLevel shown = BattLevel::None;
    static RunState was    = RunState::Disabled;
    if (s.batt > shown && s.batt >= BattLevel::Low) {
        const bool active = s.state == RunState::Active;
        notice(s.batt == BattLevel::Low ? "Battery low: charge it soon"
               : s.batt == BattLevel::Critical ? "Battery critical: motors off. Charge it now"
               : active ? "Battery empty: it stops, then lets go in 5 s. Catch it"
                        : "Battery empty: charge it before balancing",
               false);
    }
    shown = s.batt;
    if (s.state == RunState::Tripped && was != RunState::Tripped) {
        if (s.tripGate & SafetyGate::kRunaway) notice("Wheels ran away: motors off", false);
        else if (s.tripGate & SafetyGate::kBattery) notice("Battery empty: motors off", false);
    }
    was = s.state;
    static uint32_t imuBack = 0;
    if (s.imuBack.count != imuBack) {
        imuBack = s.imuBack.count;
        char text[96];
        snprintf(text, sizeof(text), "IMU back after %.1f s: %s", s.imuBack.silentMs * 1e-3f, imuLossName(s.imuBack.loss));
        notice(text, true);
    }
}

void followGyroZero(const ControlTask::Snapshot &s)
{
    static GyroZeroState last = GyroZeroState::Idle;
    static uint32_t count     = 0;
    const ControlTask::GyroZeroStatus &z = s.gyroZero;
    if (z.state == last && z.count == count) return;
    const bool finished = z.count != count;
    last  = z.state;
    count = z.count;
    if (finished) {
        const bool done  = z.state == GyroZeroState::Done;
        const bool saved = done && s.state == RunState::Disabled &&
                           Settings::saveGyroBias(Vec3(z.bias[0], z.bias[1], z.bias[2]));
        notice(saved                                ? "IMU zeroed and saved"
               : done                               ? "IMU zeroed, but not saved"
               : z.state == GyroZeroState::Moved    ? "IMU not zeroed: it moved. Keep it still and try again"
               : z.state == GyroZeroState::TooLarge ? "IMU not zeroed: offset too large. Was it turning?"
                                                    : "IMU not zeroed: no data from the IMU",
               saved);
    }
    Text t(gBuf, sizeof(gBuf));
    gyroJson(t, s);
    sendAll(t);
}

constexpr const char *kNoImu = "The IMU isn't answering, so the control loop isn't running";

// Flash writes and driver changes need the motors off. Anything but balancing
// is ended here (waiting to be stood up, a trip, a motor test), so nothing
// starts them meanwhile. Null if they are off, or what to tell the user.
const char *motorsOn()
{
    ControlTask::Snapshot s;
    if (!ControlTask::read(s)) return kNoImu;
    if (s.state == RunState::Active) return "Pause first";
    if (s.state == RunState::Disabled) return nullptr;
    ControlTask::stop();
    vTaskDelay(pdMS_TO_TICKS(20));
    return ControlTask::read(s) && s.state == RunState::Disabled ? nullptr : "Pause first";
}

// The page sends flat JSON with no nested quotes: find "key": and return what
// follows, or null.
const char *valueOf(const char *msg, const char *key)
{
    char pat[24];
    snprintf(pat, sizeof(pat), "\"%s\":", key);
    const char *p = strstr(msg, pat);
    return p ? p + strlen(pat) : nullptr;
}
bool isString(const char *v, const char *want)
{
    const size_t n = strlen(want);
    return v && v[0] == '"' && strncmp(v + 1, want, n) == 0 && v[n + 1] == '"';
}

float numberOf(const char *msg, const char *key)
{
    const char *v = valueOf(msg, key);
    if (v == nullptr) return NAN;
    char *end     = nullptr;
    const float f = strtof(v, &end);
    return end != v ? f : NAN;
}

// Everything CAN Bench's Settings window can do to a driver board (user,
// 2026-12-12). The page runs the procedures of several steps; here each step
// is checked. Only with the motors off: a save restarts the board, and the
// board turns the motor by itself to measure it (ControlTask then refuses to
// balance, and stop() ends it).
void driverCommand(const char *msg)
{
    const char *op = valueOf(msg, "op");
    if (isString(op, "abort")) {
        ControlTask::stop();
        return;
    }
    if (isString(op, "test")) {
        const float l = numberOf(msg, "l"), r = numberOf(msg, "r");
        ControlTask::Snapshot s;
        if (!ControlTask::read(s) || (s.state != RunState::Test && motorsOn() != nullptr)) return;
        if (isfinite(l) && isfinite(r)) ControlTask::testCurrent(l, r);  // clamped, gated, times out
        return;
    }
    if (const char *why = motorsOn()) {
        notice(why, false);
        return;
    }
    if (DriverUpdate::busy()) {
        notice("Wait for the firmware update", false);
        return;
    }
    if (isString(op, "start")) {
        ControlTask::startDrivers();
        return;
    }
    if (isString(op, "refresh")) {
        ControlTask::refreshDrivers(true);
        return;
    }
    const float node = numberOf(msg, "node");
    if (!(node >= 1.0f && node <= 15.0f)) return;
    const uint8_t n = static_cast<uint8_t>(node);
    if (isString(op, "set")) {
        const float param = numberOf(msg, "param"), value = numberOf(msg, "value");
        // The board checks the range. Not the velocity interval: balancing needs 1 ms.
        const bool known = param == Minifoc::kParamNodeId || param == Minifoc::kParamInvert ||
                           (param >= 0x20 && param <= 0x2A);
        if (known && isfinite(value)) CanBus::queueCommand(Minifoc::setParam(n, static_cast<uint8_t>(param), value));
    } else if (isString(op, "cmd")) {
        const int c = static_cast<int>(numberOf(msg, "c")), a = static_cast<int>(numberOf(msg, "a"));
        const bool single = c == Minifoc::kSave || c == Minifoc::kRevert || c == Minifoc::kReboot ||
                            c == Minifoc::kBlStartApp;
        const bool withArg = (c == Minifoc::kCalibration && (a == 1 || a == 2)) ||
                             (c == Minifoc::kCogging && a >= 1 && a <= 4) ||
                             (c == Minifoc::kMotorId && (a == 1 || a == 2));
        if (single) CanBus::queueCommand(Minifoc::command(n, static_cast<uint8_t>(c)));
        else if (withArg) CanBus::queueCommand(Minifoc::command(n, static_cast<uint8_t>(c), static_cast<uint8_t>(a)));
    }
}

// Runs in the HTTP server task (httpd_queue_work).
void broadcast(void *)
{
    gWorkQueued = false;
    ControlTask::Snapshot s;
    const bool running = ControlTask::read(s);
    if (!running) {
        // No control task (no IMU): the page still gets its settings list, the
        // version and the reason.
        s              = ControlTask::Snapshot{};
        s.params       = Settings::profiles().current().p;
        s.target       = s.params;
        s.link[0].node = kNodeLeft;
        s.link[1].node = kNodeRight;
    }
    greetNew(s);
    followGyroZero(s);
    if (running) safetyNotices(s);
    People &pp = Settings::people();
    if (gOwnerReset) {
        gOwnerReset = false;
        pp.reset();
        Serial.println("OWNER: password and remembered devices cleared; the next device to sign in is the owner");
    }
    // The password or the remembered devices changed: kept once the motors are off
    if (pp.unstored() && (!running || s.state == RunState::Disabled)) Settings::storePeople();
    static uint32_t peopleSent = 0xFFFFFFFF;
    if (pp.version() != peopleSent) {
        peopleSent = pp.version();
        sendPeople();
    }
    static uint32_t wifiSent = 0;
    if (const uint32_t v = Wireless::version(); v != wifiSent) {
        wifiSent = v;
        // Info again only if its own network's name or password changed.
        static char named[100] = "";
        static Wireless::Status w;
        Wireless::read(w);
        char now[100];
        snprintf(now, sizeof(now), "%s\n%s", w.apName, w.apPass);
        if (strcmp(now, named) != 0) {
            strcpy(named, now);
            Text t(gBuf, sizeof(gBuf));
            infoJson(t);
            sendAll(t);
        }
        Text t(gBuf, sizeof(gBuf));
        wifiJson(t);
        sendAll(t);
    }
    static uint8_t beat = 0;
    if (++beat >= 3) {
        beat = 0;
        Text t(gBuf, sizeof(gBuf));
        driversJson(t, s);
        sendAll(t, true);
    }
    // A profile switch made while it balanced: kept once it's Disabled
    if (running && Settings::unstored() && s.state == RunState::Disabled) Settings::storeProfiles();
    if (gSettingsChanged) {
        gSettingsChanged = false;
        Text t(gBuf, sizeof(gBuf));
        settingsJson(t, s);
        sendAll(t);
    }
    Text t(gBuf, sizeof(gBuf));
    telemetryJson(t, s, running);
    sendAll(t, true);
}

// Wi-Fi changes: only with the motors off (a scan or a join takes the radio
// off its channel; the settings go to flash). Without an IMU nothing drives.
void wifiCommand(const char *msg, const char *cmd)
{
    if (const char *on = motorsOn(); on != nullptr && on != kNoImu) {
        notice(on, false);
        return;
    }
    char a[100], b[100];
    const char *why = "Not understood";
    if (isString(cmd, "wifiScan")) {
        why = Wireless::scan();
    } else if (isString(cmd, "wifiJoin")) {
        if (WifiText::jsonString(msg, "ssid", a, sizeof(a))) {
            if (!WifiText::jsonString(msg, "pass", b, sizeof(b))) b[0] = '\0';
            why = Wireless::join(a, b);
        }
    } else if (isString(cmd, "wifiForget")) {
        why = Wireless::forget();
    } else if (isString(cmd, "wifiAp")) {
        if (WifiText::jsonString(msg, "name", a, sizeof(a))) {
            if (!WifiText::jsonString(msg, "pass", b, sizeof(b))) b[0] = '\0';
            why = Wireless::setAp(a, b);
        }
    } else if (isString(cmd, "wifiKeepAp")) {
        const char *v = valueOf(msg, "on");
        if (v) why = Wireless::setKeepAp(strncmp(v, "true", 4) == 0);
    }
    if (why != nullptr) notice(why, false);
}

bool isTrue(const char *msg, const char *key)
{
    const char *v = valueOf(msg, key);
    return v && strncmp(v, "true", 4) == 0;
}

// Settings to new values over 0.5 s (ParamBlend.h), so a switch while it
// balances doesn't step the gains. The speed curve goes over by itself
// (Balance::setCurve).
void applyTune(const BalanceParams &p, const SpeedCurve &c)
{
    for (int i = 0; i < P_COUNT; ++i) ControlTask::blendParam(i, p.v[i]);
    ControlTask::setCurve(c);
}

// {"cmd":"curve","on":true,"t":0.2,"ex":50,"adv":false,"pts":[[25,6],[100,100]]}:
// the whole curve each time. False if it isn't one.
bool readCurve(const char *msg, SpeedCurve &c)
{
    const float t = numberOf(msg, "t"), ex = numberOf(msg, "ex");
    const char *p = valueOf(msg, "pts");
    if (!(t >= 0.0f && t <= 2.0f && ex >= 0.0f && ex <= 100.0f)) return false;
    c       = SpeedCurve();
    c.on    = isTrue(msg, "on") ? 1 : 0;
    c.time  = static_cast<uint8_t>(lroundf(t * 100.0f));
    c.expo  = static_cast<uint8_t>(lroundf(ex));
    c.adv   = isTrue(msg, "adv") ? 1 : 0;
    if (p != nullptr && *p++ == '[') {
        while (*p == '[' || *p == ',') {
            unsigned x = 0, y = 0;
            int used   = 0;
            if (*p == ',') ++p;
            if (c.count >= SpeedCurve::kMaxPoints || sscanf(p, "[%3u,%3u]%n", &x, &y, &used) != 2 || used == 0 ||
                x > 100 || y > 100) {
                return false;
            }
            c.pts[c.count][0]   = static_cast<uint8_t>(x);
            c.pts[c.count++][1] = static_cast<uint8_t>(y);
            p += used;
        }
    }
    return c.valid();
}

// Tune profiles (spec §8.1): {"cmd":"profile","op":...}. use: any time, even
// while it balances (stored once it's Disabled). The others change the list
// in flash: only with the motors off. dev: the page is in developer mode, so
// default profiles may be saved over, renamed and deleted.
void profileCommand(const char *msg)
{
    const char *op = valueOf(msg, "op");
    char name[48] = "", to[48] = "";
    WifiText::jsonString(msg, "name", name, sizeof(name));
    WifiText::jsonString(msg, "to", to, sizeof(to));
    const bool dev  = isTrue(msg, "dev");
    ProfileList &pl = Settings::profiles();
    if (isString(op, "use")) {
        if (const char *why = pl.use(name)) {
            notice(why, false);
            return;
        }
        applyTune(pl.current().p, pl.current().c);
        ControlTask::Snapshot s;
        if (ControlTask::read(s) && s.state == RunState::Disabled) Settings::storeProfiles();
        else Settings::markUnstored();
        return;
    }
    if (const char *on = motorsOn()) {
        notice(on, false);
        return;
    }
    ControlTask::Snapshot s;
    const int before = pl.inUse();
    const char *why  = "Not understood";
    bool apply       = false;  // the profile in use has other values now
    if (isString(op, "saveAs")) {
        why = ControlTask::read(s) ? pl.saveAs(name, dev && isTrue(msg, "def"), s.target, ControlTask::curve(), dev) : kNoImu;
        if (why == nullptr && !Settings::saveLimits(ControlTask::limits())) why = "Not saved (flash error)";
    } else if (isString(op, "rename")) {
        why = pl.rename(name, to, dev);
    } else if (isString(op, "copy")) {
        why = pl.copy(name, to);
    } else if (isString(op, "delete")) {
        const bool wasUse = pl.find(name) == before;
        why   = pl.remove(name, dev);
        apply = why == nullptr && wasUse;
    } else if (isString(op, "default")) {
        why = dev ? pl.setDefault(name, isTrue(msg, "on")) : "Developer mode only";
    } else if (isString(op, "putDefaultsBack")) {
        const char *was = pl.current().name;
        apply = strcmp(was, "Normal") == 0 || strcmp(was, "Safe") == 0;
        why   = pl.putDefaultsBack();
        apply = apply && why == nullptr;
    }
    if (why == nullptr && !Settings::storeProfiles()) why = "Not saved (flash error)";
    if (why != nullptr) {
        notice(why, false);
        return;
    }
    if (apply) applyTune(pl.current().p, pl.current().c);
}

void handleMessage(int fd, const char *msg)
{
    const char *cmd = valueOf(msg, "cmd");
    Client *c       = clientOf(fd);
    const int dev   = c != nullptr ? c->dev : -1;
    if (isString(cmd, "hello")) {
        hello(fd, c, msg);
        return;
    }
    if (isString(cmd, "people")) {
        peopleCommand(fd, dev, msg);
        return;
    }
    const People::Need need = needOf(cmd, msg);
    if (!Settings::people().allowed(dev, need)) {
        noticeTo(fd, People::refusal(need), false);
        return;
    }
    if (cmd && strncmp(cmd, "\"wifi", 5) == 0) {
        wifiCommand(msg, cmd);
    } else if (isString(cmd, "set")) {
        const char *key = valueOf(msg, "key"), *val = valueOf(msg, "value");
        for (int i = 0; key && val && i < P_COUNT; ++i) {
            if (!isString(key, kBalanceParams[i].key)) continue;
            char *end     = nullptr;
            const float v = strtof(val, &end);
            if (end != val) ControlTask::setParam(i, v);
            gSettingsChanged = true;
        }
    } else if (isString(cmd, "curve")) {
        SpeedCurve c;
        if (!readCurve(msg, c) || !ControlTask::setCurve(c)) notice("Speed curve not changed", false);
        gSettingsChanged = true;
    } else if (isString(cmd, "pause")) {
        const char *v = valueOf(msg, "paused");
        ControlTask::Snapshot s;
        if (v && strncmp(v, "false", 5) == 0) {
            if (ControlTask::read(s) && s.batt >= BattLevel::Empty) notice("Battery empty: charge it first", false);
            else if (!ControlTask::balance()) notice("Not ready", false);
        } else {
            ControlTask::stop();
        }
    } else if (isString(cmd, "save")) {  // into the profile in use, and the slider limits
        const char *why = motorsOn();
        ControlTask::Snapshot s;
        if (why == nullptr && !ControlTask::read(s)) why = kNoImu;
        if (why == nullptr) why = Settings::profiles().save(s.target, ControlTask::curve(), isTrue(msg, "dev"));
        const bool ok = why == nullptr && Settings::storeProfiles() && Settings::saveLimits(ControlTask::limits());
        notice(ok ? "Saved" : why ? why : "Not saved (flash error)", ok);
        gSettingsChanged = true;
    } else if (isString(cmd, "load") || isString(cmd, "defaults")) {  // Revert; factory defaults (not saved)
        const bool load = isString(cmd, "load");
        ControlTask::setLimits(load ? Settings::loadLimits() : BalanceLimits());
        const TuneProfile &use = Settings::profiles().current();
        applyTune(load ? use.p : BalanceParams(), load ? use.c : SpeedCurve());
        gSettingsChanged = true;
    } else if (isString(cmd, "profile")) {
        profileCommand(msg);
        gSettingsChanged = true;
    } else if (isString(cmd, "profileValues")) {
        Text t(gBuf, sizeof(gBuf));
        profileValuesJson(t);
        sendAll(t);
    } else if (isString(cmd, "limits")) {  // of one slider
        const char *key = valueOf(msg, "key"), *lo = valueOf(msg, "min"), *hi = valueOf(msg, "max");
        BalanceLimits l = ControlTask::limits();
        bool ok         = false;
        for (int i = 0; key && lo && hi && i < P_COUNT; ++i) {
            if (isString(key, kBalanceParams[i].key)) ok = l.set(i, strtof(lo, nullptr), strtof(hi, nullptr));
        }
        if (ok) ControlTask::setLimits(l);
        else notice("Limits not possible", false);
        gSettingsChanged = true;
    } else if (isString(cmd, "limitsDefault")) {
        ControlTask::setLimits(BalanceLimits());
        gSettingsChanged = true;
    } else if (isString(cmd, "timingReset")) {
        ControlTask::resetTiming();
    } else if (isString(cmd, "capture")) {
        const char *secs = valueOf(msg, "seconds"), *trig = valueOf(msg, "trigger");
        if (gCaptureSending) {
            notice("Still sending the last recording", false);  // a new one would overwrite it mid-send
        } else if (!secs || !Telemetry::captureStart(atoi(secs), trig && isString(trig, "balance"))) {
            notice("Can't record that", false);
        }
    } else if (isString(cmd, "captureCancel")) {
        Telemetry::captureCancel();
    } else if (isString(cmd, "motorRetry")) {
        ControlTask::startDrivers();
    } else if (isString(cmd, "drv")) {
        driverCommand(msg);
    } else if (isString(cmd, "gyroRezero")) {
        const char *why = motorsOn();
        if (why != nullptr) notice(why, false);
        else if (!ControlTask::zeroGyro()) notice("Not ready", false);
    }
}

// Joystick, binary: 0x01, int16 x (right), int16 y (forward), little-endian,
// 32767 = full. Re-sent every 100 ms while held: let go, or lose the
// connection, and the robot stops.
void handleBinary(int fd, const uint8_t *d, size_t len)
{
    if (len != 5 || d[0] != 0x01) return;
    const Client *c = clientOf(fd);
    if (c == nullptr || !Settings::people().allowed(c->dev, People::Need::Drive)) return;  // only the driver
    const auto axis = [](const uint8_t *p) {
        return static_cast<int16_t>(p[0] | (p[1] << 8)) / 32767.0f;
    };
    ControlTask::drive(axis(&d[3]), -axis(&d[1]), 350);
}

esp_err_t wsHandler(httpd_req_t *req)
{
    if (req->method == HTTP_GET) return ESP_OK;  // handshake; broadcast() greets new clients
    uint8_t buf[512];  // a join: two escaped strings
    httpd_ws_frame_t f = {};
    f.type             = HTTPD_WS_TYPE_TEXT;
    esp_err_t err      = httpd_ws_recv_frame(req, &f, 0);
    if (err != ESP_OK) return err;
    if (f.len >= sizeof(buf)) return ESP_FAIL;  // nothing we use is that long: close
    f.payload = buf;
    if (f.len > 0) err = httpd_ws_recv_frame(req, &f, f.len);
    if (err == ESP_OK && f.type == HTTPD_WS_TYPE_TEXT) {
        buf[f.len] = '\0';
        handleMessage(httpd_req_to_sockfd(req), reinterpret_cast<char *>(buf));
    } else if (err == ESP_OK && f.type == HTTPD_WS_TYPE_BINARY) {
        handleBinary(httpd_req_to_sockfd(req), buf, f.len);
    }
    return err;
}

// The last recording, as CSV. 60 s is about 9 MB and takes many seconds: like
// the controller drawings, a task of its own sends it, so the server's one
// task stays free for Pause, drive frames and telemetry (a 15 s recording held
// it for 7 s and the page's connection dropped, 2026-12-22). One at a time; a
// new recording waits until it's sent (gCaptureSending).

void captureTask(void *arg)
{
    auto *req = static_cast<httpd_req_t *>(arg);
    httpd_resp_set_type(req, "text/csv");
    httpd_resp_set_hdr(req, "Content-Disposition", "attachment; filename=\"sbr-recording.csv\"");
    static char buf[4096];  // this task only (one at a time)
    uint32_t row = 0;
    bool ok = true;
    for (size_t n; ok && (n = Telemetry::captureCsv(row, buf, sizeof(buf))) > 0;) {
        ok = httpd_resp_send_chunk(req, buf, n) == ESP_OK;
    }
    if (ok) httpd_resp_send_chunk(req, nullptr, 0);
    httpd_req_async_handler_complete(req);
    gCaptureSending = false;
    vTaskDelete(nullptr);
}

esp_err_t captureHandler(httpd_req_t *req)
{
    if (Telemetry::captureStatus().state != Telemetry::CaptureState::Done) {
        httpd_resp_set_status(req, "409 Conflict");
        return httpd_resp_sendstr(req, "No recording finished");
    }
    if (gCaptureSending) {
        httpd_resp_set_status(req, "503 Service Unavailable");
        return httpd_resp_sendstr(req, "Already sending the recording");
    }
    httpd_req_t *own = nullptr;
    if (httpd_req_async_handler_begin(req, &own) != ESP_OK) return httpd_resp_send_500(req);
    gCaptureSending = true;
    if (xTaskCreatePinnedToCore(captureTask, "capture", 4096, own, 2, nullptr, 0) == pdPASS) return ESP_OK;
    gCaptureSending = false;
    httpd_resp_send_500(own);
    httpd_req_async_handler_complete(own);
    return ESP_OK;
}

// A whole page, or "304 Not Modified" if the browser has this very one: it asks
// each time ("no-cache"), so a new firmware's page shows at once.
esp_err_t sendPage(httpd_req_t *req, const uint8_t *gz, size_t len, const char *tag)
{
    char have[64] = "";
    httpd_req_get_hdr_value_str(req, "If-None-Match", have, sizeof(have));
    httpd_resp_set_hdr(req, "ETag", tag);
    httpd_resp_set_hdr(req, "Cache-Control", "no-cache");
    if (strstr(have, tag) != nullptr) {
        httpd_resp_set_status(req, "304 Not Modified");
        return httpd_resp_send(req, nullptr, 0);
    }
    httpd_resp_set_type(req, "text/html");
    httpd_resp_set_hdr(req, "Content-Encoding", "gzip");
    return httpd_resp_send(req, reinterpret_cast<const char *>(gz), len);
}

// The page (web/, Svelte), at /.
esp_err_t newPageHandler(httpd_req_t *req)
{
    return sendPage(req, WEB_NEW_HTML_GZ, WEB_NEW_HTML_GZ_LEN, WEB_NEW_HTML_ETAG);
}

// The controller drawings (web/vendor/opencontroller), for the page's
// Controller dialog. 400 KB takes a second or more on a weak link, and the
// server's one task must stay free for drive frames and Pause: a task of its
// own sends them.
void padsTask(void *arg)
{
    auto *req = static_cast<httpd_req_t *>(arg);
    httpd_resp_set_type(req, "application/json");
    httpd_resp_set_hdr(req, "Content-Encoding", "gzip");
    httpd_resp_set_hdr(req, "Cache-Control", "max-age=31536000, immutable");  // the page asks with their hash (?v=)
    httpd_resp_send(req, reinterpret_cast<const char *>(WEB_PADS_JSON_GZ), WEB_PADS_JSON_GZ_LEN);
    httpd_req_async_handler_complete(req);
    vTaskDelete(nullptr);
}

esp_err_t padsHandler(httpd_req_t *req)
{
    httpd_req_t *own = nullptr;
    if (httpd_req_async_handler_begin(req, &own) != ESP_OK) return httpd_resp_send_500(req);
    if (xTaskCreatePinnedToCore(padsTask, "pads", 4096, own, 2, nullptr, 0) == pdPASS) return ESP_OK;
    httpd_resp_send_500(own);
    httpd_req_async_handler_complete(own);
    return ESP_OK;
}

// POST /driver-firmware?node=1: an update image for a motor driver, as it is.
esp_err_t driverFirmwareHandler(httpd_req_t *req)
{
    const auto answer = [req](const char *status, const char *text) {
        httpd_resp_set_status(req, status);
        httpd_resp_set_type(req, "text/plain");
        return httpd_resp_sendstr(req, text);
    };
    char query[24] = {}, value[4] = {};
    httpd_req_get_url_query_str(req, query, sizeof(query));
    httpd_query_key_value(query, "node", value, sizeof(value));
    const int node = atoi(value);
    if (node < 1 || node > 15) return answer("400 Bad Request", "Which board?");
    if (!fromOwner(req)) return answer("403 Forbidden", "Only the owner can update it");
    if (const char *why = motorsOn()) return answer("409 Conflict", why);
    uint8_t *data = DriverUpdate::allocate(req->content_len);
    if (data == nullptr) return answer("400 Bad Request", "Not possible now, or not an update image (wrong size)");
    size_t got = 0;
    while (got < req->content_len) {
        const int n = httpd_req_recv(req, reinterpret_cast<char *>(data) + got, req->content_len - got);
        if (n <= 0) {  // includes a timeout: nothing has been sent to the board yet
            DriverUpdate::discard();
            return ESP_FAIL;
        }
        got += n;
    }
    if (!DriverUpdate::start(static_cast<uint8_t>(node))) return answer("400 Bad Request", DriverUpdate::status().text);
    return answer("200 OK", "Started");
}

// POST /firmware: firmware.bin for this controller. Restarts into it.
esp_err_t firmwareHandler(httpd_req_t *req)
{
    const auto fail = [req](const char *why) {
        Ota::cancel();
        Serial.printf("OTA: %s\n", why);
        httpd_resp_set_status(req, "400 Bad Request");
        httpd_resp_set_type(req, "text/plain");
        httpd_resp_sendstr(req, why);
        return ESP_FAIL;  // closes the connection: the rest of the upload isn't read
    };
    if (!fromOwner(req)) {
        httpd_resp_set_status(req, "403 Forbidden");
        httpd_resp_set_type(req, "text/plain");
        httpd_resp_sendstr(req, "Only the owner can update it");
        return ESP_FAIL;
    }
    // Without an IMU nothing drives, and an update may be just what it needs.
    if (const char *on = motorsOn(); on != nullptr && on != kNoImu) return fail(on);
    if (DriverUpdate::busy()) return fail("wait for the driver firmware update");
    const char *why = Ota::begin(req->content_len);
    if (why != nullptr) return fail(why);
    Serial.printf("OTA: receiving %u bytes\n", static_cast<unsigned>(req->content_len));
    size_t left = req->content_len, have = 0;
    int timeouts = 0;
    while (left > 0) {
        const size_t room = sizeof(gBuf) - have;
        const int n       = httpd_req_recv(req, gBuf + have, left < room ? left : room);
        if (n == HTTPD_SOCK_ERR_TIMEOUT && ++timeouts < 4) continue;
        if (n <= 0) return fail("the upload was cut short");
        timeouts = 0;
        left -= n;
        have += n;
        if (have < sizeof(gBuf) && left > 0) continue;
        ControlTask::stop();  // nothing may start the motors while flash writes stall the control loop
        why  = Ota::write(reinterpret_cast<const uint8_t *>(gBuf), have);
        have = 0;
        if (why != nullptr) return fail(why);
    }
    why = Ota::finish();
    if (why != nullptr) return fail(why);
    httpd_resp_set_type(req, "text/plain");
    httpd_resp_sendstr(req, "Restarting");
    Serial.println("OTA: done, restarting");
    vTaskDelay(pdMS_TO_TICKS(500));
    esp_restart();
    return ESP_OK;
}

// Captive portal: the network has no internet, so a phone with mobile data on
// would look for the page there. Every name resolves to the robot and every
// other address redirects to the launcher, so the phone offers "Sign in to
// network", which opens it over Wi-Fi.
// Asked on its own network (192.168.4.x)? Then a sign-in check from a phone,
// sent on to the launcher (/portal) by address. On a joined network: the page, here.
bool onOwnNetwork(httpd_req_t *req)
{
    sockaddr_storage a = {};
    socklen_t n        = sizeof(a);
    if (getsockname(httpd_req_to_sockfd(req), reinterpret_cast<sockaddr *>(&a), &n) != 0) return true;
    uint32_t ip = 0;
    if (a.ss_family == AF_INET) {
        ip = reinterpret_cast<sockaddr_in *>(&a)->sin_addr.s_addr;
    } else if (a.ss_family == AF_INET6) {  // an IPv4 client on a dual stack socket: ::ffff:a.b.c.d
        const auto *v6 = reinterpret_cast<sockaddr_in6 *>(&a);
        memcpy(&ip, &v6->sin6_addr.s6_addr[12], 4);
    }
    return (ip & 0x00FFFFFF) == (192u | (168u << 8) | (4u << 16));  // network order
}

// The launcher in a phone's Wi-Fi sign-in window (web/portal.html), with its
// own network's name for {{NAME}}. In a browser it goes on to the page.
esp_err_t portalHandler(httpd_req_t *req)
{
    static Wireless::Status st;  // the web server runs one request at a time
    Wireless::read(st);
    char name[33 * 6];           // HTML-escaped: at most 6 characters for one
    size_t n = 0;
    for (const char *p = st.apName; *p != '\0' && n + 7 < sizeof(name); p++) {
        const char *e = *p == '&' ? "&amp;" : *p == '<' ? "&lt;" : *p == '>' ? "&gt;" : *p == '"' ? "&quot;" : nullptr;
        if (e != nullptr) {
            n += strlcpy(name + n, e, sizeof(name) - n);
        } else {
            name[n++] = *p;
        }
    }
    name[n] = '\0';

    httpd_resp_set_type(req, "text/html");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    static constexpr char kMark[] = "{{NAME}}";
    const char *html = reinterpret_cast<const char *>(WEB_PORTAL_HTML);
    const char *end  = html + WEB_PORTAL_HTML_LEN;
    while (html < end) {
        const char *at = static_cast<const char *>(memmem(html, end - html, kMark, sizeof(kMark) - 1));
        const char *upto = at != nullptr ? at : end;
        if (upto > html && httpd_resp_send_chunk(req, html, upto - html) != ESP_OK) return ESP_FAIL;
        if (at == nullptr) break;
        if (httpd_resp_send_chunk(req, name, n) != ESP_OK) return ESP_FAIL;
        html = at + sizeof(kMark) - 1;
    }
    return httpd_resp_send_chunk(req, nullptr, 0);
}

esp_err_t redirectHandler(httpd_req_t *req, httpd_err_code_t)
{
    httpd_resp_set_status(req, "302 Found");
    httpd_resp_set_hdr(req, "Location", onOwnNetwork(req) ? "http://192.168.4.1/portal" : "/");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    httpd_resp_set_hdr(req, "Connection", "close");
    httpd_resp_send(req, nullptr, 0);
    return ESP_FAIL;  // answered; closes the connection, so the phone's checks don't use up the sockets
}

void webTask(void *)
{
    gClientLock = xSemaphoreCreateMutex();
    if (!Wireless::start()) Serial.println("WEB: own network FAILED (a joined network may still work)");

    httpd_config_t c   = HTTPD_DEFAULT_CONFIG();
    c.core_id          = 0;
    c.task_priority    = 4;
    c.stack_size       = 8192;
    c.lru_purge_enable = true;
    c.max_open_sockets = kMaxSockets;
    // A quiet connection whose phone is gone closes after about 11 s.
    c.keep_alive_enable   = true;
    c.keep_alive_idle     = 5;
    c.keep_alive_interval = 2;
    c.keep_alive_count    = 3;
    c.max_uri_handlers = 12;  // 7 in use
    if (httpd_start(&gServer, &c) != ESP_OK) {
        Serial.println("WEB: server FAILED");
        vTaskDelete(nullptr);
    }
    httpd_uri_t ws  = {};
    ws.uri          = "/ws";
    ws.method       = HTTP_GET;
    ws.handler      = wsHandler;
    ws.is_websocket = true;
    httpd_register_uri_handler(gServer, &ws);
    httpd_uri_t page = {};
    page.uri         = "/";
    page.method      = HTTP_GET;
    page.handler     = newPageHandler;
    httpd_register_uri_handler(gServer, &page);
    httpd_uri_t portal = {};
    portal.uri         = "/portal";
    portal.method      = HTTP_GET;
    portal.handler     = portalHandler;
    httpd_register_uri_handler(gServer, &portal);
    httpd_uri_t pads = {};
    pads.uri         = "/pads.json";
    pads.method      = HTTP_GET;
    pads.handler     = padsHandler;
    httpd_register_uri_handler(gServer, &pads);
    httpd_uri_t cap = {};
    cap.uri         = "/capture.csv";
    cap.method      = HTTP_GET;
    cap.handler     = captureHandler;
    httpd_register_uri_handler(gServer, &cap);
    httpd_uri_t fw = {};
    fw.uri         = "/driver-firmware";
    fw.method      = HTTP_POST;
    fw.handler     = driverFirmwareHandler;
    httpd_register_uri_handler(gServer, &fw);
    httpd_uri_t ota = {};
    ota.uri         = "/firmware";
    ota.method      = HTTP_POST;
    ota.handler     = firmwareHandler;
    httpd_register_uri_handler(gServer, &ota);
    httpd_register_err_handler(gServer, HTTPD_404_NOT_FOUND, redirectHandler);
    if (!gDns.start(53, "*", IPAddress(192, 168, 4, 1))) Serial.println("WEB: DNS FAILED (no sign-in prompt)");
    WebInterface::print(false);

    // After an update: keep the new firmware once it has shown that it runs and
    // can be updated again. A crash or a reset before that boots the old one.
    bool trial             = Ota::onTrial();
    const uint32_t startMs = millis();
    if (trial) Serial.println("OTA: new firmware on trial");

    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(kTelemetryMs));
        Wireless::poll();
        if (trial && millis() - startMs > kTrialMs) {
            ControlTask::Snapshot s;
            // Writes flash: not while balancing. Without an IMU there is no snapshot.
            if (!ControlTask::read(s) || s.state == RunState::Disabled) {
                Ota::confirm();
                trial = false;
                Serial.println("OTA: new firmware kept");
            }
        }
        if (gWorkQueued) continue;  // the last one is still waiting: skip a beat
        gWorkQueued = true;
        if (httpd_queue_work(gServer, broadcast, nullptr) != ESP_OK) gWorkQueued = false;
    }
}

}  // namespace

void WebInterface::start()
{
    xTaskCreatePinnedToCore(webTask, "web", 6144, nullptr, 3, nullptr, 0);
}

void WebInterface::ownerReset() { gOwnerReset = true; }

void WebInterface::print(bool json)
{
    Wireless::print();
    static ControlTask::Snapshot s;  // console task only: too big for its stack under the JSON
    if (!json || !ControlTask::read(s)) return;
    static char buf[6144];
    { Text t(buf, sizeof(buf)); infoJson(t); Serial.println(buf); }
    { Text t(buf, sizeof(buf)); schemaJson(t); Serial.println(buf); }
    { Text t(buf, sizeof(buf)); settingsJson(t, s); Serial.println(buf); }
    { Text t(buf, sizeof(buf)); telemetryJson(t, s, true); Serial.println(buf); }
}
