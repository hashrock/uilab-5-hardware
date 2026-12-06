// SG92R を ESP32 の LEDC (PWM) で駆動する。
// シリアルに角度 (0-180) を送るとその角度へ動く。"sweep" で往復テスト、"off" で PWM 停止。
#include <Arduino.h>

constexpr int SERVO_PIN = 4;      // 信号線（橙）を繋ぐ GPIO
constexpr int FREQ_HZ = 50;       // サーボは 20ms 周期
constexpr int RES_BITS = 14;      // 20ms を 16384 分割 ≒ 1.2us 刻み
constexpr int MIN_US = 500;       // SG92R の 0° 付近
constexpr int MAX_US = 2400;      // SG92R の 180° 付近（端で唸るなら狭める）
constexpr int LEDC_CH = 0;        // core 2.x 用

void writeDuty(uint32_t duty) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(SERVO_PIN, duty);
#else
  ledcWrite(LEDC_CH, duty);
#endif
}

void writeUs(int us) {
  const uint32_t period = 1000000 / FREQ_HZ;
  writeDuty((uint32_t)us * ((1 << RES_BITS) - 1) / period);
}

void writeAngle(int deg) {
  deg = constrain(deg, 0, 180);
  writeUs(map(deg, 0, 180, MIN_US, MAX_US));
}

void sweep() {
  for (int d = 0; d <= 180; d += 2) { writeAngle(d); delay(15); }
  for (int d = 180; d >= 0; d -= 2) { writeAngle(d); delay(15); }
}

void setup() {
  Serial.begin(115200);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(SERVO_PIN, FREQ_HZ, RES_BITS);
#else
  ledcSetup(LEDC_CH, FREQ_HZ, RES_BITS);
  ledcAttachPin(SERVO_PIN, LEDC_CH);
#endif
  writeAngle(90);
  Serial.println("ready: 0-180 / sweep / off");
}

void loop() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.isEmpty()) return;

  if (line == "sweep") {
    sweep();
  } else if (line == "off") {
    // パルスを止めると保持トルクが消え、ジッタや唸りも止まる
    writeDuty(0);
  } else {
    writeAngle(line.toInt());
  }
  Serial.printf("ok: %s\n", line.c_str());
}
