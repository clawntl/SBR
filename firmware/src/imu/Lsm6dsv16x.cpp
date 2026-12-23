#include "imu/Lsm6dsv16x.h"

#include <Arduino.h>
#include <driver/gpio.h>
#include <driver/spi_master.h>
#include <string.h>

#include "PinConfig.h"
#include "util/Hot.h"
#include "util/RunOnCore.h"

namespace {

constexpr spi_host_device_t kHost = SPI2_HOST;
// No DMA: transfers are register reads and, from Stage 2, FIFO bursts of a
// few words; the SPI FIFO holds 64 bytes (SOC_SPI_MAXIMUM_BUFFER_SIZE).
constexpr int kMaxTransfer = 64;
static_assert(Lsm6dsv16x::kMaxWordsPerRead * 7 <= kMaxTransfer, "FIFO burst exceeds SPI buffer");

spi_device_handle_t gDev = nullptr;
stmdev_ctx_t gCtx    = {};

int32_t spiWrite(void *, uint8_t reg, const uint8_t *buf, uint16_t len)
{
    if (gDev == nullptr || len > kMaxTransfer) return -1;
    spi_transaction_t t = {};
    t.addr      = reg & 0x7F;
    t.length    = static_cast<size_t>(len) * 8;
    t.tx_buffer = buf;
    return spi_device_polling_transmit(gDev, &t) == ESP_OK ? 0 : -1;
}

SBR_HOT int32_t spiRead(void *, uint8_t reg, uint8_t *buf, uint16_t len)
{
    if (gDev == nullptr || len > kMaxTransfer) return -1;
    spi_transaction_t t = {};
    t.addr      = reg | 0x80;  // read bit (spec §5.1)
    t.length    = static_cast<size_t>(len) * 8;
    t.rx_buffer = buf;
    return spi_device_polling_transmit(gDev, &t) == ESP_OK ? 0 : -1;
}

void delayMs(uint32_t ms) { vTaskDelay(pdMS_TO_TICKS(ms)); }

struct InitResult {
    esp_err_t err;
    const char *step;
};

void initOnCore1(void *p)
{
    InitResult &r = *static_cast<InitResult *>(p);

    // CS high before any other SPI traffic (spec §5.1): a low CS at power-up
    // would leave the IMU deciding between its I2C and SPI interfaces.
    gpio_set_level(PIN_IMU_CS, 1);
    gpio_set_direction(PIN_IMU_CS, GPIO_MODE_OUTPUT);

    spi_bus_config_t bus = {};
    bus.mosi_io_num     = PIN_IMU_MOSI;
    bus.miso_io_num     = PIN_IMU_MISO;
    bus.sclk_io_num     = PIN_IMU_SCK;
    bus.quadwp_io_num   = -1;
    bus.quadhd_io_num   = -1;
    bus.max_transfer_sz = kMaxTransfer;
    r.err  = spi_bus_initialize(kHost, &bus, SPI_DMA_DISABLED);
    r.step = "spi_bus_initialize";
    if (r.err != ESP_OK) return;

    spi_device_interface_config_t dev = {};
    dev.address_bits   = 8;  // register address (+ read bit) as the address phase
    dev.mode           = 3;  // CPOL = CPHA = 1; the LSM6DSV16X also takes mode 0
    dev.clock_speed_hz = static_cast<int>(Lsm6dsv16x::kSpiClockHz);
    dev.spics_io_num   = PIN_IMU_CS;
    dev.queue_size     = 1;
    r.err  = spi_bus_add_device(kHost, &dev, &gDev);
    r.step = "spi_bus_add_device";
    if (r.err != ESP_OK) {
        gDev = nullptr;
        spi_bus_free(kHost);
    }
}

}  // namespace

bool Lsm6dsv16x::begin()
{
    InitResult r = {ESP_FAIL, "task create"};
    RunOnCore::run(1, initOnCore1, &r, "imu init");
    if (r.err != ESP_OK) {
        Serial.printf("IMU: %s failed: %s\n", r.step, esp_err_to_name(r.err));
        return false;
    }

    gCtx.write_reg = spiWrite;
    gCtx.read_reg  = spiRead;
    gCtx.mdelay    = delayMs;
    gCtx.handle    = nullptr;

    int actualKhz = 0;
    spi_device_get_actual_freq(gDev, &actualKhz);
    Serial.printf("IMU: SPI2 mode 3, %d kHz, CS %d SCK %d MOSI %d MISO %d\n", actualKhz,
                  PIN_IMU_CS, PIN_IMU_SCK, PIN_IMU_MOSI, PIN_IMU_MISO);
    return true;
}

bool Lsm6dsv16x::readWhoAmI(uint8_t &id)
{
    id = 0;
    return lsm6dsv16x_get_device_id(&gCtx, &id) == 0;
}

namespace {

using Step = ImuRecovery::StepResult;

int8_t gFreqFine = 0;
// Its registers after a reset, and set up: from the first set-up at start-up.
ImuRegs gDefaults, gConfigured;
bool gHaveRegs = false;

Step done(int32_t ret) { return ret == 0 ? Step::Ok : Step::Failed; }

// The set-up (spec §5.1), in order: configure() runs it at start-up, the
// control task a step per cycle when the IMU lost it (§5.5). So no waiting in
// here; a step that isn't finished says Busy and runs again.
struct ConfigStep {
    const char *name;
    Step (*run)(const stmdev_ctx_t *c);
};

const ConfigStep kConfig[] = {
    // 1. Software reset, then wait for it to complete (as ST's
    // lsm6dsv16x_sw_reset, which waits inside).
    {"power down", [](auto *c) {
         return done(lsm6dsv16x_set_xl_data_rate(c, LSM6DSV16X_ODR_OFF) |
                     lsm6dsv16x_set_gy_data_rate(c, LSM6DSV16X_ODR_OFF));
     }},
    {"software reset", [](auto *c) {
         lsm6dsv16x_ctrl3_t r = {};
         r.sw_reset           = 1;
         return done(lsm6dsv16x_write_reg(c, LSM6DSV16X_CTRL3, reinterpret_cast<uint8_t *>(&r), 1));
     }},
    {"reset done", [](auto *c) {
         lsm6dsv16x_ctrl3_t r = {};
         if (lsm6dsv16x_read_reg(c, LSM6DSV16X_CTRL3, reinterpret_cast<uint8_t *>(&r), 1) != 0) return Step::Failed;
         return r.sw_reset ? Step::Busy : Step::Ok;
     }},
    {"read the start-up values", [](auto *) {
         return gHaveRegs || Lsm6dsv16x::readRegs(gDefaults) ? Step::Ok : Step::Failed;
     }},
    // Interface: push-pull, active-high interrupt pins; I2C/I3C off (SPI only).
    {"IF_CFG", [](auto *c) {
         lsm6dsv16x_if_cfg_t r = {};
         if (lsm6dsv16x_read_reg(c, LSM6DSV16X_IF_CFG, reinterpret_cast<uint8_t *>(&r), 1) != 0) return Step::Failed;
         r.pp_od           = 0;
         r.h_lactive       = 0;
         r.i2c_i3c_disable = 1;
         return done(lsm6dsv16x_write_reg(c, LSM6DSV16X_IF_CFG, reinterpret_cast<uint8_t *>(&r), 1));
     }},
    // 2. BDU on, auto-increment on.
    {"BDU", [](auto *c) { return done(lsm6dsv16x_set_block_data_update(c, PROPERTY_ENABLE)); }},
    {"auto-increment", [](auto *c) { return done(lsm6dsv16x_set_auto_increment(c, PROPERTY_ENABLE)); }},
    // 3, 4. Full scales.
    {"accel +-8 g", [](auto *c) { return done(lsm6dsv16x_set_xl_full_scale(c, LSM6DSV16X_8g)); }},
    {"gyro +-2000 dps", [](auto *c) { return done(lsm6dsv16x_set_gy_full_scale(c, LSM6DSV16X_2000dps)); }},
    // 6. SFLP at 480 Hz, nothing of it in the FIFO: its gravity vector goes in
    // only for Stage 3's diagnostics (setGravityBatch, `diag on`).
    {"SFLP 480 Hz", [](auto *c) { return done(lsm6dsv16x_set_sflp_data_rate(c, LSM6DSV16X_SFLP_480Hz)); }},
    {"SFLP enable", [](auto *c) { return done(lsm6dsv16x_set_sflp_game_rotation(c, PROPERTY_ENABLE)); }},
    {"SFLP batch off", [](auto *c) {
         const lsm6dsv16x_fifo_sflp_raw_t off = {};
         return done(lsm6dsv16x_set_fifo_sflp_batch(c, off));
     }},
    // 7, 8. FIFO: accel and gyro at 960 Hz, timestamps, watermark, INT1.
    {"FIFO accel", [](auto *c) { return done(lsm6dsv16x_set_fifo_xl_batch(c, LSM6DSV16X_XL_BATCHED_AT_960Hz)); }},
    {"FIFO gyro", [](auto *c) { return done(lsm6dsv16x_set_fifo_gy_batch(c, LSM6DSV16X_GY_BATCHED_AT_960Hz)); }},
    {"timestamp", [](auto *c) { return done(lsm6dsv16x_set_timestamp(c, PROPERTY_ENABLE)); }},
    {"FIFO timestamp", [](auto *c) { return done(lsm6dsv16x_set_fifo_timestamp_batch(c, LSM6DSV16X_TMSTMP_DEC_1)); }},
    {"FIFO watermark", [](auto *c) { return done(lsm6dsv16x_set_fifo_watermark(c, Lsm6dsv16x::kFifoWatermarkWords)); }},
    {"INT1 route", [](auto *c) {
         lsm6dsv16x_pin_int_route_t int1 = {};
         int1.fifo_th                    = 1;
         return done(lsm6dsv16x_set_pin_int1_route(c, &int1));
     }},
    {"FIFO continuous", [](auto *c) { return done(lsm6dsv16x_set_fifo_mode(c, LSM6DSV16X_STREAM_MODE)); }},
    {"accel HP mode", [](auto *c) { return done(lsm6dsv16x_set_xl_mode(c, LSM6DSV16X_XL_HIGH_PERFORMANCE_MD)); }},
    {"gyro HP mode", [](auto *c) { return done(lsm6dsv16x_set_gy_mode(c, LSM6DSV16X_GY_HIGH_PERFORMANCE_MD)); }},
    {"INTERNAL_FREQ_FINE", [](auto *c) { return done(lsm6dsv16x_get_odr_cal_reg(c, &gFreqFine)); }},
    // 5. Accel and gyro 960 Hz. Last, so data starts with everything else in
    // place, and together, so both start in the same cycle.
    {"960 Hz", [](auto *c) {
         return done(lsm6dsv16x_set_xl_data_rate(c, LSM6DSV16X_ODR_AT_960Hz) |
                     lsm6dsv16x_set_gy_data_rate(c, LSM6DSV16X_ODR_AT_960Hz));
     }},
    // Later set-ups must end up the same: noise can corrupt a write.
    {"read back", [](auto *) {
         ImuRegs r;
         if (!Lsm6dsv16x::readRegs(r)) return Step::Failed;
         if (!gHaveRegs) gConfigured = r;
         gHaveRegs = true;
         return r == gConfigured ? Step::Ok : Step::Failed;
     }},
};
constexpr int kConfigSteps = sizeof(kConfig) / sizeof(kConfig[0]);

}  // namespace

int Lsm6dsv16x::configSteps() { return kConfigSteps; }

ImuRecovery::StepResult Lsm6dsv16x::configStep(int i)
{
    return i >= 0 && i < kConfigSteps ? kConfig[i].run(&gCtx) : Step::Failed;
}

bool Lsm6dsv16x::loseSetup(bool corrupt)
{
    if (corrupt) return lsm6dsv16x_set_xl_data_rate(&gCtx, LSM6DSV16X_ODR_OFF) == 0;
    lsm6dsv16x_func_cfg_access_t r = {};
    r.sw_por                       = 1;
    return lsm6dsv16x_write_reg(&gCtx, LSM6DSV16X_FUNC_CFG_ACCESS, reinterpret_cast<uint8_t *>(&r), 1) == 0;
}

bool Lsm6dsv16x::readRegs(ImuRegs &r)
{
    return lsm6dsv16x_read_reg(&gCtx, ImuRegs::kFirst, r.v, ImuRegs::kCount) == 0;
}

bool Lsm6dsv16x::identify(ImuLoss &loss, ImuRegs &regs)
{
    uint8_t id = 0;
    if (!readWhoAmI(id) || id != LSM6DSV16X_ID || !readRegs(regs)) {
        // A corrupted write can leave another register bank selected, which
        // hides WHO_AM_I: back to the main one for the next try.
        lsm6dsv16x_set_mem_bank(&gCtx, LSM6DSV16X_MAIN_MEM_BANK);
        return false;
    }
    loss = imuLoss(regs, gDefaults, gConfigured);
    return true;
}

bool Lsm6dsv16x::configure()
{
    for (int i = 0, busy = 0; i < kConfigSteps;) {
        const Step r = configStep(i);
        if (r == Step::Failed || (r == Step::Busy && ++busy >= ImuRecovery::kMaxBusy)) {
            Serial.printf("IMU: configuration FAILED: %s\n", kConfig[i].name);
            return false;
        }
        if (r == Step::Busy) vTaskDelay(pdMS_TO_TICKS(1));
        else ++i;
    }
    Serial.printf("IMU: configured: +-8 g, +-2000 dps, 960 Hz HP, SFLP 480 Hz (not batched), FIFO wtm %u, "
                  "freq fine %d (ODR %.2f Hz)\n",
                  kFifoWatermarkWords, gFreqFine, kOdrHz * (1.0f + 0.0013f * gFreqFine));
    return true;
}

int8_t Lsm6dsv16x::freqFine() { return gFreqFine; }

bool Lsm6dsv16x::acquireBus()
{
    return gDev != nullptr && spi_device_acquire_bus(gDev, portMAX_DELAY) == ESP_OK;
}

// As lsm6dsv16x_get_fifo_status(), without going through ST's driver (in
// flash): FIFO_STATUS1 and 2 in one read.
SBR_HOT bool Lsm6dsv16x::readFifoStatus(lsm6dsv16x_fifo_status_t &status)
{
    uint8_t buf[2];
    if (spiRead(nullptr, LSM6DSV16X_FIFO_STATUS1, buf, 2) != 0) return false;
    lsm6dsv16x_fifo_status2_t s2;
    memcpy(&s2, &buf[1], 1);
    status.fifo_bdr   = s2.counter_bdr_ia;
    status.fifo_ovr   = s2.fifo_ovr_ia;
    status.fifo_full  = s2.fifo_full_ia;
    status.fifo_th    = s2.fifo_wtm_ia;
    status.fifo_level = static_cast<uint16_t>((buf[0] | (buf[1] << 8)) & 0x01FF);
    return true;
}

SBR_HOT bool Lsm6dsv16x::readFifoWords(uint8_t *buf, uint16_t words)
{
    if (words == 0 || words > kMaxWordsPerRead) return false;
    // FIFO_DATA_OUT_TAG..Z_H is 7 registers; with auto-increment the address
    // wraps from 0x7E back to 0x78, so one burst reads several words.
    return spiRead(nullptr, LSM6DSV16X_FIFO_DATA_OUT_TAG, buf, words * 7) == 0;
}

bool Lsm6dsv16x::setGravityBatch(bool on)
{
    lsm6dsv16x_fifo_sflp_raw_t sflp = {};
    sflp.gravity = on ? 1 : 0;
    return lsm6dsv16x_set_fifo_sflp_batch(&gCtx, sflp) == 0;
}

const stmdev_ctx_t &Lsm6dsv16x::ctx() { return gCtx; }
