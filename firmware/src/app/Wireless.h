#pragma once
// Wi-Fi: the robot's own network (access point), and optionally a network it
// joins (station), both at once by default.
//
// - Its own network is named SBR-XXXX (from the MAC) unless renamed.
// - Joined to a network with its own network switched off, it starts its own
//   network again after 30 s without the joined one (at power-up too).
// - resetToAp() (BOOT held 5 s while paused, or `wifi ap` on the console)
//   forgets the joined network and puts its own network back to the defaults.
//
// Every Wi-Fi call runs in the web task (poll(), every 100 ms): the requests
// below only queue work. Settings are kept in NVS ("wifi"), written only while
// the robot is paused (spec §8.2). The joined network's password never leaves
// the robot.

#include <stddef.h>
#include <stdint.h>

namespace Wireless {

enum class Sta : uint8_t {
    Off,         // no network to join
    Joining,     // trying a network for the first time (join())
    Connecting,  // trying the saved network (power-up, or it went away)
    Joined,
};

struct Net {
    char ssid[33];
    int8_t rssi;
    uint8_t channel;
    bool secure;
};

constexpr int kMaxNets = 16;

struct Status {
    // Its own network
    bool apOn;
    char apName[33];
    char apPass[64];  // shown on the page (Info), like the name
    uint8_t apClients;
    bool keepAp;  // stays on while joined
    // The network it joins
    Sta sta;
    char staSsid[33];
    uint32_t staIp;  // network order, as lwIP keeps it
    int8_t rssi;
    char host[40];   // mDNS name, without ".local"
    char fail[64];   // what went wrong last time (join, scan), or ""
    // Scan
    bool scanning;
    uint8_t netCount;
    Net nets[kMaxNets];
    uint32_t version;  // goes up on every change worth showing
};

// Web task, before anything else uses Wi-Fi. False if its own network failed.
bool start();
// Web task, every 100 ms.
void poll();

void read(Status &out);
uint32_t version();
// Requests: null if queued, else why not. The callers make sure the robot is
// paused first (motors off).
const char *scan();
const char *join(const char *ssid, const char *pass);
const char *forget();
const char *setAp(const char *name, const char *pass);  // pass "" keeps the old one
const char *setKeepAp(bool on);
// Forget the joined network, its own network back to the defaults.
void resetToAp();

// Console `wifi`.
void print();

}  // namespace Wireless
