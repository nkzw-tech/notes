#import "Cloud.h"
#import "CloudDocument.h"

struct CloudWork {
  napi_async_work work;
  napi_deferred deferred;
  NSURL *url;
  NSString *action;
  NSString *baseHash;
  NSString *content;
  NSString *response;
};

static NSString *stringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) return nil;
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(), &length) != napi_ok) return nil;
  return [[NSString alloc] initWithBytes:buffer.data() length:length encoding:NSUTF8StringEncoding];
}

static void checkCloud(napi_env, void *data) {
  @autoreleasepool {
    CloudWork *job = static_cast<CloudWork *>(data);
    @try {
      NSDictionary *result = [job->action isEqual:@"document"]
        ? IdeeDocument(job->url, job->baseHash, job->content)
        : IdeeCloudRequest(job->url, job->action);
      NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
      job->response = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    } @catch (NSException *exception) {
      job->response = nil;
    }
  }
}

static void finishCloud(napi_env env, napi_status status, void *data) {
  CloudWork *job = static_cast<CloudWork *>(data);
  napi_value value;
  napi_create_string_utf8(env, job->response.UTF8String ?: "{\"error\":\"Cannot check iCloud.\"}", NAPI_AUTO_LENGTH, &value);
  napi_resolve_deferred(env, job->deferred, value);
  napi_delete_async_work(env, job->work);
  delete job;
}

static napi_value cloudRequest(napi_env env, napi_callback_info info) {
  size_t count = 4;
  napi_value args[4], promise;
  if (napi_get_cb_info(env, info, &count, args, nullptr, nullptr) != napi_ok || (count != 2 && count != 4))
    return fail(env, "Expected a file and action.");
  NSString *path = stringArgument(env, args[0]);
  NSString *action = stringArgument(env, args[1]);
  if (!path.isAbsolutePath || !action) return fail(env, "Invalid file or action.");
  CloudWork *job = new CloudWork{};
  job->url = [NSURL fileURLWithPath:path isDirectory:NO];
  job->action = action;
  if (count == 4) {
    job->baseHash = stringArgument(env, args[2]);
    job->content = stringArgument(env, args[3]);
    if (!job->baseHash || !job->content || ![action isEqual:@"document"]) {
      delete job;
      return fail(env, "Expected a note and its original version.");
    }
  }
  if (napi_create_promise(env, &job->deferred, &promise) != napi_ok ||
      napi_create_async_work(env, nullptr, args[1], checkCloud, finishCloud, job, &job->work) != napi_ok ||
      napi_queue_async_work(env, job->work) != napi_ok) {
    if (job->work) napi_delete_async_work(env, job->work);
    delete job;
    return fail(env, "Could not check iCloud.");
  }
  return promise;
}

static napi_value checkCloudWrite(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value arg;
  if (napi_get_cb_info(env, info, &count, &arg, nullptr, nullptr) != napi_ok || count != 1)
    return fail(env, "Expected a file.");
  NSString *path = stringArgument(env, arg);
  if (!path.isAbsolutePath) return fail(env, "Expected an absolute path.");
  NSDictionary *state = IdeeCloudState([NSURL fileURLWithPath:path isDirectory:NO]);
  NSString *reason = IdeeWriteBlock(state);
  if (reason) return fail(env, reason.UTF8String);
  napi_value result;
  napi_get_boolean(env, [state[@"cloud"] boolValue], &result);
  return result;
}
