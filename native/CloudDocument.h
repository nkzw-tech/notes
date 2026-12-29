#import <CommonCrypto/CommonDigest.h>

// Run the comparison and replacement in one coordinated accessor, on the
// native worker queue. A cached version is fine for display, never for saving.
static NSDictionary *IdeeDocument(NSURL *url, NSString *baseHash, NSString *content) {
  if (content) {
    NSString *reason = IdeePrepareNoteWrite(url);
    if (reason) return @{@"error": reason};
  } else if (IdeeCloudState(url)[@"missing"]) {
    return @{@"missing": @YES};
  }
  __block NSDictionary *result = nil;
  __block NSError *failure = nil;
  NSError *coordination = nil;
  NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
  void (^access)(NSURL *) = ^(NSURL *item) {
    if (![item.path.stringByStandardizingPath isEqual:url.path.stringByStandardizingPath] ||
        ![item.path.stringByResolvingSymlinksInPath isEqual:url.path.stringByStandardizingPath]) {
      result = @{@"error": @"The file moved. Reopen it before editing."};
      return;
    }
    NSFileManager *files = NSFileManager.defaultManager;
    NSDictionary *attributes = [files attributesOfItemAtPath:item.path error:&failure];
    if (!attributes || ![attributes[NSFileType] isEqual:NSFileTypeRegular]) return;
    NSData *bytes = [NSData dataWithContentsOfURL:item options:0 error:&failure];
    if (!bytes) return;
    NSString *text = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
    // Foundation strips the leading UTF-8 mark. Preserve it so the bytes,
    // editor text and Node's version hash refer to exactly the same file.
    if (text && bytes.length >= 3 && !memcmp(bytes.bytes, "\xef\xbb\xbf", 3)) {
      text = [@"\uFEFF" stringByAppendingString:text];
    }
    if (!text || ![[text dataUsingEncoding:NSUTF8StringEncoding] isEqual:bytes]) {
      result = @{@"error": @"Expected a UTF-8 Markdown file."};
      return;
    }
    if (content) {
      NSString *reason = IdeeWriteBlock(IdeeCloudState([NSURL fileURLWithPath:item.path]));
      if (reason) {
        result = @{@"error": reason};
        return;
      }
      unsigned char digest[CC_SHA256_DIGEST_LENGTH];
      CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, digest);
      NSMutableString *hash = [NSMutableString stringWithCapacity:64];
      for (unsigned char byte : digest) [hash appendFormat:@"%02x", byte];
      if (![hash isEqual:baseHash]) {
        result = @{@"conflict": @YES, @"content": text,
                   @"mtimeMs": @(attributes.fileModificationDate.timeIntervalSince1970 * 1000)};
        return;
      }
      NSData *next = [content dataUsingEncoding:NSUTF8StringEncoding];
      if (![bytes isEqual:next]) {
        if (![next writeToURL:item options:NSDataWritingAtomic error:&failure]) return;
        attributes = [files attributesOfItemAtPath:item.path error:&failure];
        if (!attributes) return;
      }
      text = content;
    }
    result = @{@"content": text, @"mtimeMs": @(attributes.fileModificationDate.timeIntervalSince1970 * 1000)};
  };
  if (content) [coordinator coordinateWritingItemAtURL:url options:0 error:&coordination byAccessor:access];
  else [coordinator coordinateReadingItemAtURL:url options:NSFileCoordinatorReadingWithoutChanges error:&coordination byAccessor:access];
  NSError *error = coordination ?: failure;
  if (error && [error.domain isEqual:NSCocoaErrorDomain] && error.code == NSFileReadNoSuchFileError)
    return @{@"error": @"The file is no longer available.", @"deleted": @YES};
  return result ?: @{@"error": error.localizedDescription ?: @"Cannot access the note."};
}
