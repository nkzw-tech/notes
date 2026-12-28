// A nonactivating panel can still leave the app active after a mouse click
// or a file chooser. Keep the return target on the panel for this showing only.
static char previousCaptureApp;

static napi_value capturePanel(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2], result;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc != 2 || !NSThread.isMainThread) return fail(env, "Expected a capture window.");
  NSWindow *window = windowFromHandle(env, args[0]);
  if (!window) return nullptr;
  NSString *action = stringArgument(env, args[1]);
  if ([action isEqual:@"order"]) {
    NSUInteger index = [NSApp.orderedWindows indexOfObjectIdenticalTo:window];
    napi_create_double(env, index == NSNotFound ? INFINITY : index, &result);
    return result;
  }
  napi_get_undefined(env, &result);
  NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
  NSRunningApplication *idee = NSRunningApplication.currentApplication;
  if ([action isEqual:@"show"]) {
    objc_setAssociatedObject(window, &previousCaptureApp, [front isEqual:idee] ? nil : front,
                             OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  } else if ([action isEqual:@"dismiss"]) {
    NSRunningApplication *previous = objc_getAssociatedObject(window, &previousCaptureApp);
    if (!window.isKeyWindow && [front isEqual:idee]) return result;
    // If the user has switched apps since capture began, honor their choice.
    if (front && ![front isEqual:idee]) previous = front;
    if (!previous) return result;
    [window orderOut:nil];
    dispatch_async(dispatch_get_main_queue(), ^{
      if (previous.terminated || ![NSWorkspace.sharedWorkspace.frontmostApplication isEqual:idee]) return;
      if (@available(macOS 14.0, *)) [NSApp yieldActivationToApplication:previous];
      [previous activateWithOptions:0];
    });
  }
  return result;
}
