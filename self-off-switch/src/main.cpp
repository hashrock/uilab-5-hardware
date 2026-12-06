// トグルスイッチの状態を画面と同期する。SG92R を ESP32 の LEDC (PWM) で駆動する。
// シリアルの行プロトコル（115200bps）:
//   受信 "on" / "off" … サーボでスイッチをその状態に倒す
//   受信 "state"      … 現在の状態を報告するだけ
//   送信 "state: on" / "state: off" … 人が倒したとき・サーボで倒し終えたとき・問い合わせ時
// デバッグ用に 角度 (0-180) / "sweep" / "free"（PWM 停止）も受け付ける。
#include <Arduino.h>

constexpr int SERVO_PIN = 4;      // 信号線（橙）を繋ぐ GPIO
constexpr int FREQ_HZ = 50;       // サーボは 20ms 周期
constexpr int RES_BITS = 14;      // 20ms を 16384 分割 ≒ 1.2us 刻み
constexpr int MIN_US = 500;       // SG92R の 0° 付近
constexpr int MAX_US = 2400;      // SG92R の 180° 付近（端で唸るなら狭める）
constexpr int LEDC_CH = 0;        // core 2.x 用
constexpr int SWITCH_PIN = 5;     // トグルスイッチ（もう片側は GND）

constexpr int REST_DEG = 90;      // 待機位置。往復テストでここはスイッチに触れない

constexpr int OFF_DIR = 1;        // 今の設置では 180° 側へ押すと OFF、逆が ON

int lastSw = -1;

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

bool isOn() { return digitalRead(SWITCH_PIN) == LOW; }

void reportState() { Serial.printf("state: %s\n", isOn() ? "on" : "off"); }

// 押し切る角度は設置で変わるので決め打ちせず、目的の状態を検知した所で止める
bool pushTo(bool wantOn) {
  const int dir = wantOn ? -OFF_DIR : OFF_DIR;
  // 6°/10ms は SG92R の最高速度（0.1s/60°）並み。これより速く指令しても追いつかない
  for (int d = REST_DEG; d >= 0 && d <= 180; d += dir * 6) {
    writeAngle(d);
    delay(10);
    if (isOn() == wantOn) return true;
  }
  return false;
}

void setSwitch(bool wantOn) {
  if (isOn() != wantOn) {
    if (!pushTo(wantOn)) Serial.println("error: push failed");
    writeAngle(REST_DEG);
    delay(400);
    // 待機中は保持不要。PWM を止めて唸りと発熱を避ける
    writeDuty(0);
  }
  // サーボが倒した変化を人の操作として二重に報告しないよう、ここで既知の状態にしておく
  delay(20);
  lastSw = digitalRead(SWITCH_PIN);
  reportState();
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
  writeAngle(REST_DEG);
  delay(400);
  writeDuty(0);
  Serial.println("ready");
}

void pollSwitch() {
  int sw = digitalRead(SWITCH_PIN);
  if (sw == lastSw) return;
  delay(20);  // 接点のチャタリングで連続報告しないよう、少し待って確定させる
  if (digitalRead(SWITCH_PIN) != sw) return;
  lastSw = sw;
  reportState();
}

void loop() {
  pollSwitch();
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.isEmpty()) return;

  if (line == "on" || line == "off") {
    setSwitch(line == "on");
  } else if (line == "state") {
    reportState();
  } else if (line == "sweep") {
    sweep();
  } else if (line == "free") {
    // パルスを止めると保持トルクが消え、ジッタや唸りも止まる
    writeDuty(0);
  } else {
    writeAngle(line.toInt());
  }
}
