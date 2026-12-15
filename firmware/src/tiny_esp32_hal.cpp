#include "tiny_esp32_hal.h"

namespace {
const i_tiny_uart_api_t g_uartApi = {
    nullptr,  // filled below? Wait: C++ struct aggregate init in order
};
}

Esp32TinyUart::Esp32TinyUart(HardwareSerial& serial) : serial_(serial) {
  static const i_tiny_uart_api_t kUartApi = {
      &Esp32TinyUart::uartSend,
      &Esp32TinyUart::uartOnSendComplete,
      &Esp32TinyUart::uartOnReceive,
  };
  static const i_tiny_time_source_api_t kTimeApi = {
      &Esp32TinyUart::timeTicks,
  };

  uartWrap_.iface.api = &kUartApi;
  uartWrap_.owner = this;

  timeWrap_.iface.api = &kTimeApi;
  timeWrap_.owner = this;

  tiny_event_init(&onSendComplete_);
  tiny_event_init(&onReceive_);
  tiny_event_init(&msecInterrupt_);
  lastMs_ = millis();
}

void Esp32TinyUart::begin(uint32_t baud, int rxPin, int txPin, bool invert) {
  if (active_) {
    serial_.end();
  }
  txPending_ = false;
  serial_.setRxBufferSize(512);
  serial_.begin(baud, SERIAL_8N1, rxPin, txPin, invert);
  while (serial_.available() > 0) {
    (void)serial_.read();
  }
  active_ = true;
  lastMs_ = millis();
}

void Esp32TinyUart::end() {
  if (active_) {
    serial_.end();
    active_ = false;
  }
  txPending_ = false;
}

void Esp32TinyUart::poll() {
  if (!active_) return;

  // 1. Drain RX bytes
  while (serial_.available() > 0) {
    int c = serial_.read();
    if (c < 0) break;
    rxBytes_++;
    tiny_uart_on_receive_args_t args{};
    args.byte = static_cast<uint8_t>(c);
    tiny_event_publish(&onReceive_, &args);
  }

  // 2. Iteratively pump TX completion (prevents recursion in tiny_gea3_interface)
  uint16_t txBurst = 0;
  while (txPending_ && txBurst < 64) {
    txPending_ = false;
    txBurst++;
    tiny_event_publish(&onSendComplete_, nullptr);
  }

  // 3. Emit 1ms ticks for tiny_gea2_interface & tiny_timer_group
  uint32_t now = millis();
  uint32_t elapsed = now - lastMs_;
  if (elapsed > 0) {
    if (elapsed > 10) elapsed = 10;
    lastMs_ = now;
    for (uint32_t i = 0; i < elapsed; i++) {
      tiny_event_publish(&msecInterrupt_, nullptr);
    }
  }
}

void Esp32TinyUart::uartSend(i_tiny_uart_t* self, uint8_t byte) {
  auto* wrap = reinterpret_cast<UartWrap*>(self);
  auto* owner = wrap->owner;
  if (!owner->active_) return;
  owner->serial_.write(byte);
  owner->txBytes_++;
  owner->txPending_ = true;
}

i_tiny_event_t* Esp32TinyUart::uartOnSendComplete(i_tiny_uart_t* self) {
  auto* wrap = reinterpret_cast<UartWrap*>(self);
  return &wrap->owner->onSendComplete_.interface;
}

i_tiny_event_t* Esp32TinyUart::uartOnReceive(i_tiny_uart_t* self) {
  auto* wrap = reinterpret_cast<UartWrap*>(self);
  return &wrap->owner->onReceive_.interface;
}

tiny_time_source_ticks_t Esp32TinyUart::timeTicks(i_tiny_time_source_t* self) {
  (void)self;
  return static_cast<tiny_time_source_ticks_t>(millis());
}
