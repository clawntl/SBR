#include "app/WebInterface.h"

#include <Arduino.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_http_server.h>
#include <esp_random.h>
#include <stdarg.h>
#include <stdlib.h>
#include <string.h>

#include "Config.h"
#include "WebIndexHtml.h"
#include "app/Settings.h"
#include "control/ControlTask.h"

namespace {

constexpr uint32_t kTelemetryMs = 100;
constexpr const char *kSsid     = "SBR-Mk2";
constexpr float kDeg            = 57.29578f;

char gPassword[12] = "";
httpd_handle_t gServer = nullptr;
DNSServer gDns;
volatile bool gWorkQueued = false;
volatile bool gSettingsChanged = false;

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

char gBuf[4096];  // HTTP server task only (and `web json`, a debugging aid)

void infoJson(Text &t)
{
    t.add("{\"type\":\"info\",\"name\":\"%s\",\"hostname\":\"192.168.4.1\",\"suffix\":\"\","
          "\"apPassword\":\"%s\",\"fw\":\"%s\",\"build\":\"git %s\",\"psram\":true}",
          kSsid, gPassword, FW_VERSION, FW_GIT_REV);
}

void schemaJson(Text &t)
{
    t.add("{\"type\":\"schema\",\"params\":[");
    for (int i = 0; i < P_COUNT; ++i) {
        const BalanceParamDef &d = kBalanceParams[i];
        t.add("%s{\"key\":\"%s\",\"label\":\"%s\",\"group\":\"%s\",\"min\":%g,\"max\":%g,\"step\":%g,"
              "\"default\":%g,\"help\":\"%s\"}",
              i ? "," : "", d.key, d.label, d.group, d.min, d.max, d.step, d.def, d.help);
    }
    t.add("]}");
}

void settingsJson(Text &t, const ControlTask::Snapshot &s)
{
    t.add("{\"type\":\"settings\",\"values\":{");
    for (int i = 0; i < P_COUNT; ++i) t.add("%s\"%s\":%g", i ? "," : "", kBalanceParams[i].key, s.params.v[i]);
    t.add("},\"dirty\":%s}", Settings::balanceDirty(s.params) ? "true" : "false");
}

void telemetryJson(Text &t, const ControlTask::Snapshot &s)
{
    static const char *const kLink[] = {"OFFLINE", "IDLE", "START..", "RUN", "FAULT"};
    const bool drivers = s.link[0].state == LinkState::Running && s.link[1].state == LinkState::Running;
    const char *state  = s.state == RunState::Active    ? "balancing"
                         : !drivers                     ? "motors-off"
                         : s.state == RunState::Waiting ? "waiting"
                         : s.state == RunState::Tripped ? "tipped"
                                                        : "paused";
    const bool paused  = s.state != RunState::Active && s.state != RunState::Waiting;
    const float tilt = s.est.theta * kDeg, sp = s.thetaRef * kDeg;
    const float vl = s.link[0].supplyMv * 1e-3f, vr = s.link[1].supplyMv * 1e-3f;
    t.add("{\"type\":\"telemetry\",\"t\":%lu,\"state\":\"%s\",\"paused\":%s,\"tilt\":%.2f,\"rate\":%.2f,"
          "\"sp\":%.2f,\"dev\":%.2f,\"phi\":%.2f,\"wheel\":%.2f,\"wl\":%.2f,\"wr\":%.2f,\"yaw\":%.2f,"
          "\"lqr\":%.3f,\"cl\":%.3f,\"cr\":%.3f,\"ml\":%.3f,\"mr\":%.3f,\"perr\":%.3f,\"vref\":%.2f,"
          "\"hdg\":%.2f,\"herr\":0,\"yref\":%.2f,\"ycur\":%.3f,\"pitch\":%.2f,",
          static_cast<unsigned long>(millis()), state, paused ? "true" : "false", tilt,
          s.est.thetaDot * kDeg, sp, tilt - sp, s.phi, s.phiDot, s.link[0].velocity, s.link[1].velocity,
          s.est.psiDot * kDeg, s.iCmd[0] + s.iCmd[1], s.iCmd[0], s.iCmd[1], s.link[0].iq, s.link[1].iq,
          s.phi - s.phiRef, s.speedRef, s.est.psi * kDeg, s.turnRef * kDeg, 0.5f * (s.iCmd[1] - s.iCmd[0]), tilt);
    t.add("\"gx\":%.2f,\"gy\":%.2f,\"gz\":%.2f,\"ax\":%.3f,\"ay\":%.3f,\"az\":%.3f,\"hz\":962,\"jx\":%.2f,"
          "\"jy\":%.2f,\"src\":\"%s\",\"batt\":%.2f,\"battL\":%.2f,\"battR\":%.2f,\"battKnown\":false,"
          "\"battPct\":0,\"battMins\":-2,\"battLow\":false,\"drv\":[",
          s.gyro[0] * kDeg, s.gyro[1] * kDeg, s.gyro[2] * kDeg, s.accel[0], s.accel[1], s.accel[2],
          -s.drive[1], s.drive[0], s.drive[0] != 0.0f || s.drive[1] != 0.0f ? "web" : "none",
          0.5f * (vl + vr), vl, vr);
    for (int i = 0; i < 2; ++i) {
        const DriverLink &l = s.link[i];
        t.add("%s{\"link\":\"%s\",\"flags\":%u,\"tries\":0,\"iq\":%.3f,\"id\":%.3f}", i ? "," : "",
              kLink[static_cast<int>(l.state)], l.flags, l.iq, l.id);
    }
    t.add("],\"cap\":{\"state\":\"idle\",\"n\":0,\"max\":0,\"hz\":0}}");
}

void sendTo(int fd, const Text &t)
{
    httpd_ws_frame_t f = {};
    f.final   = true;
    f.type    = HTTPD_WS_TYPE_TEXT;
    f.payload = reinterpret_cast<uint8_t *>(t.p);
    f.len     = t.n;
    httpd_ws_send_frame_async(gServer, fd, &f);
}

void sendAll(const Text &t)
{
    int fds[8];
    size_t n = 8;
    if (httpd_get_client_list(gServer, &n, fds) != ESP_OK) return;
    for (size_t i = 0; i < n; ++i) {
        if (httpd_ws_get_fd_info(gServer, fds[i]) == HTTPD_WS_CLIENT_WEBSOCKET) sendTo(fds[i], t);
    }
}

// The page builds its sliders from the settings list, so every new client gets
// it first. The session context marks who has had it; the server clears it
// when the connection closes.
void greetNew(const ControlTask::Snapshot &s)
{
    static char greeted;
    int fds[8];
    size_t n = 8;
    if (httpd_get_client_list(gServer, &n, fds) != ESP_OK) return;
    for (size_t i = 0; i < n; ++i) {
        const int fd = fds[i];
        if (httpd_ws_get_fd_info(gServer, fd) != HTTPD_WS_CLIENT_WEBSOCKET ||
            httpd_sess_get_ctx(gServer, fd) != nullptr) {
            continue;
        }
        { Text t(gBuf, sizeof(gBuf)); infoJson(t); sendTo(fd, t); }
        { Text t(gBuf, sizeof(gBuf)); schemaJson(t); sendTo(fd, t); }
        { Text t(gBuf, sizeof(gBuf)); settingsJson(t, s); sendTo(fd, t); }
        httpd_sess_set_ctx(gServer, fd, &greeted, [](void *) {});
    }
}

// Runs in the HTTP server task (httpd_queue_work).
void broadcast(void *)
{
    gWorkQueued = false;
    ControlTask::Snapshot s;
    if (!ControlTask::read(s)) return;
    greetNew(s);
    if (gSettingsChanged) {
        gSettingsChanged = false;
        Text t(gBuf, sizeof(gBuf));
        settingsJson(t, s);
        sendAll(t);
    }
    Text t(gBuf, sizeof(gBuf));
    telemetryJson(t, s);
    sendAll(t);
}

void notice(const char *text, bool ok)
{
    char buf[160];
    Text t(buf, sizeof(buf));
    t.add("{\"type\":\"notice\",\"text\":\"%s\",\"ok\":%s}", text, ok ? "true" : "false");
    sendAll(t);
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

void handleMessage(const char *msg)
{
    const char *cmd = valueOf(msg, "cmd");
    if (isString(cmd, "set")) {
        const char *key = valueOf(msg, "key"), *val = valueOf(msg, "value");
        for (int i = 0; key && val && i < P_COUNT; ++i) {
            if (!isString(key, kBalanceParams[i].key)) continue;
            char *end     = nullptr;
            const float v = strtof(val, &end);
            if (end != val) ControlTask::setParam(i, v);
            gSettingsChanged = true;
        }
    } else if (isString(cmd, "pause")) {
        const char *v = valueOf(msg, "paused");
        if (v && strncmp(v, "false", 5) == 0) {
            if (!ControlTask::balance()) notice("Not ready", false);
        } else {
            ControlTask::stop();
        }
    } else if (isString(cmd, "save")) {
        ControlTask::Snapshot s;
        const bool idle = ControlTask::read(s) && s.state == RunState::Disabled;
        const bool ok   = idle && Settings::saveBalance(s.params);
        notice(ok ? "Saved" : idle ? "Not saved (flash error)" : "Pause first: saving stalls the control loop", ok);
        gSettingsChanged = true;
    } else if (isString(cmd, "load") || isString(cmd, "defaults")) {
        BalanceParams p;
        if (isString(cmd, "load")) p = Settings::loadBalance();
        for (int i = 0; i < P_COUNT; ++i) ControlTask::setParam(i, p.v[i]);
        gSettingsChanged = true;
    } else if (isString(cmd, "motorRetry")) {
        ControlTask::startDrivers();
    }
}

// Joystick, binary: 0x01, int16 x (right), int16 y (forward), little-endian,
// 32767 = full. Re-sent every 100 ms while held: let go, or lose the
// connection, and the robot stops.
void handleBinary(const uint8_t *d, size_t len)
{
    if (len != 5 || d[0] != 0x01) return;
    const auto axis = [](const uint8_t *p) {
        return static_cast<int16_t>(p[0] | (p[1] << 8)) / 32767.0f;
    };
    ControlTask::drive(axis(&d[3]), -axis(&d[1]), 350);
}

esp_err_t wsHandler(httpd_req_t *req)
{
    if (req->method == HTTP_GET) return ESP_OK;  // handshake; broadcast() greets new clients
    uint8_t buf[200];
    httpd_ws_frame_t f = {};
    f.type             = HTTPD_WS_TYPE_TEXT;
    esp_err_t err      = httpd_ws_recv_frame(req, &f, 0);
    if (err != ESP_OK) return err;
    if (f.len >= sizeof(buf)) return ESP_FAIL;  // nothing we use is that long: close
    f.payload = buf;
    if (f.len > 0) err = httpd_ws_recv_frame(req, &f, f.len);
    if (err == ESP_OK && f.type == HTTPD_WS_TYPE_TEXT) {
        buf[f.len] = '\0';
        handleMessage(reinterpret_cast<char *>(buf));
    } else if (err == ESP_OK && f.type == HTTPD_WS_TYPE_BINARY) {
        handleBinary(buf, f.len);
    }
    return err;
}

esp_err_t pageHandler(httpd_req_t *req)
{
    httpd_resp_set_type(req, "text/html");
    httpd_resp_set_hdr(req, "Content-Encoding", "gzip");
    httpd_resp_set_hdr(req, "Cache-Control", "no-cache");
    return httpd_resp_send(req, reinterpret_cast<const char *>(WEB_INDEX_HTML_GZ), WEB_INDEX_HTML_GZ_LEN);
}

// Captive portal: the network has no internet, so a phone with mobile data on
// would look for the page there. Every name resolves to the robot and every
// other address redirects to the page, so the phone offers "Sign in to
// network", which opens it over WiFi.
esp_err_t redirectHandler(httpd_req_t *req, httpd_err_code_t)
{
    httpd_resp_set_status(req, "302 Found");
    httpd_resp_set_hdr(req, "Location", "http://192.168.4.1/");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    return httpd_resp_send(req, nullptr, 0);
}

// A password of its own per robot, made once: nothing secret in the repo.
void loadPassword()
{
    Preferences p;
    if (!p.begin("sbr", false)) return;
    if (p.getString("apPass", gPassword, sizeof(gPassword)) < 8) {
        snprintf(gPassword, sizeof(gPassword), "%08lu", static_cast<unsigned long>(esp_random() % 100000000u));
        p.putString("apPass", gPassword);
    }
    p.end();
}

void webTask(void *)
{
    loadPassword();
    WiFi.persistent(false);
    WiFi.mode(WIFI_AP);
    if (strlen(gPassword) < 8 || !WiFi.softAP(kSsid, gPassword)) {
        Serial.println("WEB: access point FAILED");
        vTaskDelete(nullptr);
    }

    httpd_config_t c   = HTTPD_DEFAULT_CONFIG();
    c.core_id          = 0;
    c.task_priority    = 4;
    c.stack_size       = 8192;
    c.lru_purge_enable = true;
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
    page.handler     = pageHandler;
    httpd_register_uri_handler(gServer, &page);
    httpd_register_err_handler(gServer, HTTPD_404_NOT_FOUND, redirectHandler);
    if (!gDns.start(53, "*", WiFi.softAPIP())) Serial.println("WEB: DNS FAILED (no sign-in prompt)");
    WebInterface::print(false);

    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(kTelemetryMs));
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

void WebInterface::print(bool json)
{
    Serial.printf("WEB: WiFi \"%s\", password %s, http://%s/ (%d connected)\n", kSsid, gPassword,
                  WiFi.softAPIP().toString().c_str(), WiFi.softAPgetStationNum());
    ControlTask::Snapshot s;
    if (!json || !ControlTask::read(s)) return;
    static char buf[4096];
    { Text t(buf, sizeof(buf)); infoJson(t); Serial.println(buf); }
    { Text t(buf, sizeof(buf)); schemaJson(t); Serial.println(buf); }
    { Text t(buf, sizeof(buf)); settingsJson(t, s); Serial.println(buf); }
    { Text t(buf, sizeof(buf)); telemetryJson(t, s); Serial.println(buf); }
}
