#include <Arduino.h>
#include <ArduinoJson.h>
#include <ESPAsyncWebServer.h>
#include <LittleFS.h>
#include <NimBLEDevice.h>
#include <Update.h>
#include <WiFi.h>

extern "C" {
#include "tiny_erd.h"
#include "tiny_gea2_erd_client.h"
#include "tiny_gea2_interface.h"
#include "tiny_gea3_erd_client.h"
#include "tiny_gea3_interface.h"
#include "tiny_gea_constants.h"
#include "tiny_timer.h"
}

#include "board_pins.h"
#include "tiny_esp32_hal.h"

namespace {

constexpr const char* FW_VERSION = "1.1.0-rev2.2";
constexpr const char* BLE_DEVICE_NAME = "GE-Scanner";
constexpr const char* WIFI_AP_SSID = "GE-Scanner";
constexpr const char* WIFI_AP_PASS = "12345678";

constexpr const char* SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
constexpr const char* CHAR_RX_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
constexpr const char* CHAR_TX_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
constexpr const char* CHAR_STATUS_UUID = "6e400004-b5a3-f393-e0a9-e50e24dcca9e";

constexpr uint8_t DEFAULT_SRC_ADDR = 0xBB;
constexpr uint8_t DEFAULT_DST_ADDR = tiny_gea_broadcast_address;  // 0xFF auto-discover

enum class ModeConfig : uint8_t { AUTO = 0, GEA2 = 1, GEA3 = 2 };
enum class ActiveBus : uint8_t { NONE = 0, GEA2 = 1, GEA3 = 2 };

// BLE globals
NimBLEServer* g_server = nullptr;
NimBLECharacteristic* g_txChar = nullptr;
NimBLECharacteristic* g_rxChar = nullptr;
NimBLECharacteristic* g_statusChar = nullptr;
volatile bool g_bleConnected = false;

// Wi-Fi SoftAP + AsyncHTTP + WebSocket globals
AsyncWebServer g_httpServer(80);
AsyncWebSocket g_ws("/ws");
bool g_wifiApActive = false;
bool g_fsReady = false;
String g_apIp = "192.168.4.1";

// Thread-safe RX command queue (NimBLE task / AsyncTCP task -> main loop)
portMUX_TYPE g_cmdMux = portMUX_INITIALIZER_UNLOCKED;
constexpr size_t CMD_QUEUE_CAP = 16;
String g_cmdQueue[CMD_QUEUE_CAP];
size_t g_cmdHead = 0;
size_t g_cmdTail = 0;

// TX message queues (main loop -> BLE Notify & WebSocket textAll)
constexpr size_t TX_QUEUE_CAP = 32;
String g_bleTxQueue[TX_QUEUE_CAP];
size_t g_bleTxHead = 0;
size_t g_bleTxTail = 0;

String g_wsTxQueue[TX_QUEUE_CAP];
size_t g_wsTxHead = 0;
size_t g_wsTxTail = 0;

// Hardware & protocol state
Esp32TinyUart g_uart(Serial1);
bool g_serial0Active = true;

tiny_timer_group_t g_clientTimerGroup;
tiny_gea2_interface_t g_gea2If;
tiny_gea3_interface_t g_gea3If;
tiny_gea2_erd_client_t g_gea2Client;
tiny_gea3_erd_client_t g_gea3Client;

uint8_t g_sendQueueBuf[512];
uint8_t g_rxBuf[255];
uint8_t g_clientQueueBuf[1024];

tiny_event_subscription_t g_gea2RawSub;
tiny_event_subscription_t g_gea3RawSub;
tiny_event_subscription_t g_gea2ClientSub;
tiny_event_subscription_t g_gea3ClientSub;

ModeConfig g_modeConfig = ModeConfig::AUTO;
ActiveBus g_activeBus = ActiveBus::NONE;
ActiveBus g_probeBus = ActiveBus::GEA2;
bool g_busLocked = false;
bool g_busConnected = false;
bool g_sniffMode = false;
uint8_t g_srcAddr = DEFAULT_SRC_ADDR;
uint8_t g_dstAddr = DEFAULT_DST_ADDR;
uint32_t g_rxPackets = 0;
uint32_t g_txPackets = 0;
uint32_t g_lastActivityMs = 0;
uint32_t g_lastProbeSwitchMs = 0;
uint32_t g_lastSubKeepaliveMs = 0;
uint32_t g_lastStatusPushMs = 0;
uint32_t g_lastWsCleanupMs = 0;

// Sequential scan state
bool g_scanActive = false;
uint16_t g_scanCurrent = 0;
uint16_t g_scanEnd = 0;
uint32_t g_lastScanStepMs = 0;

constexpr uint16_t COMMON_DIAG_ERDS[] = {
    0x0001, 0x0002, 0x0004, 0x0007, 0x0008, 0x0035, 0x0099, 0x0100, 0x0103, 0x0106,
    0x2000, 0x2001, 0x2002, 0x2007, 0x200A, 0x2012, 0x2015, 0x2016,
    0x1001, 0x1004, 0x1005, 0x1006, 0x100A, 0x1013, 0x1015,
    0x3001, 0x3008, 0x300E, 0x301C, 0x3037,
};
bool g_commonScanActive = false;
size_t g_commonScanIdx = 0;

const char* OTA_HTML = R"HTML(
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>GE-Scanner OTA Update</title>
  <style>
    body { font-family: system-ui, sans-serif; background:#0f172a; color:#f8fafc; margin:2rem auto; max-width:460px; padding:0 1rem; }
    .card { background:#1e293b; border-radius:12px; padding:1.5rem; border:1px solid #334155; }
    h1 { font-size:1.25rem; margin-top:0; }
    input[type=file] { width:100%; margin:1rem 0; color:#cbd5e1; }
    button { width:100%; padding:0.75rem; border:none; border-radius:8px; background:#38bdf8; color:#0f172a; font-weight:700; cursor:pointer; }
    .note { color:#94a3b8; font-size:0.875rem; margin-top:1rem; }
  </style>
</head>
<body>
  <div class="card">
    <h1>GE-Scanner Wi-Fi OTA Update</h1>
    <p>Upload compiled PlatformIO <code>firmware.bin</code>:</p>
    <form method="POST" action="/update" enctype="multipart/form-data">
      <input type="file" name="firmware" accept=".bin" required>
      <button type="submit">Flash Firmware</button>
    </form>
    <p class="note"><a href="/" style="color:#38bdf8">Back to GE-Scanner App</a></p>
  </div>
</body>
</html>
)HTML";

void pushCommandFromAnySource(const String& raw) {
  portENTER_CRITICAL(&g_cmdMux);
  size_t next = (g_cmdTail + 1) % CMD_QUEUE_CAP;
  if (next != g_cmdHead) {
    g_cmdQueue[g_cmdTail] = raw;
    g_cmdTail = next;
  }
  portEXIT_CRITICAL(&g_cmdMux);
}

void enqueueTxLine(const String& line) {
  if (g_bleConnected) {
    String msg = line;
    if (!msg.endsWith("\n")) msg += '\n';
    size_t next = (g_bleTxTail + 1) % TX_QUEUE_CAP;
    if (next == g_bleTxHead) {
      g_bleTxHead = (g_bleTxHead + 1) % TX_QUEUE_CAP;
    }
    g_bleTxQueue[g_bleTxTail] = msg;
    g_bleTxTail = next;
  }

  if (g_ws.count() > 0) {
    String clean = line;
    clean.trim();
    size_t next = (g_wsTxTail + 1) % TX_QUEUE_CAP;
    if (next == g_wsTxHead) {
      g_wsTxHead = (g_wsTxHead + 1) % TX_QUEUE_CAP;
    }
    g_wsTxQueue[g_wsTxTail] = clean;
    g_wsTxTail = next;
  }
}

void sendLog(const String& text) {
  if (g_serial0Active) {
    Serial.println("[LOG] " + text);
  }
  if (!g_bleConnected && g_ws.count() == 0) return;
  JsonDocument doc;
  doc["t"] = "log";
  doc["msg"] = text;
  String out;
  serializeJson(doc, out);
  enqueueTxLine(out);
}

String toHex(const void* data, size_t len) {
  const auto* bytes = static_cast<const uint8_t*>(data);
  String s;
  s.reserve(len * 2);
  char buf[3];
  for (size_t i = 0; i < len; i++) {
    snprintf(buf, sizeof(buf), "%02X", bytes[i]);
    s += buf;
  }
  return s;
}

bool parseHex(const String& hex, uint8_t* out, size_t maxLen, size_t& outLen) {
  String clean = hex;
  clean.trim();
  if (clean.startsWith("0x") || clean.startsWith("0X")) {
    clean = clean.substring(2);
  }
  if (clean.length() == 0 || (clean.length() % 2) != 0) return false;
  size_t n = clean.length() / 2;
  if (n > maxLen) return false;
  for (size_t i = 0; i < n; i++) {
    char hi = clean[i * 2];
    char lo = clean[i * 2 + 1];
    auto hexVal = [](char c) -> int {
      if (c >= '0' && c <= '9') return c - '0';
      if (c >= 'a' && c <= 'f') return c - 'a' + 10;
      if (c >= 'A' && c <= 'F') return c - 'A' + 10;
      return -1;
    };
    int h = hexVal(hi);
    int l = hexVal(lo);
    if (h < 0 || l < 0) return false;
    out[i] = static_cast<uint8_t>((h << 4) | l);
  }
  outLen = n;
  return true;
}

uint16_t parseErdId(const String& s) {
  String clean = s;
  clean.trim();
  return static_cast<uint16_t>(strtoul(clean.c_str(), nullptr, 0));
}

uint8_t parseAddr(const String& s, uint8_t fallback) {
  String clean = s;
  clean.trim();
  if (clean.length() == 0) return fallback;
  return static_cast<uint8_t>(strtoul(clean.c_str(), nullptr, 0));
}

const char* modeToStr(ModeConfig m) {
  switch (m) {
    case ModeConfig::AUTO: return "AUTO";
    case ModeConfig::GEA2: return "GEA2";
    case ModeConfig::GEA3: return "GEA3";
  }
  return "AUTO";
}

const char* busToStr(ActiveBus b) {
  switch (b) {
    case ActiveBus::NONE: return "NONE";
    case ActiveBus::GEA2: return "GEA2";
    case ActiveBus::GEA3: return "GEA3";
  }
  return "NONE";
}

String buildStatusJson() {
  JsonDocument doc;
  doc["ver"] = FW_VERSION;
  doc["mode"] = modeToStr(g_modeConfig);
  doc["bus"] = busToStr(g_activeBus);
  doc["locked"] = g_busLocked;
  doc["connected"] = g_busConnected;
  char hexBuf[8];
  snprintf(hexBuf, sizeof(hexBuf), "0x%02X", g_srcAddr);
  doc["src"] = hexBuf;
  snprintf(hexBuf, sizeof(hexBuf), "0x%02X", g_dstAddr);
  doc["dst"] = hexBuf;
  doc["rx"] = g_rxPackets;
  doc["tx"] = g_txPackets;
  doc["sniff"] = g_sniffMode;
  doc["ota"] = g_wifiApActive;
  doc["ip"] = g_wifiApActive ? g_apIp : "";
  doc["wsClients"] = g_ws.count();
  String out;
  serializeJson(doc, out);
  return out;
}

void pushStatusUpdate() {
  String st = buildStatusJson();
  if (g_statusChar) {
    g_statusChar->setValue(std::string(st.c_str(), st.length()));
    if (g_bleConnected) {
      g_statusChar->notify();
    }
  }
  if (g_ws.count() > 0) {
    JsonDocument wrap;
    wrap["t"] = "status";
    JsonDocument stDoc;
    deserializeJson(stDoc, st);
    wrap["status"] = stDoc;
    String wrapped;
    serializeJson(wrap, wrapped);
    enqueueTxLine(wrapped);
  }
}

void emitErdValue(uint16_t erd, uint8_t src, const void* data, uint8_t len, const char* kind) {
  if (!g_bleConnected && g_ws.count() == 0) return;
  JsonDocument doc;
  doc["t"] = kind;
  char buf[8];
  snprintf(buf, sizeof(buf), "0x%04X", erd);
  doc["erd"] = buf;
  snprintf(buf, sizeof(buf), "0x%02X", src);
  doc["src"] = buf;
  doc["hex"] = toHex(data, len);
  String out;
  serializeJson(doc, out);
  enqueueTxLine(out);
}

void emitErdError(const char* op, uint16_t erd, const char* msg) {
  if (!g_bleConnected && g_ws.count() == 0) return;
  JsonDocument doc;
  doc["t"] = "err";
  doc["op"] = op;
  char buf[8];
  snprintf(buf, sizeof(buf), "0x%04X", erd);
  doc["erd"] = buf;
  doc["msg"] = msg;
  String out;
  serializeJson(doc, out);
  enqueueTxLine(out);
}

void onRawGeaPacket(void* context, const void* _args) {
  auto busTag = static_cast<ActiveBus>(reinterpret_cast<uintptr_t>(context));
  const auto* args = static_cast<const tiny_gea_interface_on_receive_args_t*>(_args);
  if (!args || !args->packet) return;

  g_rxPackets++;
  g_lastActivityMs = millis();
  g_busConnected = true;

  if (!g_busLocked && g_modeConfig == ModeConfig::AUTO) {
    g_busLocked = true;
    g_activeBus = busTag;
    sendLog(String("Auto-detected bus: ") + busToStr(busTag));
    pushStatusUpdate();
  }

  if (g_dstAddr == tiny_gea_broadcast_address && args->packet->source != g_srcAddr &&
      args->packet->source != 0x00 && args->packet->source != 0xFF) {
    g_dstAddr = args->packet->source;
    char addrBuf[8];
    snprintf(addrBuf, sizeof(addrBuf), "0x%02X", g_dstAddr);
    sendLog(String("Learned appliance address: ") + addrBuf);
    pushStatusUpdate();
  }

  if (g_sniffMode && (g_bleConnected || g_ws.count() > 0)) {
    JsonDocument doc;
    doc["t"] = "raw";
    doc["bus"] = busToStr(busTag);
    char b[8];
    snprintf(b, sizeof(b), "0x%02X", args->packet->source);
    doc["src"] = b;
    snprintf(b, sizeof(b), "0x%02X", args->packet->destination);
    doc["dst"] = b;
    doc["hex"] = toHex(args->packet->payload, args->packet->payload_length);
    String out;
    serializeJson(doc, out);
    enqueueTxLine(out);
  }
}

void onGea2ClientActivity(void* context, const void* _args) {
  (void)context;
  const auto* args = static_cast<const tiny_gea2_erd_client_on_activity_args_t*>(_args);
  if (!args) return;

  switch (args->type) {
    case tiny_gea2_erd_client_activity_type_read_completed:
      emitErdValue(args->read_completed.erd, args->address,
                   args->read_completed.data, args->read_completed.data_size, "erd");
      break;
    case tiny_gea2_erd_client_activity_type_read_failed:
      emitErdError("read", args->read_failed.erd, "timeout_or_retries");
      break;
    case tiny_gea2_erd_client_activity_type_write_completed:
      emitErdValue(args->write_completed.erd, args->address,
                   args->write_completed.data, args->write_completed.data_size, "write_ok");
      break;
    case tiny_gea2_erd_client_activity_type_write_failed:
      emitErdError("write", args->write_failed.erd, "write_failed");
      break;
    default:
      break;
  }
}

void onGea3ClientActivity(void* context, const void* _args) {
  (void)context;
  const auto* args = static_cast<const tiny_gea3_erd_client_on_activity_args_t*>(_args);
  if (!args) return;

  switch (args->type) {
    case tiny_gea3_erd_client_activity_type_read_completed:
      emitErdValue(args->read_completed.erd, args->address,
                   args->read_completed.data, args->read_completed.data_size, "erd");
      break;
    case tiny_gea3_erd_client_activity_type_read_failed:
      emitErdError("read", args->read_failed.erd,
                   args->read_failed.reason == tiny_gea3_erd_client_read_failure_reason_not_supported
                       ? "not_supported"
                       : "timeout");
      break;
    case tiny_gea3_erd_client_activity_type_write_completed:
      emitErdValue(args->write_completed.erd, args->address,
                   args->write_completed.data, args->write_completed.data_size, "write_ok");
      break;
    case tiny_gea3_erd_client_activity_type_write_failed:
      emitErdError("write", args->write_failed.erd, "write_failed");
      break;
    case tiny_gea3_erd_client_activity_type_subscription_publication_received:
      emitErdValue(args->subscription_publication_received.erd, args->address,
                   args->subscription_publication_received.data,
                   args->subscription_publication_received.data_size, "erd");
      break;
    case tiny_gea3_erd_client_activity_type_subscription_added_or_retained:
      sendLog("GEA3 subscription active");
      break;
    case tiny_gea3_erd_client_activity_type_subscription_host_came_online:
      sendLog("GEA3 host came online");
      tiny_gea3_erd_client_subscribe(&g_gea3Client.interface, g_dstAddr);
      break;
    default:
      break;
  }
}

void startBusInterface(ActiveBus bus) {
  g_uart.end();

  if (bus == ActiveBus::GEA3) {
    if (g_serial0Active) {
      Serial.flush();
      Serial.end();
      g_serial0Active = false;
    }
    g_uart.begin(230400, PIN_GEA3_RX, PIN_GEA3_TX, false);

    tiny_gea3_interface_init(
        &g_gea3If, g_uart.tinyUart(), g_srcAddr,
        g_sendQueueBuf, sizeof(g_sendQueueBuf),
        g_rxBuf, sizeof(g_rxBuf),
        g_sniffMode);

    static const tiny_gea3_erd_client_configuration_t kGea3Cfg = {250, 2};
    tiny_gea3_erd_client_init(
        &g_gea3Client, &g_clientTimerGroup, &g_gea3If.interface,
        g_clientQueueBuf, sizeof(g_clientQueueBuf), &kGea3Cfg);

    tiny_event_subscription_init(
        &g_gea3RawSub, reinterpret_cast<void*>(static_cast<uintptr_t>(ActiveBus::GEA3)),
        onRawGeaPacket);
    tiny_event_subscribe(tiny_gea_interface_on_receive(&g_gea3If.interface), &g_gea3RawSub);

    tiny_event_subscription_init(&g_gea3ClientSub, nullptr, onGea3ClientActivity);
    tiny_event_subscribe(tiny_gea3_erd_client_on_activity(&g_gea3Client.interface), &g_gea3ClientSub);

    g_activeBus = ActiveBus::GEA3;
    tiny_gea3_erd_client_subscribe(&g_gea3Client.interface, g_dstAddr);
    g_lastSubKeepaliveMs = millis();
  } else if (bus == ActiveBus::GEA2) {
    g_uart.begin(19200, PIN_GEA2_RX, PIN_GEA2_TX, true);

    tiny_gea2_interface_init(
        &g_gea2If, g_uart.tinyUart(), g_uart.tinyTimeSource(), g_uart.msecInterruptEvent(),
        g_srcAddr, g_sendQueueBuf, sizeof(g_sendQueueBuf),
        g_rxBuf, sizeof(g_rxBuf),
        g_sniffMode, 2);

    static const tiny_gea2_erd_client_configuration_t kGea2Cfg = {300, 2};
    tiny_gea2_erd_client_init(
        &g_gea2Client, &g_clientTimerGroup, &g_gea2If.interface,
        g_clientQueueBuf, sizeof(g_clientQueueBuf), &kGea2Cfg);

    tiny_event_subscription_init(
        &g_gea2RawSub, reinterpret_cast<void*>(static_cast<uintptr_t>(ActiveBus::GEA2)),
        onRawGeaPacket);
    tiny_event_subscribe(tiny_gea_interface_on_receive(&g_gea2If.interface), &g_gea2RawSub);

    tiny_event_subscription_init(&g_gea2ClientSub, nullptr, onGea2ClientActivity);
    tiny_event_subscribe(tiny_gea2_erd_client_on_activity(&g_gea2Client.interface), &g_gea2ClientSub);

    g_activeBus = ActiveBus::GEA2;
    tiny_gea2_erd_client_request_id_t reqId = 0;
    tiny_gea2_erd_client_read(&g_gea2Client.interface, &reqId, g_dstAddr, 0x0001);
  }
  pushStatusUpdate();
}

void setMode(ModeConfig newMode) {
  g_modeConfig = newMode;
  g_busLocked = (newMode != ModeConfig::AUTO);
  g_busConnected = false;
  g_scanActive = false;
  g_commonScanActive = false;

  if (newMode == ModeConfig::GEA2) {
    startBusInterface(ActiveBus::GEA2);
    sendLog("Switched manually to GEA2 (19200 inverted, GPIO5/10)");
  } else if (newMode == ModeConfig::GEA3) {
    startBusInterface(ActiveBus::GEA3);
    sendLog("Switched manually to GEA3 (230400, GPIO21/20)");
  } else {
    g_probeBus = ActiveBus::GEA2;
    g_lastProbeSwitchMs = millis();
    startBusInterface(g_probeBus);
    sendLog("Switched to AUTO bus detection");
  }
}

bool queueErdRead(uint16_t erd) {
  g_txPackets++;
  if (g_activeBus == ActiveBus::GEA3) {
    tiny_gea3_erd_client_request_id_t id = 0;
    return tiny_gea3_erd_client_read(&g_gea3Client.interface, &id, g_dstAddr, erd);
  }
  if (g_activeBus == ActiveBus::GEA2) {
    tiny_gea2_erd_client_request_id_t id = 0;
    return tiny_gea2_erd_client_read(&g_gea2Client.interface, &id, g_dstAddr, erd);
  }
  return false;
}

bool queueErdWrite(uint16_t erd, const uint8_t* data, uint8_t len) {
  g_txPackets++;
  if (g_activeBus == ActiveBus::GEA3) {
    tiny_gea3_erd_client_request_id_t id = 0;
    return tiny_gea3_erd_client_write(&g_gea3Client.interface, &id, g_dstAddr, erd, data, len);
  }
  if (g_activeBus == ActiveBus::GEA2) {
    tiny_gea2_erd_client_request_id_t id = 0;
    return tiny_gea2_erd_client_write(&g_gea2Client.interface, &id, g_dstAddr, erd, data, len);
  }
  return false;
}

void startCommonScan() {
  g_scanActive = false;
  g_commonScanActive = true;
  g_commonScanIdx = 0;
  g_lastScanStepMs = 0;
  sendLog("Starting common diagnostic ERD scan");
}

void handleCommand(const String& rawCmd) {
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, rawCmd);
  if (err) {
    sendLog("Invalid JSON command: " + String(err.c_str()));
    return;
  }

  String cmd = doc["cmd"] | "";
  if (cmd == "mode") {
    String m = doc["mode"] | "auto";
    m.toLowerCase();
    if (m == "gea2") setMode(ModeConfig::GEA2);
    else if (m == "gea3") setMode(ModeConfig::GEA3);
    else setMode(ModeConfig::AUTO);
  } else if (cmd == "addr") {
    if (!doc["src"].isNull()) g_srcAddr = parseAddr(doc["src"].as<String>(), g_srcAddr);
    if (!doc["dst"].isNull()) g_dstAddr = parseAddr(doc["dst"].as<String>(), g_dstAddr);
    startBusInterface(g_activeBus == ActiveBus::NONE ? ActiveBus::GEA3 : g_activeBus);
    sendLog("Updated addresses");
  } else if (cmd == "read") {
    if (doc["erds"].is<JsonArray>()) {
      for (JsonVariant v : doc["erds"].as<JsonArray>()) {
        queueErdRead(parseErdId(v.as<String>()));
      }
    } else if (!doc["erd"].isNull()) {
      uint16_t erd = parseErdId(doc["erd"].as<String>());
      if (!queueErdRead(erd)) {
        emitErdError("read", erd, "queue_full_or_no_bus");
      }
    }
  } else if (cmd == "write") {
    uint16_t erd = parseErdId(doc["erd"] | "0");
    String hexStr = doc["hex"] | "";
    uint8_t buf[64];
    size_t len = 0;
    if (!parseHex(hexStr, buf, sizeof(buf), len)) {
      emitErdError("write", erd, "invalid_hex");
      return;
    }
    if (!queueErdWrite(erd, buf, static_cast<uint8_t>(len))) {
      emitErdError("write", erd, "queue_full");
    }
  } else if (cmd == "scan") {
    g_commonScanActive = false;
    g_scanCurrent = parseErdId(doc["start"] | "0x0000");
    g_scanEnd = parseErdId(doc["end"] | "0x00FF");
    if (g_scanEnd < g_scanCurrent) g_scanEnd = g_scanCurrent;
    g_scanActive = true;
    g_lastScanStepMs = 0;
    sendLog("Scanning ERD range...");
  } else if (cmd == "scan_common") {
    startCommonScan();
  } else if (cmd == "sub") {
    if (g_activeBus == ActiveBus::GEA3) {
      tiny_gea3_erd_client_subscribe(&g_gea3Client.interface, g_dstAddr);
      sendLog("Sent GEA3 subscribe-all");
    } else {
      sendLog("Subscribe is GEA3-only; triggering common scan");
      startCommonScan();
    }
  } else if (cmd == "sniff") {
    g_sniffMode = doc["on"] | false;
    startBusInterface(g_activeBus == ActiveBus::NONE ? ActiveBus::GEA3 : g_activeBus);
    sendLog(String("Sniffer mode ") + (g_sniffMode ? "ON" : "OFF"));
  } else if (cmd == "status" || cmd == "ping") {
    pushStatusUpdate();
  }
}

class ServerCallbacks : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer* pServer, NimBLEConnInfo& connInfo) override {
    (void)pServer;
    (void)connInfo;
    g_bleConnected = true;
  }
  void onDisconnect(NimBLEServer* pServer, NimBLEConnInfo& connInfo, int reason) override {
    (void)pServer;
    (void)connInfo;
    (void)reason;
    g_bleConnected = false;
#if CONFIG_BT_NIMBLE_EXT_ADV
    NimBLEDevice::startAdvertising(0);
#else
    NimBLEDevice::startAdvertising();
#endif
  }
};

class RxCallbacks : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* pCharacteristic, NimBLEConnInfo& connInfo) override {
    (void)connInfo;
    std::string val = pCharacteristic->getValue();
    if (val.empty()) return;
    pushCommandFromAnySource(String(val.c_str()));
  }
};

void initBle() {
  NimBLEDevice::init(BLE_DEVICE_NAME);
  NimBLEDevice::setDeviceName(BLE_DEVICE_NAME);
  NimBLEDevice::setMTU(247);

  g_server = NimBLEDevice::createServer();
  g_server->setCallbacks(new ServerCallbacks());

  NimBLEService* svc = g_server->createService(SERVICE_UUID);
  g_txChar = svc->createCharacteristic(CHAR_TX_UUID, NIMBLE_PROPERTY::NOTIFY);
  g_rxChar = svc->createCharacteristic(
      CHAR_RX_UUID, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  g_rxChar->setCallbacks(new RxCallbacks());
  g_statusChar = svc->createCharacteristic(
      CHAR_STATUS_UUID, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);

  svc->start();
  pushStatusUpdate();

#if CONFIG_BT_NIMBLE_EXT_ADV
  // Primary packet (<=31 bytes): Flags + Complete Local Name "GE-Scanner" + TxPower
  NimBLEExtAdvertisement extAdv;
  extAdv.setLegacyAdvertising(true);
  extAdv.setConnectable(true);
  extAdv.setScannable(true);
  extAdv.setFlags(BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP);
  extAdv.setName(BLE_DEVICE_NAME, true);
  extAdv.addTxPower();

  // Scan Response (<=31 bytes): 128-bit Service UUID (18B) + Complete Local Name "GE-Scanner" (12B) = 30B
  NimBLEExtAdvertisement scanResp;
  scanResp.setLegacyAdvertising(true);
  scanResp.setConnectable(true);
  scanResp.setScannable(true);
  scanResp.addServiceUUID(SERVICE_UUID);
  scanResp.setName(BLE_DEVICE_NAME, true);

  NimBLEExtAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->setInstanceData(0, extAdv);
  adv->setScanResponseData(0, scanResp);
  adv->start(0);
#else
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->setName(BLE_DEVICE_NAME);
  adv->addServiceUUID(SERVICE_UUID);
  adv->enableScanResponse(true);
  adv->start();
#endif
}

void onWsEvent(AsyncWebSocket* server, AsyncWebSocketClient* client, AwsEventType type,
               void* arg, uint8_t* data, size_t len) {
  (void)server;
  if (type == WS_EVT_CONNECT) {
    // Push current status snapshot directly to new WebSocket client
    JsonDocument wrap;
    wrap["t"] = "status";
    JsonDocument stDoc;
    deserializeJson(stDoc, buildStatusJson());
    wrap["status"] = stDoc;
    String out;
    serializeJson(wrap, out);
    client->text(out);
    return;
  }
  if (type == WS_EVT_DATA) {
    auto* info = static_cast<AwsFrameInfo*>(arg);
    if (info->final && info->index == 0 && info->len == len && info->opcode == WS_TEXT) {
      String msg;
      msg.reserve(len + 1);
      for (size_t i = 0; i < len; i++) {
        msg += static_cast<char>(data[i]);
      }
      pushCommandFromAnySource(msg);
    }
  }
}

void initWifiAndWebServer() {
  g_fsReady = LittleFS.begin(false);

  // Enable modem sleep so ESP32-C3 Wi-Fi + NimBLE share the 2.4 GHz radio cleanly
  WiFi.mode(WIFI_AP);
  WiFi.setSleep(true);
  WiFi.softAP(WIFI_AP_SSID, WIFI_AP_PASS);
  g_apIp = WiFi.softAPIP().toString();
  g_wifiApActive = true;

  g_ws.onEvent(onWsEvent);
  g_httpServer.addHandler(&g_ws);

  g_httpServer.on("/api/status", HTTP_GET, [](AsyncWebServerRequest* req) {
    req->send(200, "application/json", buildStatusJson());
  });

  g_httpServer.on("/ota", HTTP_GET, [](AsyncWebServerRequest* req) {
    req->send(200, "text/html", OTA_HTML);
  });

  g_httpServer.on(
      "/update", HTTP_POST,
      [](AsyncWebServerRequest* req) {
        bool ok = !Update.hasError();
        req->send(ok ? 200 : 500, "text/plain",
                  ok ? "Update OK. Rebooting..." : "Update FAILED");
        if (ok) {
          delay(400);
          ESP.restart();
        }
      },
      [](AsyncWebServerRequest* req, String filename, size_t index, uint8_t* data, size_t len,
         bool final) {
        (void)req;
        (void)filename;
        if (index == 0) {
          Update.begin(UPDATE_SIZE_UNKNOWN);
        }
        if (len > 0) {
          Update.write(data, len);
        }
        if (final) {
          Update.end(true);
        }
      });

  if (g_fsReady) {
    g_httpServer.serveStatic("/", LittleFS, "/").setDefaultFile("index.html");
  }

  g_httpServer.onNotFound([](AsyncWebServerRequest* req) {
    if (g_fsReady && LittleFS.exists("/index.html.gz")) {
      AsyncWebServerResponse* res = req->beginResponse(LittleFS, "/index.html.gz", "text/html");
      res->addHeader("Content-Encoding", "gzip");
      req->send(res);
      return;
    }
    req->send(404, "text/plain", "LittleFS web bundle not uploaded. Run pio run -t uploadfs");
  });

  g_httpServer.begin();
}

void pumpTransportsTx() {
  if (!g_bleConnected || !g_txChar) {
    g_bleTxHead = g_bleTxTail;
  } else {
    uint8_t sent = 0;
    while (g_bleTxHead != g_bleTxTail && sent < 4) {
      const String& msg = g_bleTxQueue[g_bleTxHead];
      constexpr size_t CHUNK = 180;
      for (size_t off = 0; off < msg.length(); off += CHUNK) {
        size_t len = min(CHUNK, msg.length() - off);
        g_txChar->setValue(reinterpret_cast<const uint8_t*>(msg.c_str() + off), len);
        g_txChar->notify();
        delay(2);
      }
      g_bleTxHead = (g_bleTxHead + 1) % TX_QUEUE_CAP;
      sent++;
    }
  }

  if (g_ws.count() == 0) {
    g_wsTxHead = g_wsTxTail;
  } else {
    uint8_t sent = 0;
    while (g_wsTxHead != g_wsTxTail && sent < 6) {
      if (g_ws.availableForWriteAll()) {
        g_ws.textAll(g_wsTxQueue[g_wsTxHead]);
        g_wsTxHead = (g_wsTxHead + 1) % TX_QUEUE_CAP;
        sent++;
      } else {
        break;
      }
    }
  }
}

void handleButtons() {
  static bool sw1Prev = true;
  static uint32_t sw1DownAt = 0;
  static bool sw1LongHandled = false;

  bool sw1Now = (digitalRead(PIN_BTN_SW1) == HIGH);
  uint32_t now = millis();
  if (sw1Prev && !sw1Now) {
    sw1DownAt = now;
    sw1LongHandled = false;
  } else if (!sw1Now && !sw1LongHandled && (now - sw1DownAt >= 3000)) {
    sw1LongHandled = true;
    // Long press SW1: reset destination address to 0xFF and re-enter AUTO probe
    g_dstAddr = DEFAULT_DST_ADDR;
    setMode(ModeConfig::AUTO);
    sendLog("Long press SW1: reset bus probe to AUTO");
  } else if (!sw1Prev && sw1Now && !sw1LongHandled && (now - sw1DownAt >= 50)) {
    if (g_modeConfig == ModeConfig::AUTO) setMode(ModeConfig::GEA3);
    else if (g_modeConfig == ModeConfig::GEA3) setMode(ModeConfig::GEA2);
    else setMode(ModeConfig::AUTO);
  }
  sw1Prev = sw1Now;

  static bool sw2Prev = true;
  static uint32_t sw2DownAt = 0;
  bool sw2Now = (digitalRead(PIN_BTN_SW2) == HIGH);
  if (sw2Prev && !sw2Now) {
    sw2DownAt = now;
  } else if (!sw2Prev && sw2Now && (now - sw2DownAt >= 50)) {
    startCommonScan();
  }
  sw2Prev = sw2Now;
}

void updateLeds() {
  uint32_t now = millis();
  bool anyClient = g_bleConnected || (g_ws.count() > 0);

  // Green LED (D4): solid when BLE or WebSocket client connected, slow blink otherwise
  if (anyClient) {
    setLedGreen(true);
  } else {
    setLedGreen(((now / 800) % 2) == 0);
  }

  // Yellow LED (D6): solid when appliance bus active, fast blink during AUTO probe
  if (g_busConnected && (now - g_lastActivityMs < 8000)) {
    setLedYellow(true);
  } else {
    setLedYellow(((now / 250) % 2) == 0 && !g_busLocked);
  }

  // Red LED (D5): off in normal operation (blinks if LittleFS failed to mount)
  if (!g_fsReady) {
    setLedRed(((now / 500) % 2) == 0);
  } else {
    setLedRed(false);
  }
}

}  // namespace

void setup() {
  boardInitPins();

  Serial.begin(115200);
  delay(250);
  Serial.println();
  Serial.println("==========================================");
  Serial.printf("GE-Scanner %s (mulcmu Rev 2.2)\n", FW_VERSION);
  Serial.printf("Chip: %s, Flash: %lu MB\n", ESP.getChipModel(),
                static_cast<unsigned long>(ESP.getFlashChipSize() / (1024 * 1024)));

  tiny_timer_group_init(&g_clientTimerGroup, g_uart.tinyTimeSource());
  initBle();
  initWifiAndWebServer();

  Serial.printf("BLE: '%s' advertising | Wi-Fi AP: '%s' (pass '%s') -> http://%s\n",
                BLE_DEVICE_NAME, WIFI_AP_SSID, WIFI_AP_PASS, g_apIp.c_str());
  Serial.printf("LittleFS mounted: %s\n", g_fsReady ? "YES" : "NO");
  Serial.println("==========================================");
  Serial.flush();

  g_probeBus = ActiveBus::GEA2;
  g_lastProbeSwitchMs = millis();
  startBusInterface(ActiveBus::GEA2);
}

void loop() {
  uint32_t now = millis();

  // 1. Drain RX commands from BLE / WebSocket
  while (true) {
    String cmd;
    portENTER_CRITICAL(&g_cmdMux);
    if (g_cmdHead != g_cmdTail) {
      cmd = g_cmdQueue[g_cmdHead];
      g_cmdHead = (g_cmdHead + 1) % CMD_QUEUE_CAP;
    }
    portEXIT_CRITICAL(&g_cmdMux);
    if (cmd.length() == 0) break;
    handleCommand(cmd);
  }

  // 2. Poll UART, tiny-gea interfaces & timers
  g_uart.poll();
  tiny_timer_group_run(&g_clientTimerGroup);
  if (g_activeBus == ActiveBus::GEA2) {
    tiny_gea2_interface_run(&g_gea2If);
  } else if (g_activeBus == ActiveBus::GEA3) {
    tiny_gea3_interface_run(&g_gea3If);
  }

  // 3. Auto-detect bus switching if unlocked
  if (g_modeConfig == ModeConfig::AUTO && !g_busLocked) {
    if (now - g_lastProbeSwitchMs >= 2500) {
      g_lastProbeSwitchMs = now;
      g_probeBus = (g_probeBus == ActiveBus::GEA2) ? ActiveBus::GEA3 : ActiveBus::GEA2;
      startBusInterface(g_probeBus);
    }
  }

  // 4. GEA3 subscription keepalive every 60s
  if (g_activeBus == ActiveBus::GEA3 && g_busLocked && (now - g_lastSubKeepaliveMs >= 60000)) {
    g_lastSubKeepaliveMs = now;
    tiny_gea3_erd_client_retain_subscription(&g_gea3Client.interface, g_dstAddr);
  }

  // 5. Sequential ERD scanning
  if (g_commonScanActive && (now - g_lastScanStepMs >= 120)) {
    g_lastScanStepMs = now;
    if (g_commonScanIdx < (sizeof(COMMON_DIAG_ERDS) / sizeof(COMMON_DIAG_ERDS[0]))) {
      queueErdRead(COMMON_DIAG_ERDS[g_commonScanIdx++]);
    } else {
      g_commonScanActive = false;
      sendLog("Common ERD scan finished");
    }
  } else if (g_scanActive && (now - g_lastScanStepMs >= 120)) {
    g_lastScanStepMs = now;
    if (g_scanCurrent <= g_scanEnd) {
      queueErdRead(g_scanCurrent++);
    } else {
      g_scanActive = false;
      sendLog("ERD range scan finished");
    }
  }

  // 6. Bus timeout
  if (g_busConnected && (now - g_lastActivityMs > 15000)) {
    g_busConnected = false;
    pushStatusUpdate();
  }

  // 7. Periodic status refresh
  if ((g_bleConnected || g_ws.count() > 0) && (now - g_lastStatusPushMs >= 5000)) {
    g_lastStatusPushMs = now;
    pushStatusUpdate();
  }

  // 8. WebSocket cleanup every 1s
  if (now - g_lastWsCleanupMs >= 1000) {
    g_lastWsCleanupMs = now;
    g_ws.cleanupClients();
  }

  // 9. Buttons, LEDs, BLE + WS TX
  handleButtons();
  updateLeds();
  pumpTransportsTx();

  delay(1);
}
