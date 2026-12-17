// LidFlight sensor reader for Apple Silicon MacBooks.
// Reads only built-in hardware: Apple SPU accelerometer/gyroscope + lid angle.

#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOKitLib.h>
#include <IOKit/hid/IOHIDDevice.h>
#include <math.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define APPLE_VENDOR_PAGE 0xFF00
#define SENSOR_PAGE 0x0020
#define ACCEL_USAGE 3
#define GYRO_USAGE 9
#define LID_USAGE 138
#define APPLE_SENSOR_PRODUCT 0x8104
#define REPORT_BUFFER_SIZE 4096
#define ACCEL_REPORT_SIZE 22
#define ACCEL_DATA_OFFSET 6

static volatile sig_atomic_t g_running = 1;
static IOHIDDeviceRef g_accel_device = NULL;
static IOHIDDeviceRef g_gyro_device = NULL;
static IOHIDDeviceRef g_lid_device = NULL;
static uint8_t g_accel_report[REPORT_BUFFER_SIZE];
static uint8_t g_gyro_report[REPORT_BUFFER_SIZE];
static double g_ax = 0.0;
static double g_ay = 0.0;
static double g_az = -1.0;
static double g_filtered_ax = 0.0;
static double g_filtered_ay = 0.0;
static double g_filtered_az = -1.0;
static double g_gx = 0.0;
static double g_gy = 0.0;
static double g_gz = 0.0;
static double g_gyro_bias_x = 0.0;
static double g_gyro_bias_y = 0.0;
static double g_gyro_bias_z = 0.0;
static double g_gyro_bias_sum_x = 0.0;
static double g_gyro_bias_sum_y = 0.0;
static double g_gyro_bias_sum_z = 0.0;
static uint32_t g_gyro_bias_samples = 0;
static uint64_t g_sample_count = 0;
static uint64_t g_gyro_sample_count = 0;

// Mahony six-axis attitude filter. The accelerometer anchors gravity while the
// gyroscope supplies the otherwise-unobservable rotation around gravity.
static double g_qw = 1.0;
static double g_qx = 0.0;
static double g_qy = 0.0;
static double g_qz = 0.0;
static double g_error_integral_x = 0.0;
static double g_error_integral_y = 0.0;
static double g_error_integral_z = 0.0;
static double g_last_gyro_time = 0.0;
static int g_attitude_initialized = 0;

static void handle_signal(int signal_number) {
    (void)signal_number;
    g_running = 0;
}

static int property_int(io_service_t service, CFStringRef key, int fallback) {
    CFTypeRef value = IORegistryEntryCreateCFProperty(
        service, key, kCFAllocatorDefault, 0
    );
    if (!value) return fallback;

    int result = fallback;
    if (CFGetTypeID(value) == CFNumberGetTypeID()) {
        CFNumberGetValue((CFNumberRef)value, kCFNumberIntType, &result);
    }
    CFRelease(value);
    return result;
}

static CFNumberRef number_i32(int value) {
    int32_t v = (int32_t)value;
    return CFNumberCreate(kCFAllocatorDefault, kCFNumberSInt32Type, &v);
}

static void wake_spu_drivers(void) {
    CFMutableDictionaryRef matching = IOServiceMatching("AppleSPUHIDDriver");
    if (!matching) return;

    io_iterator_t iterator = IO_OBJECT_NULL;
    if (IOServiceGetMatchingServices(kIOMainPortDefault, matching, &iterator) != KERN_SUCCESS) {
        return;
    }

    io_service_t service;
    while ((service = IOIteratorNext(iterator))) {
        CFNumberRef reporting = number_i32(1);
        CFNumberRef power = number_i32(1);
        CFNumberRef interval = number_i32(5000); // 200 Hz driver reporting.
        if (reporting) {
            IORegistryEntrySetCFProperty(service, CFSTR("SensorPropertyReportingState"), reporting);
            CFRelease(reporting);
        }
        if (power) {
            IORegistryEntrySetCFProperty(service, CFSTR("SensorPropertyPowerState"), power);
            CFRelease(power);
        }
        if (interval) {
            IORegistryEntrySetCFProperty(service, CFSTR("ReportInterval"), interval);
            CFRelease(interval);
        }
        IOObjectRelease(service);
    }
    IOObjectRelease(iterator);
}

static int32_t read_i32_le(const uint8_t *bytes) {
    uint32_t value = ((uint32_t)bytes[0]) |
                     ((uint32_t)bytes[1] << 8) |
                     ((uint32_t)bytes[2] << 16) |
                     ((uint32_t)bytes[3] << 24);
    return (int32_t)value;
}

static void update_attitude(double dt) {
    const double accel_norm = sqrt(
        g_filtered_ax * g_filtered_ax +
        g_filtered_ay * g_filtered_ay +
        g_filtered_az * g_filtered_az
    );
    if (accel_norm < 0.3 || dt <= 0.0 || dt > 0.08) return;

    const double ax = g_filtered_ax / accel_norm;
    const double ay = g_filtered_ay / accel_norm;
    const double az = g_filtered_az / accel_norm;

    if (!g_attitude_initialized) {
        const double pitch = atan2(-ax, -az);
        const double roll = atan2(ay, -az);
        const double cp = cos(pitch * 0.5);
        const double sp = sin(pitch * 0.5);
        const double cr = cos(roll * 0.5);
        const double sr = sin(roll * 0.5);
        g_qw = cr * cp;
        g_qx = sr * cp;
        g_qy = cr * sp;
        g_qz = -sr * sp;
        g_attitude_initialized = 1;
        return;
    }

    double gx = g_gx * M_PI / 180.0;
    double gy = g_gy * M_PI / 180.0;
    double gz = g_gz * M_PI / 180.0;

    const double vx = 2.0 * (g_qx * g_qz - g_qw * g_qy);
    const double vy = 2.0 * (g_qw * g_qx + g_qy * g_qz);
    const double vz = g_qw * g_qw - g_qx * g_qx - g_qy * g_qy + g_qz * g_qz;
    const double ex = ay * (-vz) - az * (-vy);
    const double ey = az * (-vx) - ax * (-vz);
    const double ez = ax * (-vy) - ay * (-vx);

    const double kp = 1.0;
    const double ki = 0.04;
    g_error_integral_x += ki * ex * dt;
    g_error_integral_y += ki * ey * dt;
    g_error_integral_z += ki * ez * dt;
    gx += kp * ex + g_error_integral_x;
    gy += kp * ey + g_error_integral_y;
    gz += kp * ez + g_error_integral_z;

    const double half_dt = 0.5 * dt;
    const double dw = (-g_qx * gx - g_qy * gy - g_qz * gz) * half_dt;
    const double dx = ( g_qw * gx + g_qy * gz - g_qz * gy) * half_dt;
    const double dy = ( g_qw * gy - g_qx * gz + g_qz * gx) * half_dt;
    const double dz = ( g_qw * gz + g_qx * gy - g_qy * gx) * half_dt;
    g_qw += dw;
    g_qx += dx;
    g_qy += dy;
    g_qz += dz;

    const double q_norm = sqrt(
        g_qw * g_qw + g_qx * g_qx + g_qy * g_qy + g_qz * g_qz
    );
    if (q_norm > 0.0) {
        g_qw /= q_norm;
        g_qx /= q_norm;
        g_qy /= q_norm;
        g_qz /= q_norm;
    }
}

static void attitude_euler(double *roll, double *pitch, double *yaw) {
    const double sin_roll = 2.0 * (g_qw * g_qx + g_qy * g_qz);
    const double cos_roll = 1.0 - 2.0 * (g_qx * g_qx + g_qy * g_qy);
    *roll = atan2(sin_roll, cos_roll) * 180.0 / M_PI;

    double sin_pitch = 2.0 * (g_qw * g_qy - g_qz * g_qx);
    if (sin_pitch > 1.0) sin_pitch = 1.0;
    if (sin_pitch < -1.0) sin_pitch = -1.0;
    *pitch = asin(sin_pitch) * 180.0 / M_PI;

    const double sin_yaw = 2.0 * (g_qw * g_qz + g_qx * g_qy);
    const double cos_yaw = 1.0 - 2.0 * (g_qy * g_qy + g_qz * g_qz);
    *yaw = atan2(sin_yaw, cos_yaw) * 180.0 / M_PI;
}

static void accel_report_callback(
    void *context,
    IOReturn result,
    void *sender,
    IOHIDReportType report_type,
    uint32_t report_id,
    uint8_t *report,
    CFIndex report_length
) {
    (void)context;
    (void)sender;
    (void)report_type;
    (void)report_id;
    if (result != kIOReturnSuccess || report_length != ACCEL_REPORT_SIZE) return;

    const int offset = ACCEL_DATA_OFFSET;
    g_ax = (double)read_i32_le(report + offset) / 65536.0;
    g_ay = (double)read_i32_le(report + offset + 4) / 65536.0;
    g_az = (double)read_i32_le(report + offset + 8) / 65536.0;

    // A small low-pass filter makes the whole-computer gesture feel intentional.
    const double alpha = g_sample_count == 0 ? 1.0 : 0.16;
    g_filtered_ax += alpha * (g_ax - g_filtered_ax);
    g_filtered_ay += alpha * (g_ay - g_filtered_ay);
    g_filtered_az += alpha * (g_az - g_filtered_az);
    g_sample_count++;
}

static void gyro_report_callback(
    void *context,
    IOReturn result,
    void *sender,
    IOHIDReportType report_type,
    uint32_t report_id,
    uint8_t *report,
    CFIndex report_length
) {
    (void)context;
    (void)sender;
    (void)report_type;
    (void)report_id;
    if (result != kIOReturnSuccess || report_length != ACCEL_REPORT_SIZE) return;

    const int offset = ACCEL_DATA_OFFSET;
    const double raw_gx = (double)read_i32_le(report + offset) / 65536.0;
    const double raw_gy = (double)read_i32_le(report + offset + 4) / 65536.0;
    const double raw_gz = (double)read_i32_le(report + offset + 8) / 65536.0;
    g_gyro_sample_count++;

    const double now = CFAbsoluteTimeGetCurrent();

    // Measure stationary zero bias for roughly the first 0.6 seconds. The
    // preflight screen naturally gives this calibration time before takeoff.
    if (g_gyro_bias_samples < 120) {
        g_gyro_bias_sum_x += raw_gx;
        g_gyro_bias_sum_y += raw_gy;
        g_gyro_bias_sum_z += raw_gz;
        g_gyro_bias_samples++;
        if (g_gyro_bias_samples == 120) {
            g_gyro_bias_x = g_gyro_bias_sum_x / 120.0;
            g_gyro_bias_y = g_gyro_bias_sum_y / 120.0;
            g_gyro_bias_z = g_gyro_bias_sum_z / 120.0;
        }
        g_gx = 0.0;
        g_gy = 0.0;
        g_gz = 0.0;
        g_last_gyro_time = now;
        return;
    }

    g_gx = raw_gx - g_gyro_bias_x;
    g_gy = raw_gy - g_gyro_bias_y;
    g_gz = raw_gz - g_gyro_bias_z;

    // Very slow background adaptation handles temperature drift, but only
    // while angular velocity is low enough to be sensor noise.
    if (sqrt(g_gx * g_gx + g_gy * g_gy + g_gz * g_gz) < 0.7) {
        const double adapt = 0.001;
        g_gyro_bias_x += adapt * (raw_gx - g_gyro_bias_x);
        g_gyro_bias_y += adapt * (raw_gy - g_gyro_bias_y);
        g_gyro_bias_z += adapt * (raw_gz - g_gyro_bias_z);
    }

    if (g_last_gyro_time > 0.0) update_attitude(now - g_last_gyro_time);
    g_last_gyro_time = now;
}

static void discover_sensors(void) {
    CFMutableDictionaryRef matching = IOServiceMatching("AppleSPUHIDDevice");
    if (!matching) return;

    io_iterator_t iterator = IO_OBJECT_NULL;
    if (IOServiceGetMatchingServices(kIOMainPortDefault, matching, &iterator) != KERN_SUCCESS) {
        return;
    }

    io_service_t service;
    while ((service = IOIteratorNext(iterator))) {
        const int usage_page = property_int(service, CFSTR("PrimaryUsagePage"), 0);
        const int usage = property_int(service, CFSTR("PrimaryUsage"), 0);
        const int product = property_int(service, CFSTR("ProductID"), 0);

        if (product == APPLE_SENSOR_PRODUCT &&
            ((usage_page == APPLE_VENDOR_PAGE && (usage == ACCEL_USAGE || usage == GYRO_USAGE)) ||
             (usage_page == SENSOR_PAGE && usage == LID_USAGE))) {
            IOHIDDeviceRef device = IOHIDDeviceCreate(kCFAllocatorDefault, service);
            if (device && IOHIDDeviceOpen(device, kIOHIDOptionsTypeNone) == kIOReturnSuccess) {
                if (usage == ACCEL_USAGE && !g_accel_device) {
                    g_accel_device = device;
                    IOHIDDeviceRegisterInputReportCallback(
                        device,
                        g_accel_report,
                        REPORT_BUFFER_SIZE,
                        accel_report_callback,
                        NULL
                    );
                    IOHIDDeviceScheduleWithRunLoop(
                        device,
                        CFRunLoopGetCurrent(),
                        kCFRunLoopDefaultMode
                    );
                } else if (usage == GYRO_USAGE && !g_gyro_device) {
                    g_gyro_device = device;
                    IOHIDDeviceRegisterInputReportCallback(
                        device,
                        g_gyro_report,
                        REPORT_BUFFER_SIZE,
                        gyro_report_callback,
                        NULL
                    );
                    IOHIDDeviceScheduleWithRunLoop(
                        device,
                        CFRunLoopGetCurrent(),
                        kCFRunLoopDefaultMode
                    );
                } else if (usage == LID_USAGE && !g_lid_device) {
                    g_lid_device = device;
                } else {
                    IOHIDDeviceClose(device, kIOHIDOptionsTypeNone);
                    CFRelease(device);
                }
            } else if (device) {
                CFRelease(device);
            }
        }
        IOObjectRelease(service);
    }
    IOObjectRelease(iterator);
}

static double read_lid_angle(void) {
    if (!g_lid_device) return -1.0;
    uint8_t report[8] = {0};
    CFIndex length = sizeof(report);
    IOReturn result = IOHIDDeviceGetReport(
        g_lid_device,
        kIOHIDReportTypeFeature,
        1,
        report,
        &length
    );
    if (result != kIOReturnSuccess || length < 3) return -1.0;
    const uint16_t raw = ((uint16_t)report[2] << 8) | report[1];
    return (double)(raw & 0x01FF);
}

static void cleanup(void) {
    if (g_accel_device) {
        IOHIDDeviceUnscheduleFromRunLoop(
            g_accel_device,
            CFRunLoopGetCurrent(),
            kCFRunLoopDefaultMode
        );
        IOHIDDeviceClose(g_accel_device, kIOHIDOptionsTypeNone);
        CFRelease(g_accel_device);
        g_accel_device = NULL;
    }
    if (g_gyro_device) {
        IOHIDDeviceUnscheduleFromRunLoop(
            g_gyro_device,
            CFRunLoopGetCurrent(),
            kCFRunLoopDefaultMode
        );
        IOHIDDeviceClose(g_gyro_device, kIOHIDOptionsTypeNone);
        CFRelease(g_gyro_device);
        g_gyro_device = NULL;
    }
    if (g_lid_device) {
        IOHIDDeviceClose(g_lid_device, kIOHIDOptionsTypeNone);
        CFRelease(g_lid_device);
        g_lid_device = NULL;
    }
}

int main(int argc, char **argv) {
    (void)argc;
    (void)argv;
    signal(SIGINT, handle_signal);
    signal(SIGTERM, handle_signal);
    signal(SIGPIPE, handle_signal);
    setvbuf(stdout, NULL, _IOLBF, 0);

    wake_spu_drivers();
    discover_sensors();

    fprintf(
        stdout,
        "{\"type\":\"status\",\"accelerometer\":%s,\"gyroscope\":%s,\"lid\":%s,\"root\":%s}\n",
        g_accel_device ? "true" : "false",
        g_gyro_device ? "true" : "false",
        g_lid_device ? "true" : "false",
        geteuid() == 0 ? "true" : "false"
    );

    double lid_angle = read_lid_angle();
    while (g_running) {
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1.0 / 120.0, false);

        const double latest_lid = read_lid_angle();
        if (latest_lid >= 0.0) lid_angle = latest_lid;

        double roll = 0.0;
        double pitch = 0.0;
        double yaw = 0.0;
        if (g_attitude_initialized) {
            attitude_euler(&roll, &pitch, &yaw);
        } else {
            const double yz = sqrt(g_filtered_ay * g_filtered_ay + g_filtered_az * g_filtered_az);
            pitch = atan2(-g_filtered_ax, yz) * 180.0 / M_PI;
            roll = atan2(g_filtered_ay, -g_filtered_az) * 180.0 / M_PI;
        }

        fprintf(
            stdout,
            "{\"type\":\"sensor\",\"roll\":%.4f,\"pitch\":%.4f,\"yaw\":%.4f,\"lid\":%.2f,"
            "\"quat\":[%.7f,%.7f,%.7f,%.7f],"
            "\"accel\":[%.5f,%.5f,%.5f],\"gyro\":[%.5f,%.5f,%.5f],"
            "\"samples\":%llu,\"gyroSamples\":%llu,"
            "\"accelerometerAvailable\":%s,\"gyroscopeAvailable\":%s,\"lidAvailable\":%s}\n",
            isfinite(roll) ? roll : 0.0,
            isfinite(pitch) ? pitch : 0.0,
            isfinite(yaw) ? yaw : 0.0,
            lid_angle,
            g_qw,
            g_qx,
            g_qy,
            g_qz,
            g_ax,
            g_ay,
            g_az,
            g_gx,
            g_gy,
            g_gz,
            g_sample_count,
            g_gyro_sample_count,
            g_accel_device ? "true" : "false",
            g_gyro_device ? "true" : "false",
            g_lid_device ? "true" : "false"
        );
        usleep(8000); // Web side receives roughly 60 Hz after run-loop time.
    }

    cleanup();
    return 0;
}
