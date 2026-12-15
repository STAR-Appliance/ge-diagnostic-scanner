#pragma once

#include <Arduino.h>

// =============================================================================
// mulcmu OnionStraws PCB Rev 2.2 (ESP32-C3-WROOM-02) Pin Definitions
// Verified against pcb/rev2.2/design/OnionStraws.kicad_pcb & schematic.pdf
// =============================================================================

// GEA3 Full-Duplex UART (230400 baud, non-inverted, RJ45 pins 4 & 5)
// Note: Shared with J2/J3 programming UART0 pins (IO20/IO21).
constexpr int PIN_GEA3_TX = 21;  // IO21/TXD -> U5B -> RJ45 Pin 4 (GEA_FullTx)
constexpr int PIN_GEA3_RX = 20;  // IO20/RXD <- U4B <- RJ45 Pin 5 (GEA_FullRx)

// GEA2 Half-Duplex UART (19200 baud, inverted UART, RJ45 pin 7)
constexpr int PIN_GEA2_TX = 5;   // IO5 (via JP1 1-2) -> U5A -> RJ45 Pin 7 (GEA_HalfDplx)
constexpr int PIN_GEA2_RX = 10;  // IO10 <- U4A <- RJ45 Pin 7 (GEA_HalfDplx)

// Pushbuttons (Active LOW to GND, 10k pull-up to +3V3)
constexpr int PIN_BTN_SW1 = 8;   // IO8 (/BOOT_SEL) - Mode switch / Long press: Wi-Fi OTA
constexpr int PIN_BTN_SW2 = 9;   // IO9 (/BOOT)     - Bootloader / Scan trigger

// Status LEDs
constexpr int PIN_LED_RED = 2;    // D5 Red, IO2 (/DBG_LED), ACTIVE LOW (pulled to +5V via 220R)
constexpr int PIN_LED_GREEN = 3;  // D4 Green, IO3 (/LED2), ACTIVE HIGH
constexpr int PIN_LED_YELLOW = 4; // D6 Yellow, IO4 (/LED1), ACTIVE HIGH

inline void boardInitPins() {
  pinMode(PIN_BTN_SW1, INPUT_PULLUP);
  pinMode(PIN_BTN_SW2, INPUT_PULLUP);

  pinMode(PIN_LED_RED, OUTPUT);
  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_YELLOW, OUTPUT);

  // Turn all LEDs off initially
  digitalWrite(PIN_LED_RED, HIGH);    // Active LOW
  digitalWrite(PIN_LED_GREEN, LOW);   // Active HIGH
  digitalWrite(PIN_LED_YELLOW, LOW);  // Active HIGH
}

inline void setLedRed(bool on) {
  digitalWrite(PIN_LED_RED, on ? LOW : HIGH);
}

inline void setLedGreen(bool on) {
  digitalWrite(PIN_LED_GREEN, on ? HIGH : LOW);
}

inline void setLedYellow(bool on) {
  digitalWrite(PIN_LED_YELLOW, on ? HIGH : LOW);
}
