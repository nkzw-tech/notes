#pragma once
#include <cstdint>

// Match two short, isolated press/release pairs. A keystroke between any
// two edges cancels the gesture without looking at what the user typed.
struct DoubleShift {
  double down = -1;
  double released = -1;
  uint32_t count = 0;

  bool shift(bool pressed, double time, uint32_t keys) {
    if (pressed) {
      if (down >= 0 || released < 0 || time - released > .35 || keys != count)
        released = -1;
      down = time;
      count = keys;
      return false;
    }
    if (down < 0 || time - down > .25 || keys != count) {
      *this = {};
      return false;
    }
    down = -1;
    if (released >= 0 && time - released <= .5) {
      *this = {};
      return true;
    }
    released = time;
    return false;
  }
};
