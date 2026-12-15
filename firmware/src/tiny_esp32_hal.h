#pragma once

#include <Arduino.h>

extern "C" {
#include "hal/i_tiny_uart.h"
#include "i_tiny_time_source.h"
#include "tiny_event.h"
}

class Esp32TinyUart {
 public:
  explicit Esp32TinyUart(HardwareSerial& serial);

  void begin(uint32_t baud, int rxPin, int txPin, bool invert);
  void end();
  void poll();

  i_tiny_uart_t* tinyUart() { return &uartWrap_.iface; }
  i_tiny_time_source_t* tinyTimeSource() { return &timeWrap_.iface; }
  i_tiny_event_t* msecInterruptEvent() { return &msecInterrupt_.interface; }

  uint32_t rxByteCount() const { return rxBytes_; }
  uint32_t txByteCount() const { return txBytes_; }
  void resetCounters() {
    rxBytes_ = 0;
    txBytes_ = 0;
  }

 private:
  struct UartWrap {
    i_tiny_uart_t iface;
    Esp32TinyUart* owner;
  };
  struct TimeWrap {
    i_tiny_time_source_t iface;
    Esp32TinyUart* owner;
  };

  static void uartSend(i_tiny_uart_t* self, uint8_t byte);
  static i_tiny_event_t* uartOnSendComplete(i_tiny_uart_t* self);
  static i_tiny_event_t* uartOnReceive(i_tiny_uart_t* self);
  static tiny_time_source_ticks_t timeTicks(i_tiny_time_source_t* self);

  UartWrap uartWrap_{};
  TimeWrap timeWrap_{};

  HardwareSerial& serial_;
  tiny_event_t onSendComplete_{};
  tiny_event_t onReceive_{};
  tiny_event_t msecInterrupt_{};

  bool active_ = false;
  volatile bool txPending_ = false;
  uint32_t lastMs_ = 0;
  uint32_t rxBytes_ = 0;
  uint32_t txBytes_ = 0;
};
