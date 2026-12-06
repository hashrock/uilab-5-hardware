// SG92R を ESP32 の LEDC (PWM) で駆動する。
// スイッチが ON にされるとサーボで OFF に押し戻す。
// シリアルに角度 (0-180) を送るとその角度へ動く。"sweep" で往復テスト、"off" で PWM 停止。
#include <Arduino.h>

constexpr int SERVO_PIN = 4;      // 信号線（橙）を繋ぐ GPIO
constexpr int FREQ_HZ = 50;       // サーボは 20ms 周期
constexpr int RES_BITS = 14;      // 20ms を 16384 分割 ≒ 1.2us 刻み
constexpr int MIN_US = 500;       // SG92R の 0° 付近
constexpr int MAX_US = 2400;      // SG92R の 180° 付近（端で唸るなら狭める）
constexpr int LEDC_CH = 0;        // core 2.x 用
constexpr int SWITCH_PIN = 5;     // トグルスイッチ（もう片側は GND）

constexpr int REST_DEG = 90;      // 待機位置。往復テストでここはスイッチに触れない

int lastSw = -1;
int pushDir = 1;                  // 今の設置では 180° 側で OFF になる。外れたら逆を試して覚え直す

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

bool switchOff() { return digitalRead(SWITCH_PIN) == HIGH; }

// 押し切る角度は設置で変わるので決め打ちせず、OFF を検知した所で止める
bool pushToward(int dir) {
  // 6°/10ms は SG92R の最高速度（0.1s/60°）並み。これより速く指令しても追いつかない
  for (int d = REST_DEG; d >= 0 && d <= 180; d += dir * 6) {
    writeAngle(d);
    delay(10);
    if (switchOff()) return true;
  }
  return false;
}

void pushOff() {
  Serial.println("push: start");
  bool ok = pushToward(pushDir) || (pushDir = -pushDir, pushToward(pushDir));
  writeAngle(REST_DEG);
  delay(400);
  // 待機中は保持不要。PWM を止めて唸りと発熱を避ける
  writeDuty(0);
  Serial.printf("push: %s (dir %d)\n", ok ? "done" : "failed", pushDir);
}

void setup() {
  Serial.begin(115200);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(SERVO_PIN, FREQ_HZ, RES_BITS);
#else
  ledcSetup(LEDC_CH, FREQ_HZ, RES_BITS);
  ledcAttachPin(SERVO_PIN, LEDC_CH);
#endif
  // 外付け抵抗なしで済むよう内部プルアップ。GND に落ちた側を ON とみなす
  pinMode(SWITCH_PIN, INPUT_PULLUP);
  writeAngle(90);
  Serial.println("ready: 0-180 / sweep / off");
}

void pollSwitch() {
  int sw = digitalRead(SWITCH_PIN);
  if (sw == lastSw) return;
  delay(20);  // 接点のチャタリングで連続報告しないよう、少し待って確定させる
  if (digitalRead(SWITCH_PIN) != sw) return;
  lastSw = sw;
  Serial.printf("switch: %s\n", sw == LOW ? "ON" : "OFF");
  if (sw == LOW) pushOff();
}

void loop() {
  pollSwitch();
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
