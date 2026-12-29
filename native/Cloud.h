#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN

// Shared by the desktop bridge and the iOS document picker. Do not open file
// contents to find out whether a cloud placeholder is available.
static inline NSDictionary<NSString *, id> *IdeeCloudState(NSURL *url) {
  NSError *error = nil;
  NSDictionary *v = [url resourceValuesForKeys:@[
    NSURLIsUbiquitousItemKey, NSURLUbiquitousItemDownloadingStatusKey,
    NSURLUbiquitousItemIsDownloadingKey, NSURLUbiquitousItemDownloadingErrorKey,
    NSURLUbiquitousItemIsUploadedKey, NSURLUbiquitousItemIsUploadingKey,
    NSURLUbiquitousItemUploadingErrorKey, NSURLUbiquitousItemHasUnresolvedConflictsKey,
    NSURLUbiquitousSharedItemCurrentUserPermissionsKey, NSURLUbiquitousItemIsExcludedFromSyncKey
  ] error:&error];
  if (!v) return @{@"error": error.localizedDescription ?: @"Cannot check this file."};
  if (![v[NSURLIsUbiquitousItemKey] boolValue]) return @{};
  NSString *status = v[NSURLUbiquitousItemDownloadingStatusKey];
  NSError *failure = v[NSURLUbiquitousItemDownloadingErrorKey] ?: v[NSURLUbiquitousItemUploadingErrorKey];
  NSMutableDictionary *state = [@{@"cloud": @YES} mutableCopy];
  if ([status isEqual:NSURLUbiquitousItemDownloadingStatusNotDownloaded]) state[@"missing"] = @YES;
  if ([status isEqual:NSURLUbiquitousItemDownloadingStatusDownloaded]) state[@"stale"] = @YES;
  if ([v[NSURLUbiquitousItemIsDownloadingKey] boolValue]) state[@"downloading"] = @YES;
  if ([v[NSURLUbiquitousItemIsUploadingKey] boolValue]) state[@"uploading"] = @YES;
  if ([v[NSURLUbiquitousItemIsUploadedKey] isEqual:@NO]) state[@"pending"] = @YES;
  if ([v[NSURLUbiquitousItemIsExcludedFromSyncKey] boolValue]) state[@"excluded"] = @YES;
  if ([v[NSURLUbiquitousSharedItemCurrentUserPermissionsKey] isEqual:NSURLUbiquitousSharedItemPermissionsReadOnly])
    state[@"readOnly"] = @YES;
  if ([v[NSURLUbiquitousItemHasUnresolvedConflictsKey] boolValue]) state[@"conflict"] = @YES;
#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 260000 || __IPHONE_OS_VERSION_MAX_ALLOWED >= 260000
  if (@available(macOS 26.0, iOS 26.0, *)) {
    NSNumber *paused = nil;
    if ([url getResourceValue:&paused forKey:NSURLUbiquitousItemIsSyncPausedKey error:nil] && paused.boolValue)
      state[@"error"] = @"iCloud sync is paused.";
  }
#endif
  if (failure) state[@"error"] = failure.localizedDescription;
  return state;
}

static inline NSString * _Nullable IdeeWriteBlock(NSDictionary *state) {
  if ([state[@"missing"] boolValue]) return @"Download the note before editing.";
  if ([state[@"conflict"] boolValue]) return @"Keep the other iCloud versions before saving.";
  if ([state[@"readOnly"] boolValue]) return @"You have view-only access to this note.";
  if ([state[@"stale"] boolValue] || [state[@"downloading"] boolValue])
    return @"Waiting for the latest version from iCloud.";
  return nil;
}

// Kick off a refresh only for an edited note. Never ask iCloud to hydrate
// an entire workspace while listing files or wait for a transfer to finish.
static inline NSString * _Nullable IdeePrepareNoteWrite(NSURL *url) {
  NSDictionary *state = IdeeCloudState(url);
  if ([state[@"stale"] boolValue] && ![state[@"downloading"] boolValue] &&
      ![state[@"readOnly"] boolValue] && ![state[@"conflict"] boolValue]) {
    [NSFileManager.defaultManager startDownloadingUbiquitousItemAtURL:url error:nil];
  }
  return IdeeWriteBlock(state);
}

// Never replace the current note, or resolve a version we haven't preserved.
// Each alternate becomes a regular sibling note, even after an interrupted retry.
static inline NSDictionary *IdeeKeepVersions(NSURL *url) {
  NSError *coordination = nil;
  __block NSError *failure = nil;
  __block NSUInteger kept = 0;
  __block BOOL complete = NO;
  NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
  [coordinator coordinateWritingItemAtURL:url options:0 error:&coordination byAccessor:^(NSURL *target) {
    if (![target.standardizedURL isEqual:url.standardizedURL]) return;
    NSArray *versions = [NSFileVersion unresolvedConflictVersionsOfItemAtURL:target];
    for (NSFileVersion *version in versions) {
      if (!version.URL || !version.isConflict) break;
      NSString *stem = target.URLByDeletingPathExtension.lastPathComponent;
      NSURL *directory = target.URLByDeletingLastPathComponent;
      NSString *suffix = [NSUUID.UUID.UUIDString substringToIndex:8];
      NSString *name = [NSString stringWithFormat:@"%@ (iCloud %@).%@", stem, suffix, target.pathExtension];
      NSURL *copy = [directory URLByAppendingPathComponent:name];
      NSData *bytes = [NSData dataWithContentsOfURL:version.URL options:0 error:&failure];
      if (!bytes || ![bytes writeToURL:copy options:NSDataWritingWithoutOverwriting error:&failure]) break;
      if (![bytes isEqual:[NSData dataWithContentsOfURL:copy options:0 error:&failure]]) break;
      version.resolved = YES;
      kept++;
    }
    complete = kept > 0 && kept == versions.count;
  }];
  if (coordination || failure || !complete)
    return @{@"error": coordination.localizedDescription ?: failure.localizedDescription ?:
      @"Could not retrieve the other versions. Check iCloud and try again."};
  return @{@"kept": @(kept)};
}

NS_ASSUME_NONNULL_END
#import "Preferences.h"
NS_ASSUME_NONNULL_BEGIN

static inline NSDictionary<NSString *, id> *IdeeCloudRequest(NSURL *url, NSString *action) {
  if ([action hasPrefix:@"settings:"]) return IdeeSettings(url, [action substringFromIndex:9]);
  NSDictionary *state = IdeeCloudState(url);
  if (![state[@"cloud"] boolValue] || [action isEqual:@"status"]) return state;
  if ([action isEqual:@"download"]) {
    NSError *error = nil;
    if (![NSFileManager.defaultManager startDownloadingUbiquitousItemAtURL:url error:&error])
      return @{@"error": error.localizedDescription ?: @"Could not start the download."};
    return IdeeCloudState([NSURL fileURLWithPath:url.path]);
  }
  if ([action isEqual:@"keep"] && [state[@"conflict"] boolValue]) {
    if ([state[@"missing"] boolValue] || [state[@"readOnly"] boolValue]) return state;
    NSDictionary *result = IdeeKeepVersions(url);
    if (result[@"error"]) return @{@"conflict": @YES, @"error": result[@"error"]};
    return result;
  }
  return state;
}

NS_ASSUME_NONNULL_END
