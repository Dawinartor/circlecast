#include "logo.h"
#include "display.h"
#include "image_store.h"
#include <esp_random.h>

namespace {

constexpr int CX = 120, CY = 120;            // display center
constexpr int RING_R = 96;                    // radius of the dot ring
constexpr int RING_OUT = 99, RING_IN = 92;    // ring stroke (7 px)
constexpr int DOT_R = 16, SENDER_R = 22;
constexpr int DOTS = 6;
constexpr int HOME_DOT = 0;                   // top left, as in the logo
const float DOT_ANGLE[DOTS] = {-120, -60, 0, 60, 120, 180};   // degrees, 0 = right, clockwise

constexpr uint32_t TEAL = 0x1D9E75;
constexpr uint32_t AMBER = 0xEF9F27;
constexpr uint32_t LIGHT_GREY = 0xC0C0C0;   // circle without a colour
// Ring and dots: teal, or during the message animation of another circle that circle's colour
// (on pagers that receive all circles). The sender dot and the waves stay amber.
uint32_t ringRgb = TEAL;

constexpr uint32_t FRAME_MS = 30;
constexpr uint32_t SWAP_MS = 300;
constexpr uint32_t RIPPLE_MS = 3000;
constexpr uint32_t RIPPLE_PERIOD_MS = 1200;
constexpr uint32_t FADE_MS = 400;
constexpr int WAVE_HALF = 3;                  // half stroke width of a wave
constexpr int RIPPLE_MIN = 28, RIPPLE_SPAN = 36;

enum class Phase { Hidden, Idle, Connecting, Swap, Ripple, FadeOut, FadeIn };

Phase phase = Phase::Hidden;
uint32_t phaseStart = 0;
uint32_t lastFrame = 0;
int sender = HOME_DOT;
int prevSender = HOME_DOT;
int lastWaveR[2] = {0, 0};

String pendingText;
bool pendingOwn = false;
bool pendingPicture = false;   // Patch 93b: the animation ends with the stored picture
CircleMark pendingCircle;
VaultMark pendingVault;   // a secret message (v0.10.0)

uint16_t dim(uint32_t rgb, float k) {
  k = constrain(k, 0.0f, 1.0f);
  return tft.color565(uint8_t(((rgb >> 16) & 0xFF) * k),
                      uint8_t(((rgb >> 8) & 0xFF) * k),
                      uint8_t((rgb & 0xFF) * k));
}

void dotPos(int i, int& x, int& y) {
  float a = DOT_ANGLE[i] * DEG_TO_RAD;
  x = CX + int(lroundf(RING_R * cosf(a)));
  y = CY + int(lroundf(RING_R * sinf(a)));
}

// Wave arc around dot i, opening toward the display center
void drawWave(int i, int r, uint16_t color) {
  int x, y;
  dotPos(i, x, y);
  float toCenter = DOT_ANGLE[i] + 180;
  tft.fillArc(x, y, r - WAVE_HALF, r + WAVE_HALF, toCenter - 30, toCenter + 30, color);
}

void startPhase(Phase p) {
  phase = p;
  phaseStart = millis();
  lastWaveR[0] = lastWaveR[1] = 0;
}

// Full logo frame. k = brightness (fade), g = progress of the sender swap (0..1)
void drawLogo(float k, float g, bool waves) {
  tft.startWrite();
  for (int i = 0; i < DOTS; i++) {             // clear old dot sizes outside the ring
    int x, y;
    dotPos(i, x, y);
    tft.fillCircle(x, y, SENDER_R + 2, TFT_BLACK);
  }
  tft.fillSmoothCircle(CX, CY, RING_OUT, dim(ringRgb, k));
  tft.fillSmoothCircle(CX, CY, RING_IN, TFT_BLACK);
  if (waves) {
    drawWave(sender, 34, dim(AMBER, k));
    drawWave(sender, 53, dim(AMBER, k));
  }
  for (int i = 0; i < DOTS; i++) {
    int x, y;
    dotPos(i, x, y);
    float r = DOT_R;
    uint32_t c = ringRgb;
    if (i == sender) {
      r = DOT_R + (SENDER_R - DOT_R) * g;
      c = AMBER;
    } else if (i == prevSender) {
      r = SENDER_R - (SENDER_R - DOT_R) * g;
      c = g < 0.5f ? AMBER : ringRgb;
    }
    tft.fillSmoothCircle(x, y, int(lroundf(r)), dim(c, k));
  }
  tft.endWrite();
}

void eraseRipples() {
  tft.startWrite();
  for (int j = 0; j < 2; j++) {
    if (lastWaveR[j]) drawWave(sender, lastWaveR[j], TFT_BLACK);
    lastWaveR[j] = 0;
  }
  tft.endWrite();
}

// Two waves moving from the sender dot toward the center, fading as they go
void rippleFrame(uint32_t elapsed) {
  int x, y;
  dotPos(sender, x, y);
  tft.startWrite();
  for (int j = 0; j < 2; j++) {
    float p = fmodf(float(elapsed) / RIPPLE_PERIOD_MS + j * 0.5f, 1.0f);
    int r = RIPPLE_MIN + int(RIPPLE_SPAN * p);
    if (lastWaveR[j]) drawWave(sender, lastWaveR[j], TFT_BLACK);
    drawWave(sender, r, dim(AMBER, 1.0f - p));
    lastWaveR[j] = r;
  }
  float pulse = (phase == Phase::Ripple) ? 2.0f * sinf(elapsed * 0.008f) : 0.0f;
  tft.fillCircle(x, y, SENDER_R + 3, TFT_BLACK);
  tft.fillArc(CX, CY, RING_IN, RING_OUT, DOT_ANGLE[sender] - 20, DOT_ANGLE[sender] + 20, dim(ringRgb, 1));
  tft.fillSmoothCircle(x, y, SENDER_R + int(lroundf(pulse)), dim(AMBER, 1));
  tft.endWrite();
}

float easeOut(float x) { return 1 - (1 - x) * (1 - x); }

}  // namespace

void logoIntro() {
  sender = prevSender = HOME_DOT;
  ringRgb = TEAL;
  tft.fillScreen(TFT_BLACK);

  // Ring draws clockwise, starting at the sender dot
  const float start = DOT_ANGLE[HOME_DOT];
  for (int step = 1; step <= 36; step++) {
    tft.fillArc(CX, CY, RING_IN, RING_OUT, start, start + step * 10, dim(TEAL, 1));
    delay(22);
  }
  tft.fillSmoothCircle(CX, CY, RING_OUT, dim(TEAL, 1));
  tft.fillSmoothCircle(CX, CY, RING_IN, TFT_BLACK);

  // Dots appear one after another
  for (int i = 0; i < DOTS; i++) {
    int x, y;
    dotPos(i, x, y);
    int target = (i == HOME_DOT) ? SENDER_R : DOT_R;
    uint16_t c = dim(i == HOME_DOT ? AMBER : TEAL, 1);
    for (int s = 1; s <= 6; s++) {
      tft.fillSmoothCircle(x, y, int(target * easeOut(s / 6.0f)), c);
      delay(25);
    }
  }
  startPhase(Phase::Connecting);
}

void logoConnecting() {
  if (phase == Phase::Connecting) return;
  if (phase != Phase::Idle) {                   // logo not on screen yet
    sender = prevSender = HOME_DOT;
    tft.fillScreen(TFT_BLACK);
  }
  ringRgb = TEAL;
  drawLogo(1, 1, false);
  startPhase(Phase::Connecting);
}

void logoReady(bool waves) {
  sender = prevSender = HOME_DOT;
  ringRgb = TEAL;
  if (phase == Phase::Hidden) tft.fillScreen(TFT_BLACK);
  drawLogo(1, 1, waves);
  startPhase(Phase::Idle);
}

void logoNotify(const String& text, bool own, const CircleMark& circle, bool picture, const VaultMark& vault) {
  pendingVault = vault;
  pendingText = text;
  pendingPicture = picture;
  pendingOwn = own;
  pendingCircle = circle;
  ringRgb = !circle.foreign ? TEAL : circle.color ? circle.color : LIGHT_GREY;

  if (phase == Phase::Hidden) tft.fillScreen(TFT_BLACK);   // previous message still shown
  else if (phase == Phase::Ripple || phase == Phase::Connecting) eraseRipples();

  prevSender = sender;
  int next;
  do { next = esp_random() % DOTS; } while (next == sender);
  sender = next;
  startPhase(Phase::Swap);
}

void logoAck() {
  sender = prevSender = HOME_DOT;
  ringRgb = TEAL;
  tft.fillScreen(TFT_BLACK);
  startPhase(Phase::FadeIn);
}

void logoHide() {
  phase = Phase::Hidden;
}

bool logoVisible() {
  return phase != Phase::Hidden;
}

bool logoIsIdle() {
  return phase == Phase::Idle || phase == Phase::Connecting;
}

void logoTick() {
  if (phase == Phase::Hidden || phase == Phase::Idle) return;
  uint32_t now = millis();
  if (now - lastFrame < FRAME_MS) return;
  lastFrame = now;
  uint32_t elapsed = now - phaseStart;

  switch (phase) {
    case Phase::Connecting:
      rippleFrame(elapsed);
      break;

    case Phase::Swap: {
      float g = min(1.0f, float(elapsed) / SWAP_MS);
      drawLogo(1, g, false);
      if (g >= 1) startPhase(Phase::Ripple);
      break;
    }

    case Phase::Ripple:
      if (elapsed >= RIPPLE_MS) {
        eraseRipples();
        startPhase(Phase::FadeOut);
      } else {
        rippleFrame(elapsed);
      }
      break;

    case Phase::FadeOut: {
      float x = min(1.0f, float(elapsed) / FADE_MS);
      drawLogo(1 - x, 1, false);
      if (x >= 1) {
        phase = Phase::Hidden;
        if (!pendingPicture) {
          showCircleMessage(pendingText, pendingOwn, pendingCircle, pendingVault);
        } else if (!imageDrawStored(pendingCircle)) {
          Serial.println("Picture not readable");
          showInfo("Bild nicht\nverfügbar");
        }
      }
      break;
    }

    case Phase::FadeIn: {
      float x = min(1.0f, float(elapsed) / FADE_MS);
      drawLogo(x, 1, true);
      if (x >= 1) startPhase(Phase::Idle);
      break;
    }

    default:
      break;
  }
}
