NS_ASSUME_NONNULL_BEGIN
// The folder is selected separately from any workspace, on each device.
// Only an existing, recognized settings file with the expected contents can
// be replaced. Never initialize a missing file after a previously successful link.
static inline NSDictionary *IdeeSettings(NSURL *folder, NSString *payload) {
  NSDictionary *request = [NSJSONSerialization JSONObjectWithData:[payload dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
  if (![request isKindOfClass:NSDictionary.class]) return @{@"error":@"Invalid settings request."};
  NSURL *url = [folder URLByAppendingPathComponent:@"Idee settings.json" isDirectory:NO];
  NSDictionary *location = IdeeCloudState(folder);
  if (![location[@"cloud"] boolValue]) return @{@"error":@"Choose a private folder in iCloud Drive."};
  NSNumber *shared = nil;
  [folder getResourceValue:&shared forKey:NSURLUbiquitousItemIsSharedKey error:nil];
  if (shared.boolValue) return @{@"error":@"Use an unshared iCloud Drive folder for settings."};
  NSString *value = request[@"value"];
  if (value && (![value isKindOfClass:NSString.class] || value.length > 2048))
    return @{@"error":@"Invalid preferences."};
  __block NSDictionary *result = nil;
  NSError *error = nil;
  NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
  void (^access)(NSURL *) = ^(NSURL *item) {
    if (![item.standardizedURL isEqual:url.standardizedURL]) return;
    NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:item.path error:nil];
    NSString *previous = nil;
    if (attributes) {
      if (![attributes[NSFileType] isEqual:NSFileTypeRegular] || [attributes fileSize] > 4096) return;
      NSDictionary *state = IdeeCloudState(item);
      if (state[@"missing"] || state[@"stale"]) {
        [NSFileManager.defaultManager startDownloadingUbiquitousItemAtURL:item error:nil];
        result = @{@"error":@"Waiting for the settings file to download."};
        return;
      }
      if (state[@"error"] || state[@"conflict"] || state[@"readOnly"] || state[@"excluded"]) {
        result = @{@"error":@"Check the settings file in iCloud Drive before syncing."};
        return;
      }
      previous = [NSString stringWithContentsOfURL:item encoding:NSUTF8StringEncoding error:nil];
      if (!previous) return;
    }
    if (value && ((previous && [previous isEqual:request[@"expected"]]) || (!previous && !request[@"expected"]))) {
      NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
      if (![data writeToURL:item options:previous ? NSDataWritingAtomic : NSDataWritingWithoutOverwriting error:nil]) return;
      result = @{@"value":value};
    } else {
      result = previous ? @{@"value":previous} : @{};
    }
  };
  if (value) [coordinator coordinateWritingItemAtURL:url options:0 error:&error byAccessor:access];
  else [coordinator coordinateReadingItemAtURL:url options:NSFileCoordinatorReadingWithoutChanges error:&error byAccessor:access];
  if (!value && error.code == NSFileReadNoSuchFileError && [error.domain isEqual:NSCocoaErrorDomain]) return @{};
  return result ?: @{@"error":error.localizedDescription ?: @"Could not open the settings file."};
}
NS_ASSUME_NONNULL_END
