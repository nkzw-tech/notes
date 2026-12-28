#import <CoreGraphics/CoreGraphics.h>
#include "DoubleShift.h"

// Observe modifier changes only. Use an aggregate key-down count to reject
// normal typing without asking for the contents of key events.
static id localShift;
static id globalShift;
static napi_threadsafe_function shiftCallback;
static DoubleShift shiftDetector;

static void stopShift(void*) {
  if (globalShift) [NSEvent removeMonitor:globalShift];
  if (localShift) [NSEvent removeMonitor:localShift];
  globalShift = localShift = nil;
  shiftDetector = {};
  if (shiftCallback) napi_release_threadsafe_function(shiftCallback, napi_tsfn_abort);
  shiftCallback = nullptr;
}

static void observeShift(NSEvent* event) {
  const auto other = NSEventModifierFlagCommand | NSEventModifierFlagOption |
    NSEventModifierFlagControl | NSEventModifierFlagFunction;
  if (event.type != NSEventTypeFlagsChanged || (event.modifierFlags & other) ||
      (event.keyCode != 56 && event.keyCode != 60) || NSEvent.pressedMouseButtons) {
    shiftDetector = {};
    return;
  }
  if (shiftCallback && shiftDetector.shift(event.modifierFlags & NSEventModifierFlagShift,
      event.timestamp, CGEventSourceCounterForEventType(kCGEventSourceStateCombinedSessionState, kCGEventKeyDown))) {
    napi_call_threadsafe_function(shiftCallback, nullptr, napi_tsfn_nonblocking);
  }
}

static napi_value setDoubleShift(napi_env env, napi_callback_info info) {
  napi_value callback, result, label;
  size_t argc = 1;
  napi_get_cb_info(env, info, &argc, &callback, nullptr, nullptr);
  napi_get_undefined(env, &result);
  stopShift(nullptr);
  if (!argc) return result;
  napi_create_string_utf8(env,"Idee double Shift",NAPI_AUTO_LENGTH,&label);
  if (napi_create_threadsafe_function(env, callback, nullptr, label, 1, 1, nullptr,
      nullptr, nullptr, nullptr, &shiftCallback) != napi_ok) {
    return fail(env,"Couldn’t enable double Shift.");
  }
  napi_unref_threadsafe_function(env, shiftCallback);
  const auto mask = NSEventMaskFlagsChanged | NSEventMaskLeftMouseDown |
                    NSEventMaskRightMouseDown | NSEventMaskOtherMouseDown;
  globalShift = [NSEvent addGlobalMonitorForEventsMatchingMask:mask handler:^(NSEvent* event) {
    observeShift(event);
  }];
  localShift = [NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent*(NSEvent* event) {
    observeShift(event);
    return event;
  }];
  if (!globalShift || !localShift) {
    stopShift(nullptr);
    return fail(env, "Double Shift is unavailable. Choose another shortcut.");
  }
  return result;
}
