#import <UIKit/UIKit.h>
static void walk(UIView *v, int depth, NSMutableString *out) {
  CALayer *l = v.layer; CATransform3D t = l.transform;
  [out appendFormat:@"%*s%@ [%@] f=(%.1f,%.1f %.1fx%.1f) o=%.2f%@%@%@%@\n", depth, "", NSStringFromClass(v.class), v.accessibilityIdentifier ?: @"",
    v.center.x - v.bounds.size.width * l.anchorPoint.x, v.center.y - v.bounds.size.height * l.anchorPoint.y, v.bounds.size.width, v.bounds.size.height, l.opacity,
    v.hidden ? @" HIDDEN" : @"", v.clipsToBounds ? @" clip" : @"",
    CGPointEqualToPoint(v.bounds.origin, CGPointZero) ? @"" : [NSString stringWithFormat:@" bo=(%.1f,%.1f)", v.bounds.origin.x, v.bounds.origin.y],
    CATransform3DIsIdentity(t) ? @"" : [NSString stringWithFormat:@" T(s=%.2f tx=%.1f ty=%.1f)", t.m11, t.m41, t.m42]];
  for (UIView *s in v.subviews) walk(s, depth + 1, out);
}
__attribute__((constructor)) static void start(void) {
  double at = atof(getenv("DUMP_AT") ?: "10"); NSString *path = @(getenv("DUMP_TO") ?: "/tmp/dump.txt");
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(at * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    NSMutableString *out = [NSMutableString new];
    for (UIScene *s in UIApplication.sharedApplication.connectedScenes)
      if ([s isKindOfClass:UIWindowScene.class]) for (UIWindow *w in ((UIWindowScene *)s).windows) walk(w, 0, out);
    [out writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
  });
}
